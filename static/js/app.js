import { MEETPIN_CONFIG } from "./config.js?v=1";
import {
  createRoom,
  generatePeerId,
  generateRoomCode,
  getRoomMeta,
  joinMember,
  sendMessage,
  setMeetingSpot,
  subscribeRoom,
  updateMember,
} from "./room-service.js?v=1";
import { VoiceCallManager } from "./voice-call.js?v=1";

const SATELLITE_STYLE = {
  version: 8,
  sources: {
    "esri-satellite": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery &copy; Esri, Maxar",
    },
    "esri-roads": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
    "esri-places": {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: "sat-base", type: "raster", source: "esri-satellite" },
    { id: "sat-roads", type: "raster", source: "esri-roads", paint: { "raster-opacity": 0.85 } },
    { id: "sat-places", type: "raster", source: "esri-places", paint: { "raster-opacity": 0.95 } },
  ],
};

const STREETS_3D_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const state = {
  durationHours: 4,
  roomCode: null,
  roomMeta: null,
  myPeerId: generatePeerId(),
  myName: "",
  members: {},
  meetingSpot: null,
  messages: {},
  activeTab: "mapView",
  lastSeenMsgCount: 0,
  mapStyle: "satellite",
  is3D: true,
  isPickingPin: false,
  watchId: null,
  lastGpsSent: 0,
  voiceManager: null,
  callStartedAt: null,
};

const el = {
  lobbyScreen: document.getElementById("lobbyScreen"),
  roomApp: document.getElementById("roomApp"),
  displayNameInput: document.getElementById("displayNameInput"),
  roomCodeInput: document.getElementById("roomCodeInput"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  joinRoomBtn: document.getElementById("joinRoomBtn"),
  lobbyError: document.getElementById("lobbyError"),

  roomCodeDisplay: document.getElementById("roomCodeDisplay"),
  expiryCountdown: document.getElementById("expiryCountdown"),
  shareLinkBtn: document.getElementById("shareLinkBtn"),
  satToggleBtn: document.getElementById("satToggleBtn"),
  streetsToggleBtn: document.getElementById("streetsToggleBtn"),
  tilt3dBtn: document.getElementById("tilt3dBtn"),
  mapVoicePill: document.getElementById("mapVoicePill"),
  mapVoiceText: document.getElementById("mapVoiceText"),
  pinPickBanner: document.getElementById("pinPickBanner"),
  cancelPinPickBtn: document.getElementById("cancelPinPickBtn"),

  mapSheet: document.getElementById("mapSheet"),
  mapSheetHandle: document.getElementById("mapSheetHandle"),
  mapSheetMiniTitle: document.getElementById("mapSheetMiniTitle"),
  mapSheetToggleText: document.getElementById("mapSheetToggleText"),
  meetingSpotName: document.getElementById("meetingSpotName"),
  setPinBtn: document.getElementById("setPinBtn"),
  shareLocToggle: document.getElementById("shareLocToggle"),
  shareLocLabel: document.getElementById("shareLocLabel"),
  onlineCountLabel: document.getElementById("onlineCountLabel"),

  chatRoomCode: document.getElementById("chatRoomCode"),
  chatOnlineCount: document.getElementById("chatOnlineCount"),
  chatExpiryPill: document.getElementById("chatExpiryPill"),
  chatShareBtn: document.getElementById("chatShareBtn"),
  chatVoiceBanner: document.getElementById("chatVoiceBanner"),
  chatCallTimer: document.getElementById("chatCallTimer"),
  chatCallPeers: document.getElementById("chatCallPeers"),
  chatMuteBtn: document.getElementById("chatMuteBtn"),
  chatLeaveCallBtn: document.getElementById("chatLeaveCallBtn"),
  messagesList: document.getElementById("messagesList"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  unreadBadge: document.getElementById("unreadBadge"),

  callRoomCode: document.getElementById("callRoomCode"),
  callAvatarGrid: document.getElementById("callAvatarGrid"),
  callStatusTitle: document.getElementById("callStatusTitle"),
  callStatusSub: document.getElementById("callStatusSub"),
  joinCallBtn: document.getElementById("joinCallBtn"),
  muteCallBtn: document.getElementById("muteCallBtn"),
  leaveCallBtn: document.getElementById("leaveCallBtn"),
  remoteAudioContainer: document.getElementById("remoteAudioContainer"),
  toast: document.getElementById("toast"),
  photoBtn: document.getElementById("photoBtn"),
  videoBtn: document.getElementById("videoBtn"),
  photoFileInput: document.getElementById("photoFileInput"),
  videoFileInput: document.getElementById("videoFileInput"),
  videoModal: document.getElementById("videoModal"),
  closeVideoModalBtn: document.getElementById("closeVideoModalBtn"),
  videoPreview: document.getElementById("videoPreview"),
  recProgressBar: document.getElementById("recProgressBar"),
  recTimerText: document.getElementById("recTimerText"),
  startRecBtn: document.getElementById("startRecBtn"),
  stopRecBtn: document.getElementById("stopRecBtn"),
  pickVideoFileBtn: document.getElementById("pickVideoFileBtn"),
  photoLightbox: document.getElementById("photoLightbox"),
  lightboxImg: document.getElementById("lightboxImg"),
};

let map = null;
let meetingMarker = null;
const memberMarkers = new Map();
const mediaBlobUrlCache = new Map(); // msgKey -> blob: URL for reliable video playback

function dataUrlToBlobUrl(cacheKey, dataUrl) {
  if (mediaBlobUrlCache.has(cacheKey)) return mediaBlobUrlCache.get(cacheKey);
  try {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return dataUrl;
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;,]+)/i);
    const cleanMime = mimeMatch ? mimeMatch[1] : "video/webm";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: cleanMime });
    const blobUrl = URL.createObjectURL(blob);
    mediaBlobUrlCache.set(cacheKey, blobUrl);
    return blobUrl;
  } catch {
    return dataUrl;
  }
}

