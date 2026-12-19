import { MEETPIN_CONFIG } from "./config.js?v=1";
import { sendSignal, subscribeSignals, updateMember } from "./room-service.js?v=1";

/**
 * 100% Free Peer-to-Peer WebRTC Group Audio Call
 * Uses Firebase Realtime Database for signaling and Google's free public STUN servers.
 */
export class VoiceCallManager {
  constructor({ roomCode, myPeerId, audioContainer, onStateChange }) {
    this.roomCode = roomCode;
    this.myPeerId = myPeerId;
    this.audioContainer = audioContainer;
    this.onStateChange = onStateChange;

    this.localStream = null;
    this.peers = new Map(); // remotePeerId -> RTCPeerConnection
    this.audioEls = new Map(); // remotePeerId -> HTMLAudioElement
    this.inCall = false;
    this.muted = false;
    this.startedAt = null;
    this.unsubSignals = null;
  }

  async join(currentMembers) {
    if (this.inCall) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access requires HTTPS in a modern browser.");
    }

    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });

    this.inCall = true;
    this.muted = false;
    this.startedAt = Date.now();
    await updateMember(this.roomCode, this.myPeerId, { inCall: true });

    this.unsubSignals = await subscribeSignals(this.roomCode, this.myPeerId, (sig) => {
      this._handleSignal(sig);
    });

    // Initiate offers to peers already in the call
    for (const member of Object.values(currentMembers || {})) {
      if (member && member.id !== this.myPeerId && member.inCall) {
        await this._callPeer(member.id);
      }
    }

    this.onStateChange({ inCall: true, muted: false, startedAt: this.startedAt });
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

    for (const pc of this.peers.values()) {
      try { pc.close(); } catch {}
    }
    this.peers.clear();

    for (const el of this.audioEls.values()) {
      el.remove();
    }
    this.audioEls.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }

    try {
      await updateMember(this.roomCode, this.myPeerId, { inCall: false });
    } catch {}

    this.onStateChange({ inCall: false, muted: false, startedAt: null });
  }

  _createPeerConnection(remoteId) {
    if (this.peers.has(remoteId)) return this.peers.get(remoteId);

    const pc = new RTCPeerConnection(MEETPIN_CONFIG.rtcConfig);
    this.peers.set(remoteId, pc);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal(this.roomCode, remoteId, {
          from: this.myPeerId,
          type: "ice",
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      let audio = this.audioEls.get(remoteId);
      if (!audio) {
        audio = document.createElement("audio");
        audio.autoplay = true;
        audio.playsInline = true;
        this.audioContainer.appendChild(audio);
        this.audioEls.set(remoteId, audio);
      }
      audio.srcObject = e.streams[0];
    };

    pc.onconnectionstatechange = () => {
      if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
        this._cleanupPeer(remoteId);
      }
    };

    return pc;
  }

  async _callPeer(remoteId) {
    const pc = this._createPeerConnection(remoteId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sendSignal(this.roomCode, remoteId, {
      from: this.myPeerId,
      type: "offer",
      sdp: offer.sdp,
    });
  }

  async _handleSignal(sig) {
    if (!this.inCall || !sig?.from) return;
    const remoteId = sig.from;

    try {
      if (sig.type === "offer") {
        const pc = this._createPeerConnection(remoteId);
        await pc.setRemoteDescription(new RTCSessionDescription({ type: "offer", sdp: sig.sdp }));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendSignal(this.roomCode, remoteId, {
          from: this.myPeerId,
          type: "answer",
          sdp: answer.sdp,
        });
      } else if (sig.type === "answer") {
        const pc = this.peers.get(remoteId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: sig.sdp }));
        }
      } else if (sig.type === "ice" && sig.candidate) {
        const pc = this.peers.get(remoteId);
        if (pc) {
          await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
        }
      }
    } catch (err) {
      console.warn("WebRTC signal error:", err);
    }
  }

  _cleanupPeer(remoteId) {
    const pc = this.peers.get(remoteId);
    if (pc) {
      try { pc.close(); } catch {}
      this.peers.delete(remoteId);
    }
    const audio = this.audioEls.get(remoteId);
    if (audio) {
      audio.remove();
      this.audioEls.delete(remoteId);
    }
  }
}
