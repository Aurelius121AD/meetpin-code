import { MEETPIN_CONFIG } from "./config.js?v=23";
import { clearSignals, sendSignal, subscribeSignals, updateMember } from "./room-service.js?v=23";

const MAX_ATTEMPTS_PER_PEER = 3;
const RETRY_DELAY_MS = 2000;

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join("");
}

/**
 * 100% Free Peer-to-Peer WebRTC Group Audio Call
 * Uses Firebase Realtime Database for signaling and Google's free public STUN servers.
 *
 * Who calls whom: for each pair, the member with the smaller id always makes the
 * offer, as soon as it sees the other one in the call. Both sides re-check on every
 * member update, so it does not matter who joined first or if they joined together.
 */
export class VoiceCallManager {
  constructor({ roomCode, myPeerId, audioContainer, onStateChange }) {
    this.roomCode = roomCode;
    this.myPeerId = myPeerId;
    this.audioContainer = audioContainer;
    this.onStateChange = onStateChange;

    this.localStream = null;
    this.peers = new Map(); // remotePeerId -> { pc, connId, callId, audio, pendingIce }
    this.attempts = new Map(); // `${remotePeerId}:${callId}` -> offers made
    this.members = {};
    this.inCall = false;
    this.joining = false;
    this.disposed = false;
    this.muted = false;
    this.startedAt = null;
    this.unsubSignals = null;
    this.signalQueue = Promise.resolve();
  }

  async join() {
    if (this.inCall || this.joining || this.disposed) return false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access requires HTTPS in a modern browser.");
    }

    this.joining = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      // The user may have left the room while the permission prompt was open
      if (this.disposed) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      this.localStream = stream;
      this.inCall = true;
      this.muted = false;
      this.startedAt = Date.now();

      // Empty the inbox before announcing ourselves, so no fresh offer is lost
      await clearSignals(this.roomCode, this.myPeerId);
      if (!this.inCall) return false;
      await updateMember(this.roomCode, this.myPeerId, { inCall: true, callId: randomId() });
      const unsub = await subscribeSignals(this.roomCode, this.myPeerId, (sig) => {
        this.signalQueue = this.signalQueue.then(() => this._handleSignal(sig));
      });
      if (!this.inCall) {
        unsub();
        return false;
      }
      this.unsubSignals = unsub;
    } catch (err) {
      if (this.inCall) await this.leave();
      throw err;
    } finally {
      this.joining = false;
    }

    this.onStateChange({ inCall: true, muted: false, startedAt: this.startedAt });
    this.syncPeers(this.members);
    return true;
  }

  /** Call on every member update: connects to new callers and drops ones who left. */
  syncPeers(members) {
    this.members = members || {};
    if (!this.inCall) return;

    for (const [remoteId, peer] of this.peers) {
      const member = this.members[remoteId];
      // Missing or away can be a short network drop, so leave that to the connection state
      const left = member && !member.inCall && !member.away;
      const rejoined = member?.callId && peer.callId && member.callId !== peer.callId;
      if (left || rejoined) this._cleanupPeer(remoteId);
    }

    for (const [remoteId, member] of Object.entries(this.members)) {
      if (remoteId === this.myPeerId || !member.inCall || this.peers.has(remoteId)) continue;
      if (this.myPeerId < remoteId) this._callPeer(remoteId, member.callId);
    }
  }

  toggleMute() {
    if (!this.localStream) return false;
    this.muted = !this.muted;
    this.localStream.getAudioTracks().forEach((t) => {
      t.enabled = !this.muted;
    });
    this.onStateChange({ inCall: this.inCall, muted: this.muted, startedAt: this.startedAt });
    return this.muted;
  }

  async leave() {
    this.inCall = false;
    this.muted = false;
    this.startedAt = null;

    if (this.unsubSignals) {
      this.unsubSignals();
      this.unsubSignals = null;
    }
    for (const remoteId of [...this.peers.keys()]) this._cleanupPeer(remoteId);
    this.attempts.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.onStateChange({ inCall: false, muted: false, startedAt: null });

    try {
      await updateMember(this.roomCode, this.myPeerId, { inCall: false, callId: null });
    } catch {}
  }

  /** Leaves for good, when the user exits the room. */
  async dispose() {
    this.disposed = true;
    if (this.inCall) await this.leave();
  }

  _createPeer(remoteId, connId, callId) {
    const pc = new RTCPeerConnection(MEETPIN_CONFIG.rtcConfig);
    const peer = { pc, connId, callId, audio: null, pendingIce: [] };
    this.peers.set(remoteId, peer);
    this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this._send(remoteId, { connId, type: "ice", candidate: e.candidate.toJSON() });
      }
    };

    pc.ontrack = (e) => {
      if (!peer.audio) {
        peer.audio = document.createElement("audio");
        peer.audio.autoplay = true;
        peer.audio.playsInline = true;
        this.audioContainer.appendChild(peer.audio);
      }
      peer.audio.srcObject = e.streams[0];
    };

    // "disconnected" often recovers by itself; only "failed" is final
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== "failed" || this.peers.get(remoteId) !== peer) return;
      this._cleanupPeer(remoteId);
      setTimeout(() => this.syncPeers(this.members), RETRY_DELAY_MS);
    };

    return peer;
  }

  async _callPeer(remoteId, callId) {
    const key = `${remoteId}:${callId}`;
    const attempts = this.attempts.get(key) || 0;
    if (attempts >= MAX_ATTEMPTS_PER_PEER) return;
    this.attempts.set(key, attempts + 1);

    const connId = randomId();
    const { pc } = this._createPeer(remoteId, connId, callId);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this._send(remoteId, { connId, type: "offer", sdp: offer.sdp });
    } catch (err) {
      if (this.peers.get(remoteId)?.connId !== connId) return; // replaced or left meanwhile
      console.warn("Could not call peer:", err);
      this._cleanupPeer(remoteId);
    }
  }

  _send(remoteId, signal) {
    return sendSignal(this.roomCode, remoteId, { from: this.myPeerId, ...signal }).catch((err) =>
      console.warn("Could not send call signal:", err)
    );
  }

  async _handleSignal(sig) {
    if (!this.inCall || !sig?.from || !sig.connId) return;
    const remoteId = sig.from;

    try {
      if (sig.type === "offer") {
        this._cleanupPeer(remoteId);
        const peer = this._createPeer(remoteId, sig.connId, this.members[remoteId]?.callId || null);
        await peer.pc.setRemoteDescription({ type: "offer", sdp: sig.sdp });
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await this._send(remoteId, { connId: sig.connId, type: "answer", sdp: answer.sdp });
        return;
      }

      const peer = this.peers.get(remoteId);
      if (!peer || peer.connId !== sig.connId) return; // belongs to an older connection

      if (sig.type === "answer") {
        await peer.pc.setRemoteDescription({ type: "answer", sdp: sig.sdp });
        for (const candidate of peer.pendingIce.splice(0)) await peer.pc.addIceCandidate(candidate);
      } else if (sig.type === "ice" && sig.candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(sig.candidate);
        else peer.pendingIce.push(sig.candidate);
      }
    } catch (err) {
      console.warn("WebRTC signal error:", err);
    }
  }

  _cleanupPeer(remoteId) {
    const peer = this.peers.get(remoteId);
    if (!peer) return;
    this.peers.delete(remoteId);
    peer.pc.close();
    peer.audio?.remove();
  }
}