function showToast(text) {
  el.toast.textContent = text;
  el.toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add("hidden"), 2500);
}

function showLobbyError(msg) {
  el.lobbyError.textContent = msg;
  el.lobbyError.classList.remove("hidden");
}

function initLobby() {
  const savedName = localStorage.getItem("meetpin_name");
  if (savedName) el.displayNameInput.value = savedName;

  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get("room") || "").trim().toUpperCase();
  if (urlRoom) {
    el.roomCodeInput.value = urlRoom;
  }

  document.querySelectorAll(".expiry-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".expiry-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.durationHours = Number(btn.dataset.hours) || 4;
    });
  });

  el.createRoomBtn.addEventListener("click", async () => {
    const name = el.displayNameInput.value.trim();
    if (!name) return showLobbyError("Please enter your name first.");
    el.lobbyError.classList.add("hidden");
    el.createRoomBtn.disabled = true;
    try {
      const code = generateRoomCode();
      await createRoom(code, state.durationHours, name);
      await enterRoom(code, name);
    } catch (err) {
      showLobbyError(err.message || "Could not create room.");
      el.createRoomBtn.disabled = false;
    }
  });

  el.joinRoomBtn.addEventListener("click", async () => {
    const name = el.displayNameInput.value.trim();
    const code = el.roomCodeInput.value.trim().toUpperCase();
    if (!name) return showLobbyError("Please enter your name first.");
    if (code.length < 4) return showLobbyError("Enter a valid room code.");
    el.lobbyError.classList.add("hidden");
    el.joinRoomBtn.disabled = true;
    try {
      const meta = await getRoomMeta(code);
      if (!meta) {
        showLobbyError(`Room "${code}" not found.`);
        el.joinRoomBtn.disabled = false;
        return;
      }
      if (meta.expiresAt && Date.now() > meta.expiresAt) {
        showLobbyError(`Room "${code}" has expired. Create a new one!`);
        el.joinRoomBtn.disabled = false;
        return;
      }
      await enterRoom(code, name);
    } catch (err) {
      showLobbyError(err.message || "Could not join room.");
      el.joinRoomBtn.disabled = false;
    }
  });
}

async function enterRoom(roomCode, name) {
  state.roomCode = roomCode;
  state.myName = name;
  localStorage.setItem("meetpin_name", name);

  // Update URL so sharing the browser link directly shares the room
  const newUrl = `${window.location.pathname}?room=${roomCode}`;
  window.history.replaceState({}, "", newUrl);

  el.roomCodeDisplay.textContent = roomCode;
  el.chatRoomCode.textContent = roomCode;
  el.callRoomCode.textContent = roomCode;

  el.lobbyScreen.classList.add("hidden");
  el.roomApp.classList.remove("hidden");

  await joinMember(roomCode, state.myPeerId, name);
  await sendMessage(roomCode, {
    type: "system",
    senderId: state.myPeerId,
    senderName: name,
    text: `${name} joined the meetup room`,
  });

  initMap();
  initVoiceManager();
  bindRoomEvents();

  await subscribeRoom(roomCode, {
    onMeta: (meta) => {
      state.roomMeta = meta;
      updateExpiryTicker();
    },
    onMembers: (members) => {
      state.members = members || {};
      renderMembersOnMap();
      renderCallParticipants();
    },
    onMeetingSpot: (spot) => {
      state.meetingSpot = spot;
      renderMeetingSpot();
      renderMembersOnMap();
    },
    onMessages: (msgs) => {
      state.messages = msgs || {};
      renderMessages();
    },
  });

  setInterval(() => {
    updateExpiryTicker();
    updateCallTimer();
  }, 1000);
}

function initMap() {
  map = new maplibregl.Map({
    container: "map",
    style: SATELLITE_STYLE,
    center: MEETPIN_CONFIG.defaultCenter,
    zoom: MEETPIN_CONFIG.defaultZoom,
    pitch: 52,
    bearing: -10,
    antialias: true,
    maxPitch: 75,
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

  map.on("style.load", () => {
    ensureLinesLayer();
    updateConnectionLines();
  });

  map.on("click", async (e) => {
    if (!state.isPickingPin) return;
    state.isPickingPin = false;
    el.pinPickBanner.classList.add("hidden");

    const { lng, lat } = e.lngLat;
    const label = prompt("Name this Meeting Spot (e.g. Coffee Shop, SM Entrance):", "Meeting Spot") || "Meeting Spot";
    await setMeetingSpot(state.roomCode, {
      label: label.trim(),
      lat,
      lng,
      setBy: state.myName,
    });
    await sendMessage(state.roomCode, {
      type: "pin",
      senderId: state.myPeerId,
      senderName: state.myName,
      text: `Meeting Spot pinned • ${label.trim()}`,
      lat,
      lng,
    });
    showToast(`Meeting Spot set: ${label.trim()}`);
  });
}

function ensureLinesLayer() {
  if (!map || map.getSource("friend-lines")) return;
  map.addSource("friend-lines", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addLayer({
    id: "friend-lines-layer",
    type: "line",
    source: "friend-lines",
    paint: {
      "line-color": "#38bdf8",
      "line-width": 3.5,
      "line-dasharray": [2, 2],
      "line-opacity": 0.92,
    },
  });
}

function updateConnectionLines() {
  if (!map || !map.getSource("friend-lines")) return;
  const features = [];
  if (state.meetingSpot) {
    for (const m of Object.values(state.members)) {
      if (m && m.sharing && typeof m.lat === "number" && typeof m.lng === "number") {
        features.push({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [m.lng, m.lat],
              [state.meetingSpot.lng, state.meetingSpot.lat],
            ],
          },
        });
      }
    }
  }
  map.getSource("friend-lines").setData({ type: "FeatureCollection", features });
}

function renderMeetingSpot() {
  if (!state.meetingSpot) {
    el.meetingSpotName.textContent = "Not set yet";
    el.mapSheetMiniTitle.textContent = "Meeting Spot • Not set";
    return;
  }
  el.meetingSpotName.textContent = state.meetingSpot.label;
  el.mapSheetMiniTitle.textContent = `Meeting Spot: ${state.meetingSpot.label}`;

  if (!meetingMarker && map) {
    const wrap = document.createElement("div");
    wrap.className = "meeting-marker";
    wrap.innerHTML = `
      <div class="meeting-flag">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
      </div>
      <span class="meeting-tag">${state.meetingSpot.label}</span>
    `;
    meetingMarker = new maplibregl.Marker({ element: wrap, anchor: "left" })
      .setLngLat([state.meetingSpot.lng, state.meetingSpot.lat])
      .addTo(map);
  } else if (meetingMarker) {
    meetingMarker.setLngLat([state.meetingSpot.lng, state.meetingSpot.lat]);
    const tag = meetingMarker.getElement().querySelector(".meeting-tag");
    if (tag) tag.textContent = state.meetingSpot.label;
  }
}

function computeEtaLabel(lat, lng) {
  if (!state.meetingSpot || typeof lat !== "number") return "";
  const km = turf.distance(
    turf.point([lng, lat]),
    turf.point([state.meetingSpot.lng, state.meetingSpot.lat]),
    { units: "kilometers" }
  );
  if (km < 0.1) return "Here";
  const mins = Math.max(1, Math.round((km / MEETPIN_CONFIG.avgTravelSpeedKmh) * 60));
  return `${mins} min`;
}

function renderMembersOnMap() {
  const list = Object.values(state.members);
  el.onlineCountLabel.textContent = `${list.length} online`;
  el.chatOnlineCount.textContent = String(list.length);

  const activeIds = new Set();
  for (const m of list) {
    if (!m || !m.sharing || typeof m.lat !== "number" || typeof m.lng !== "number") continue;
    activeIds.add(m.id);

    const eta = computeEtaLabel(m.lat, m.lng);
    const displayName = m.id === state.myPeerId ? "You" : m.name;
    const badgeText = eta ? `${displayName} • ${eta}` : displayName;

    if (!memberMarkers.has(m.id)) {
      const wrap = document.createElement("div");
      wrap.className = "friend-marker";
      const initials = (m.name || "?").slice(0, 2).toUpperCase();
      wrap.innerHTML = `
        <div class="friend-avatar" style="background:${m.color || "#0ea5e9"}">${initials}</div>
        <span class="friend-label">${badgeText}</span>
      `;
      const marker = new maplibregl.Marker({ element: wrap })
        .setLngLat([m.lng, m.lat])
        .addTo(map);
      memberMarkers.set(m.id, { marker, wrap });
    } else {
      const item = memberMarkers.get(m.id);
      item.marker.setLngLat([m.lng, m.lat]);
      const lbl = item.wrap.querySelector(".friend-label");
      if (lbl) lbl.textContent = badgeText;
    }
  }

  for (const [id, item] of memberMarkers.entries()) {
    if (!activeIds.has(id)) {
      item.marker.remove();
      memberMarkers.delete(id);
    }
  }

  updateConnectionLines();
}

function renderMessages() {
  const entries = Object.entries(state.messages).sort(([, a], [, b]) => (a.sentAt || 0) - (b.sentAt || 0));
  const renderedKeys = new Set(Array.from(el.messagesList.children).map((n) => n.dataset.msgKey));

  for (const [msgKey, msg] of entries) {
    if (renderedKeys.has(msgKey)) continue;

    if (msg.type === "pin") {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "msg-pin-card";
      card.dataset.msgKey = msgKey;
      card.textContent = `📍 ${msg.text} (Tap to view on map)`;
      card.addEventListener("click", () => {
        switchTab("mapView");
        if (map && typeof msg.lat === "number") {
          map.flyTo({ center: [msg.lng, msg.lat], zoom: 16, duration: 800 });
        }
      });
      el.messagesList.appendChild(card);
      continue;
    }

    if (msg.type === "system") {
      const sys = document.createElement("div");
      sys.className = "msg-sender";
      sys.dataset.msgKey = msgKey;
      sys.style.alignSelf = "center";
      sys.textContent = msg.text;
      el.messagesList.appendChild(sys);
      continue;
    }

    const isMine = msg.senderId === state.myPeerId;
    const row = document.createElement("div");
    row.className = `msg-row ${isMine ? "mine" : "other"}`;
    row.dataset.msgKey = msgKey;

    const sender = document.createElement("div");
    sender.className = "msg-sender";
    sender.textContent = isMine ? "You" : msg.senderName;

    const bubble = document.createElement("div");
    if (msg.type === "photo" && msg.mediaUrl) {
      bubble.className = "msg-bubble media-bubble";
      const img = document.createElement("img");
      img.className = "msg-media-img";
      img.src = msg.mediaUrl;
      img.alt = "Shared photo";
      img.loading = "lazy";
      img.addEventListener("click", () => {
        el.lightboxImg.src = msg.mediaUrl;
        el.photoLightbox.classList.remove("hidden");
      });
      bubble.appendChild(img);
    } else if (msg.type === "video" && msg.mediaUrl) {
      bubble.className = "msg-bubble media-bubble";
      const vid = document.createElement("video");
      vid.className = "msg-media-video";
      vid.src = dataUrlToBlobUrl(msgKey, msg.mediaUrl);
      vid.controls = true;
      vid.playsInline = true;
      vid.setAttribute("playsinline", "");
      vid.preload = "auto";
      vid.onerror = () => {
        const note = document.createElement("div");
        note.style.cssText = "font-size:11px;padding:6px 8px;color:#fff;";
        note.textContent = "Video format not supported on this browser";
        bubble.appendChild(note);
      };
      bubble.appendChild(vid);
    } else {
      bubble.className = "msg-bubble";
      bubble.textContent = msg.text;
    }

    row.appendChild(sender);
    row.appendChild(bubble);
    el.messagesList.appendChild(row);
  }

  el.messagesList.scrollTop = el.messagesList.scrollHeight;

  if (state.activeTab === "chatView") {
    state.lastSeenMsgCount = entries.length;
    el.unreadBadge.classList.add("hidden");
  } else {
    const unread = Math.max(0, entries.length - state.lastSeenMsgCount);
    el.unreadBadge.textContent = String(unread);
    el.unreadBadge.classList.toggle("hidden", unread === 0);
  }
}

function initVoiceManager() {
  state.voiceManager = new VoiceCallManager({
    roomCode: state.roomCode,
    myPeerId: state.myPeerId,
    audioContainer: el.remoteAudioContainer,
    onStateChange: ({ inCall, muted, startedAt }) => {
      state.callStartedAt = startedAt;
      el.joinCallBtn.classList.toggle("hidden", inCall);
      el.muteCallBtn.classList.toggle("hidden", !inCall);
      el.leaveCallBtn.classList.toggle("hidden", !inCall);
      el.chatVoiceBanner.classList.toggle("hidden", !inCall);

      el.muteCallBtn.textContent = muted ? "Unmute Mic" : "Mute Mic";
      el.chatMuteBtn.textContent = muted ? "Unmute" : "Mute";
      el.callStatusTitle.textContent = inCall ? "Connected to Voice Call" : "Ready to Join Voice";
      updateCallTimer();
    },
  });
}

function renderCallParticipants() {
  const inCallMembers = Object.values(state.members).filter((m) => m && m.inCall);
  el.mapVoiceText.textContent = inCallMembers.length > 0 ? `Voice Call • ${inCallMembers.length} Live` : "Voice Call";
  el.chatCallPeers.textContent = `${inCallMembers.length} in call`;

  el.callAvatarGrid.innerHTML = "";
  for (const m of inCallMembers) {
    const chip = document.createElement("div");
    chip.className = "call-peer-chip";
    chip.innerHTML = `
      <div class="call-peer-circle" style="background:${m.color || "#0ea5e9"}">${(m.name || "?").slice(0, 2).toUpperCase()}</div>
      <span>${m.id === state.myPeerId ? "You" : m.name}</span>
    `;
    el.callAvatarGrid.appendChild(chip);
  }
}

function updateCallTimer() {
  if (!state.callStartedAt) return;
  const secs = Math.floor((Date.now() - state.callStartedAt) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  el.chatCallTimer.textContent = `${mm}:${ss}`;
}

function updateExpiryTicker() {
  if (!state.roomMeta?.expiresAt) return;
  const leftMs = Math.max(0, state.roomMeta.expiresAt - Date.now());
  const h = Math.floor(leftMs / 3600000);
  const m = Math.floor((leftMs % 3600000) / 60000);
  const label = leftMs === 0 ? "Expired" : `${h}h ${m}m left`;
  el.expiryCountdown.textContent = label;
  el.chatExpiryPill.textContent = `Expires in ${h}h ${m}m`;
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === tabId));
  document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  if (tabId === "mapView" && map) {
    setTimeout(() => map.resize(), 50);
  }
  if (tabId === "chatView") {
    state.lastSeenMsgCount = Object.keys(state.messages).length;
    el.unreadBadge.classList.add("hidden");
    el.messagesList.scrollTop = el.messagesList.scrollHeight;
  }
}

async function shareRoomLink() {
  const url = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `Join MeetPin Room ${state.roomCode}`, url });
      return;
    } catch {}
  }
  await navigator.clipboard.writeText(url);
  showToast(`Room link copied! (${state.roomCode})`);
}

function bindRoomEvents() {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el.shareLinkBtn.addEventListener("click", shareRoomLink);
  el.chatShareBtn.addEventListener("click", shareRoomLink);
  el.mapVoicePill.addEventListener("click", () => switchTab("callView"));

  // Map Style & 3D controls
  el.satToggleBtn.addEventListener("click", () => {
    if (state.mapStyle === "satellite") return;
    state.mapStyle = "satellite";
    el.satToggleBtn.classList.add("active");
    el.streetsToggleBtn.classList.remove("active");
    map.setStyle(SATELLITE_STYLE);
  });

  el.streetsToggleBtn.addEventListener("click", () => {
    if (state.mapStyle === "streets") return;
    state.mapStyle = "streets";
    el.streetsToggleBtn.classList.add("active");
    el.satToggleBtn.classList.remove("active");
    map.setStyle(STREETS_3D_STYLE);
  });

  el.tilt3dBtn.addEventListener("click", () => {
    state.is3D = !state.is3D;
    el.tilt3dBtn.classList.toggle("active", state.is3D);
    map.easeTo({ pitch: state.is3D ? 52 : 0, bearing: state.is3D ? -10 : 0, duration: 450 });
  });

  // Set Meeting Pin
  el.setPinBtn.addEventListener("click", () => {
    state.isPickingPin = true;
    el.pinPickBanner.classList.remove("hidden");
  });
  el.cancelPinPickBtn.addEventListener("click", () => {
    state.isPickingPin = false;
    el.pinPickBanner.classList.add("hidden");
  });

  // 60fps Map Sheet Collapse
  const setCollapsed = (c) => {
    el.mapSheet.classList.toggle("collapsed", c);
    el.mapSheetToggleText.textContent = c ? "Show ▴" : "Hide ▾";
  };
  el.mapSheetHandle.addEventListener("click", () => setCollapsed(!el.mapSheet.classList.contains("collapsed")));
  let startY = null;
  el.mapSheetHandle.addEventListener("touchstart", (e) => (startY = e.touches[0].clientY), { passive: true });
  el.mapSheetHandle.addEventListener("touchend", (e) => {
    if (startY === null) return;
    const dy = e.changedTouches[0].clientY - startY;
    startY = null;
    if (dy > 24) setCollapsed(true);
    else if (dy < -24) setCollapsed(false);
  }, { passive: true });

  // Live Location Sharing Toggle
  el.shareLocToggle.addEventListener("change", () => {
    if (el.shareLocToggle.checked) startLocationSharing();
    else stopLocationSharing();
  });

  // Group Chat & Quick Pings
  el.chatForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    if (!text) return;
    el.chatInput.value = "";
    await sendMessage(state.roomCode, {
      type: "text",
      senderId: state.myPeerId,
      senderName: state.myName,
      text,
    });
  });

  document.querySelectorAll(".ping-chip").forEach((chip) => {
    chip.addEventListener("click", async () => {
      await sendMessage(state.roomCode, {
        type: "text",
        senderId: state.myPeerId,
        senderName: state.myName,
        text: chip.dataset.ping,
      });
    });
  });

  // Voice Call Controls
  el.joinCallBtn.addEventListener("click", async () => {
    try {
      await state.voiceManager.join(state.members);
      showToast("Joined live voice call");
    } catch (err) {
      showToast(err.message || "Microphone access denied");
    }
  });
  el.muteCallBtn.addEventListener("click", () => state.voiceManager.toggleMute());
  el.chatMuteBtn.addEventListener("click", () => state.voiceManager.toggleMute());
  el.leaveCallBtn.addEventListener("click", () => state.voiceManager.leave());
  el.chatLeaveCallBtn.addEventListener("click", () => state.voiceManager.leave());

  // Photo & 5-Second Video Sharing
  el.photoBtn.addEventListener("click", () => el.photoFileInput.click());
  el.photoFileInput.addEventListener("change", handlePhotoUpload);
  el.photoLightbox.addEventListener("click", () => el.photoLightbox.classList.add("hidden"));

  el.videoBtn.addEventListener("click", openVideoRecorderModal);
  el.closeVideoModalBtn.addEventListener("click", closeVideoRecorderModal);
  el.startRecBtn.addEventListener("click", startShortVideoRecording);
  el.stopRecBtn.addEventListener("click", stopShortVideoRecording);
  el.pickVideoFileBtn.addEventListener("click", () => el.videoFileInput.click());
  el.videoFileInput.addEventListener("change", handleVideoFileUpload);
}

const MAX_VIDEO_SECONDS = 5;
const MAX_VIDEO_BYTES = 2.8 * 1024 * 1024;
let recStream = null;
let mediaRecorder = null;
let recChunks = [];
let recInterval = null;
let recStartMs = 0;

function compressImageToDataUrl(file, maxDim = 960, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read image"));
    };
    img.src = objectUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Failed to read media"));
    reader.readAsDataURL(blob);
  });
}

async function handlePhotoUpload(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    showToast("Sending photo...");
    const dataUrl = await compressImageToDataUrl(file);
    await sendMessage(state.roomCode, {
      type: "photo",
      senderId: state.myPeerId,
      senderName: state.myName,
      mediaUrl: dataUrl,
      text: "Sent a photo",
    });
  } catch (err) {
    showToast(err.message || "Could not send photo");
  }
}

async function openVideoRecorderModal() {
  el.videoModal.classList.remove("hidden");
  el.recProgressBar.style.width = "0%";
  el.recTimerText.textContent = "0.0s / 5.0s";
  el.startRecBtn.classList.remove("hidden");
  el.stopRecBtn.classList.add("hidden");

  try {
    recStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: true,
    });
    el.videoPreview.srcObject = recStream;
  } catch {
    showToast("Camera unavailable — you can still tap Upload File (5s max)");
  }
}

function closeVideoRecorderModal() {
  clearInterval(recInterval);
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.onstop = null;
    mediaRecorder.stop();
  }
  if (recStream) {
    recStream.getTracks().forEach((t) => t.stop());
    recStream = null;
  }
  el.videoPreview.srcObject = null;
  el.videoModal.classList.add("hidden");
}

function startShortVideoRecording() {
  if (!recStream) {
    showToast("Camera not ready — tap Upload File instead");
    return;
  }
  recChunks = [];
  // Prefer MP4 first for universal playback (iOS Safari + Android + Desktop), fallback to WebM
  const preferredMimes = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || "";

  mediaRecorder = new MediaRecorder(recStream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 450000,
    audioBitsPerSecond: 64000,
  });

  mediaRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
  };

  mediaRecorder.onstop = async () => {
    clearInterval(recInterval);
    const cleanType = (mediaRecorder.mimeType || "video/webm").split(";")[0];
    const blob = new Blob(recChunks, { type: cleanType });
    closeVideoRecorderModal();
    if (blob.size > MAX_VIDEO_BYTES) {
      showToast("Video too large — try a shorter clip");
      return;
    }
    try {
      showToast("Sending 5s video...");
      const dataUrl = await blobToDataUrl(blob);
      await sendMessage(state.roomCode, {
        type: "video",
        senderId: state.myPeerId,
        senderName: state.myName,
        mediaUrl: dataUrl,
        text: "Sent a 5s video",
      });
    } catch {
      showToast("Could not send video");
    }
  };

  recStartMs = Date.now();
  el.startRecBtn.classList.add("hidden");
  el.stopRecBtn.classList.remove("hidden");
  mediaRecorder.start(250);

  recInterval = setInterval(() => {
    const elapsed = (Date.now() - recStartMs) / 1000;
    const clamped = Math.min(MAX_VIDEO_SECONDS, elapsed);
    el.recProgressBar.style.width = `${(clamped / MAX_VIDEO_SECONDS) * 100}%`;
    el.recTimerText.textContent = `${clamped.toFixed(1)}s / 5.0s`;
    if (elapsed >= MAX_VIDEO_SECONDS) {
      stopShortVideoRecording();
    }
  }, 100);
}

function stopShortVideoRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  }
}

async function handleVideoFileUpload(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;

  // Enforce strict 5-second video duration limit
  const tempUrl = URL.createObjectURL(file);
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.src = tempUrl;

  probe.onloadedmetadata = async () => {
    URL.revokeObjectURL(tempUrl);
    if (probe.duration > MAX_VIDEO_SECONDS + 0.5) {
      showToast(`Video is ${probe.duration.toFixed(1)}s — limited to 5 seconds max!`);
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      showToast("Video file is too large (max ~2.8 MB). Use the 5s Record button!");
      return;
    }
    closeVideoRecorderModal();
    try {
      showToast("Sending short video...");
      const dataUrl = await blobToDataUrl(file);
      await sendMessage(state.roomCode, {
        type: "video",
        senderId: state.myPeerId,
        senderName: state.myName,
        mediaUrl: dataUrl,
        text: "Sent a short video",
      });
    } catch {
      showToast("Could not send video");
    }
  };

  probe.onerror = () => {
    URL.revokeObjectURL(tempUrl);
    showToast("Unsupported video format");
  };
}

function startLocationSharing() {
  if (!("geolocation" in navigator)) {
    showToast("GPS not supported in this browser");
    el.shareLocToggle.checked = false;
    return;
  }
  el.shareLocLabel.textContent = "Sharing Location: ON";
  let firstFix = true;

  state.watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      const now = Date.now();
      const { latitude: lat, longitude: lng } = pos.coords;
      if (firstFix && map) {
        firstFix = false;
        map.flyTo({ center: [lng, lat], zoom: 16, pitch: state.is3D ? 55 : 0, duration: 850 });
      }
      if (now - state.lastGpsSent < MEETPIN_CONFIG.gpsUpdateIntervalMs) return;
      state.lastGpsSent = now;
      await updateMember(state.roomCode, state.myPeerId, { sharing: true, lat, lng });
    },
    (err) => {
      showToast(`GPS error: ${err.message}`);
      stopLocationSharing();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
  );
}

async function stopLocationSharing() {
  if (state.watchId !== null) {
    navigator.geolocation.clearWatch(state.watchId);
    state.watchId = null;
  }
  el.shareLocToggle.checked = false;
  el.shareLocLabel.textContent = "Sharing Location: OFF";
  await updateMember(state.roomCode, state.myPeerId, { sharing: false, lat: null, lng: null });
}

initLobby();
