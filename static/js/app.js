import { MEETPIN_CONFIG } from "./config.js?v=6";
import {
  createRoom,
  deleteRoom,
  generatePeerId,
  generateRoomCode,
  getRoomMeta,
  joinMember,
  leaveMember,
  restorePresence,
  sendMessage,
  serverNow,
  setMeetingSpot,
  subscribeMaintenance,
  subscribeRoom,
  updateMember,
} from "./room-service.js?v=10";
import {
  LIMITS,
  cleanText,
  escapeHtml,
  isSafePhotoUrl,
  isValidRoomCode,
  normalizeMembers,
  normalizeSpot,
} from "./sanitize.js?v=1";
import {
  detectBrowser,
  externalBrowserLink,
  isLocationAlreadyAllowed,
  locationSteps,
  watchLocation,
} from "./location.js?v=1";
import { createMapPanels } from "./map-panels.js?v=3";
import { createRouteSource } from "./route-sources.js?v=1";
import { createRoutePlanner } from "./routing.js?v=2";
import { VoiceCallManager } from "./voice-call.js?v=6";

function getCookie(name) {
  const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[2]) : "";
}

function setCookie(name, value, days = 30) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function deleteCookie(name) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
}

let cookiesAllowed = getCookie("meetpin_cookie_consent") === "allow";

function getOrCreatePersistentPeerId() {
  if (cookiesAllowed) {
    let id = getCookie("meetpin_peer_id") || localStorage.getItem("meetpin_peer_id");
    if (!id) id = generatePeerId();
    setCookie("meetpin_peer_id", id, 30);
    localStorage.setItem("meetpin_peer_id", id);
    return id;
  }
  let sessionId = sessionStorage.getItem("meetpin_peer_id");
  if (!sessionId) {
    sessionId = generatePeerId();
    sessionStorage.setItem("meetpin_peer_id", sessionId);
  }
  return sessionId;
}

const ROOMS_KEY = "meetpin_rooms";

function readRememberedRooms() {
  try {
    return JSON.parse(localStorage.getItem(ROOMS_KEY)) || {};
  } catch {
    return {};
  }
}

function rememberRoom(code, expiresAt) {
  if (!cookiesAllowed || !expiresAt) return;
  localStorage.setItem(ROOMS_KEY, JSON.stringify({ ...readRememberedRooms(), [code]: expiresAt }));
}

/** Deletes this device's expired rooms that nobody had open when their time ran out. */
async function sweepExpiredRooms() {
  const rooms = readRememberedRooms();
  for (const [code, expiresAt] of Object.entries(rooms)) {
    if (expiresAt > Date.now()) continue;
    try {
      if (isValidRoomCode(code)) await getRoomMeta(code); // deletes the room if it really expired
      const latest = readRememberedRooms();
      delete latest[code];
      localStorage.setItem(ROOMS_KEY, JSON.stringify(latest));
    } catch (err) {
      console.warn("Could not clean up an expired room:", err);
    }
  }
}

const SATELLITE_STYLE = {
  version: 8,
  sources: {
    "hidpi-satellite": {
      type: "raster",
      tiles: [
        "https://mt0.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&scale=2",
        "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&scale=2",
        "https://mt2.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&scale=2",
        "https://mt3.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&scale=2",
      ],
      tileSize: 256,
      maxzoom: 21,
      attribution: "Satellite &copy; Google",
    },
  },
  layers: [
    { id: "sat-base", type: "raster", source: "hidpi-satellite" },
  ],
};

const STREETS_3D_STYLE = "https://tiles.openfreemap.org/styles/liberty";

const state = {
  durationHours: 4,
  roomCode: null,
  roomMeta: null,
  myPeerId: getOrCreatePersistentPeerId(),
  myName: "",
  members: {},
  meetingSpot: null,
  messages: {},
  activeTab: "mapView",
  lastSeenMsgCount: 0,
  mapStyle: "satellite",
  is3D: true,
  isPickingPin: false,
  stopWatching: null,
  lastGpsSent: 0,
  voiceManager: null,
  callStartedAt: null,
  unsubRoom: null,
  roomEventsBound: false,
  tickerInterval: null,
  rejoinTimer: null,
  myCoords: null,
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
  copyCodeMapBtn: document.getElementById("copyCodeMapBtn"),
  copyCodeChatBtn: document.getElementById("copyCodeChatBtn"),
  leaveRoomMapBtn: document.getElementById("leaveRoomMapBtn"),
  leaveRoomChatBtn: document.getElementById("leaveRoomChatBtn"),
  satToggleBtn: document.getElementById("satToggleBtn"),
  streetsToggleBtn: document.getElementById("streetsToggleBtn"),
  tilt3dBtn: document.getElementById("tilt3dBtn"),
  myLocBtn: document.getElementById("myLocBtn"),
  fitAllBtn: document.getElementById("fitAllBtn"),
  memberJumpRow: document.getElementById("memberJumpRow"),
  mapVoicePill: document.getElementById("mapVoicePill"),
  mapVoiceText: document.getElementById("mapVoiceText"),
  placeSearchInput: document.getElementById("placeSearchInput"),
  clearSearchBtn: document.getElementById("clearSearchBtn"),
  searchResults: document.getElementById("searchResults"),
  centerCrosshair: document.getElementById("centerCrosshair"),
  pinPickBanner: document.getElementById("pinPickBanner"),
  pinPickTitle: document.getElementById("pinPickTitle"),
  confirmPinBtn: document.getElementById("confirmPinBtn"),
  cancelPinPickBtn: document.getElementById("cancelPinPickBtn"),

  mapTop: document.getElementById("mapTop"),
  mapBottom: document.getElementById("mapBottom"),
  mapSheet: document.getElementById("mapSheet"),
  mapSheetMiniTitle: document.getElementById("mapSheetMiniTitle"),
  routeRow: document.getElementById("routeRow"),
  routeCredit: document.getElementById("routeCredit"),
  mapSheetMiniShare: document.getElementById("mapSheetMiniShare"),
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
  cameraModal: document.getElementById("cameraModal"),
  closeCameraBtn: document.getElementById("closeCameraBtn"),
  cameraPreview: document.getElementById("cameraPreview"),
  flipCameraBtn: document.getElementById("flipCameraBtn"),
  snapPhotoBtn: document.getElementById("snapPhotoBtn"),
  locationHelp: document.getElementById("locationHelp"),
  locHelpTitle: document.getElementById("locHelpTitle"),
  locHelpIntro: document.getElementById("locHelpIntro"),
  locHelpSteps: document.getElementById("locHelpSteps"),
  locHelpCloseBtn: document.getElementById("locHelpCloseBtn"),
  locHelpOpenLink: document.getElementById("locHelpOpenLink"),
  locHelpCopyBtn: document.getElementById("locHelpCopyBtn"),
  locHelpRetryBtn: document.getElementById("locHelpRetryBtn"),
  locHelpReloadBtn: document.getElementById("locHelpReloadBtn"),
  photoLightbox: document.getElementById("photoLightbox"),
  lightboxImg: document.getElementById("lightboxImg"),
  maintenanceOverlay: document.getElementById("maintenanceOverlay"),
  maintenanceMsg: document.getElementById("maintenanceMsg"),
  prefsPrompt: document.getElementById("prefsPrompt"),
  prefsAllowBtn: document.getElementById("prefsAllowBtn"),
  prefsDeclineBtn: document.getElementById("prefsDeclineBtn"),
  svCloseBtn: document.getElementById("svCloseBtn"),
  svOpenLink: document.getElementById("svOpenLink"),
  svDirLink: document.getElementById("svDirLink"),
  svThumbImg: document.getElementById("svThumbImg"),
  svTitle: document.getElementById("svTitle"),
  svOrbitBtn: document.getElementById("svOrbitBtn"),
};

let map = null;
let meetingMarker = null;
let myLocalMarker = null;
const memberMarkers = new Map();
let pendingPinLabel = "Meeting Spot";
let searchDebounceTimer = null;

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

function initCookieConsent() {
  const existing = getCookie("meetpin_cookie_consent") || sessionStorage.getItem("meetpin_cookie_choice");
  if (!existing && el.prefsPrompt) {
    el.prefsPrompt.classList.remove("hidden");
  }

  el.prefsAllowBtn?.addEventListener("click", () => {
    cookiesAllowed = true;
    setCookie("meetpin_cookie_consent", "allow", 365);
    setCookie("meetpin_peer_id", state.myPeerId, 30);
    localStorage.setItem("meetpin_peer_id", state.myPeerId);
    const currentName = state.myName || el.displayNameInput.value.trim();
    if (currentName) {
      setCookie("meetpin_name", currentName, 30);
      localStorage.setItem("meetpin_name", currentName);
    }
    el.prefsPrompt.classList.add("hidden");
    showToast("Cookies allowed — username saved!");
  });

  el.prefsDeclineBtn?.addEventListener("click", () => {
    cookiesAllowed = false;
    sessionStorage.setItem("meetpin_cookie_choice", "decline");
    deleteCookie("meetpin_cookie_consent");
    deleteCookie("meetpin_name");
    deleteCookie("meetpin_peer_id");
    localStorage.removeItem("meetpin_name");
    localStorage.removeItem("meetpin_peer_id");
    localStorage.removeItem(ROOMS_KEY);
    el.prefsPrompt.classList.add("hidden");
    showToast("Cookies declined (session only)");
  });
}

function initLobby() {
  initCookieConsent();
  sweepExpiredRooms();
  const savedName = cookiesAllowed ? (getCookie("meetpin_name") || localStorage.getItem("meetpin_name")) : "";
  if (savedName) el.displayNameInput.value = savedName;

  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get("room") || "").trim().toUpperCase();
  if (isValidRoomCode(urlRoom)) {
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
    if (!isValidRoomCode(code)) return showLobbyError("Enter a valid room code.");
    el.lobbyError.classList.add("hidden");
    el.joinRoomBtn.disabled = true;
    try {
      const meta = await getRoomMeta(code);
      if (!meta) {
        showLobbyError(`Room "${code}" not found.`);
        el.joinRoomBtn.disabled = false;
        return;
      }
      if (meta.expiredDeleted || (meta.expiresAt && serverNow() > meta.expiresAt)) {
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
  if (cookiesAllowed) {
    setCookie("meetpin_name", name, 30);
    setCookie("meetpin_peer_id", state.myPeerId, 30);
    localStorage.setItem("meetpin_name", name);
    localStorage.setItem("meetpin_peer_id", state.myPeerId);
  }
  el.messagesList.innerHTML = "";
  state.messages = {};
  state.members = {};
  state.meetingSpot = null;
  state.roomMeta = null;
  state.lastSeenMsgCount = 0;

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

  if (!map) initMap();
  else setTimeout(() => map.resize(), 60);
  initVoiceManager();
  if (!state.roomEventsBound) {
    bindRoomEvents();
    state.roomEventsBound = true;
  }

  const unsubRoom = await subscribeRoom(roomCode, {
    onMeta: (meta) => {
      if (state.roomCode !== roomCode) return;
      if (!meta) return endExpiredRoom(); // someone's device already deleted it
      state.roomMeta = meta;
      rememberRoom(roomCode, meta.expiresAt);
      updateExpiryTicker();
    },
    onMembers: (members) => {
      if (state.roomCode !== roomCode) return;
      state.members = normalizeMembers(members);
      renderMembersOnMap();
      renderCallParticipants();
      state.voiceManager.syncPeers(state.members);
      if (!state.members[state.myPeerId]) scheduleRejoin();
    },
    onMeetingSpot: (spot) => {
      state.meetingSpot = normalizeSpot(spot);
      renderMeetingSpot();
      renderMembersOnMap();
    },
    onMessages: (msgs) => {
      state.messages = msgs || {};
      renderMessages();
    },
  });
  // The room can turn out to be expired while we were still subscribing
  if (state.roomCode !== roomCode) return unsubRoom();
  state.unsubRoom = unsubRoom;

  clearInterval(state.tickerInterval);
  state.tickerInterval = setInterval(() => {
    updateExpiryTicker();
    updateCallTimer();
  }, 1000);
}

/** Firebase can drop our record while we are still here (e.g. after a phone loses signal). */
function scheduleRejoin() {
  if (state.rejoinTimer) return;
  state.rejoinTimer = setTimeout(() => {
    state.rejoinTimer = null;
    if (state.roomCode && !state.members[state.myPeerId]) restorePresence();
  }, 1500);
}

async function quitRoom() {
  if (!state.roomCode) return;
  const code = state.roomCode;
  const name = state.myName;
  const callEnded = closeRoomUi();
  showToast("You left the room");

  // Sent together, in order, so a slow connection cannot leave us half-joined
  const results = await Promise.allSettled([
    callEnded,
    sendMessage(code, {
      type: "system",
      senderId: state.myPeerId,
      senderName: name,
      text: `${name} quit this conversation`,
    }),
    leaveMember(code, state.myPeerId),
  ]);
  for (const r of results) if (r.reason) console.warn("Error while quitting room:", r.reason);
}

/** Time is up: everyone still inside goes back to the lobby and the room data is deleted. */
async function endExpiredRoom() {
  if (!state.roomCode) return;
  const code = state.roomCode;
  const callEnded = closeRoomUi();
  showLobbyError(`Room "${code}" has expired and its chat, photos and locations were deleted.`);

  // Delete last, so our own goodbye writes cannot bring the room back
  const results = await Promise.allSettled([callEnded, leaveMember(code, state.myPeerId), deleteRoom(code)]);
  for (const r of results) if (r.reason) console.warn("Error while closing expired room:", r.reason);
}

/** Stops everything tied to the room and shows the lobby. Resolves once the call is closed. */
function closeRoomUi() {
  state.roomCode = null;
  state.stopWatching?.();
  state.stopWatching = null;
  closeLocationHelp();
  clearInterval(state.tickerInterval);
  clearTimeout(state.rejoinTimer);
  state.rejoinTimer = null;
  state.lastGpsSent = 0;
  state.unsubRoom?.();
  state.unsubRoom = null;
  const callEnded = state.voiceManager?.dispose();

  closeLiveCamera();
  el.photoLightbox.classList.add("hidden");
  closeSearchResults();
  el.placeSearchInput.value = "";
  el.clearSearchBtn.classList.add("hidden");
  panels.reset();
  exitPinpointMode();
  el.shareLocToggle.checked = false;
  setShareLabel("Sharing Location: OFF");

  // Clear markers & reset UI to Lobby
  for (const item of memberMarkers.values()) item.marker.remove();
  memberMarkers.clear();
  routePlanner.clear();
  if (meetingMarker) {
    meetingMarker.remove();
    meetingMarker = null;
  }
  el.messagesList.innerHTML = "";
  window.history.replaceState({}, "", window.location.pathname);

  el.createRoomBtn.disabled = false;
  el.joinRoomBtn.disabled = false;
  el.roomCodeInput.value = "";
  el.lobbyError.classList.add("hidden");
  el.roomApp.classList.add("hidden");
  el.lobbyScreen.classList.remove("hidden");
  switchTab("mapView");
  return callEnded;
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

  // Tap any spot on the map to pop up the bottom-left 360° Street View preview card
  map.on("click", (e) => {
    if (closeSearchResults() || state.isPickingPin) return;
    const option = routeOptionAt(e.point);
    if (option >= 0) return chooseRoute(option);
    showStreetViewCard(e.lngLat.lat, e.lngLat.lng, "This spot");
  });
  // Dragging the map means the user is done with the list
  map.on("dragstart", closeSearchResults);

  // Never prompt just for entering a room: a surprised "Don't Allow" blocks sharing later
  isLocationAlreadyAllowed().then((allowed) => {
    if (allowed) locateMeLocally(true);
  });
}

const panels = createMapPanels();
let svCoords = null;

function latLngToTile(lat, lng, zoom) {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

function showStreetViewCard(lat, lng, title = "This spot") {
  svCoords = { lat, lng };
  const tile = latLngToTile(lat, lng, 19);
  el.svThumbImg.src = `https://mt1.google.com/vt/lyrs=y&x=${tile.x}&y=${tile.y}&z=19&scale=2`;
  el.svOpenLink.href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;
  if (el.svDirLink) {
    el.svDirLink.href = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
  }
  el.svTitle.textContent = title;
  panels.showCard();
}

function renderMyLocalDot(lat, lng) {
  state.myCoords = { lat, lng };
  if (!map) return;
  if (!myLocalMarker) {
    const dot = document.createElement("div");
    dot.style.cssText =
      "width:18px;height:18px;border-radius:50%;background:#0ea5e9;border:3px solid #ffffff;box-shadow:0 0 0 7px rgba(14,165,233,0.28),0 2px 8px rgba(0,0,0,0.3);";
    myLocalMarker = new maplibregl.Marker({ element: dot }).setLngLat([lng, lat]).addTo(map);
  } else {
    myLocalMarker.setLngLat([lng, lat]);
  }
}

function locateMeLocally(flyToMe = true) {
  if (!("geolocation" in navigator)) return;
  const onPosition = (pos) => {
    const { latitude: lat, longitude: lng } = pos.coords;
    renderMyLocalDot(lat, lng);
    if (flyToMe && map) {
      map.flyTo({ center: [lng, lat], zoom: 16, pitch: state.is3D ? 55 : 0, duration: 850 });
    }
  };
  navigator.geolocation.getCurrentPosition(
    onPosition,
    (err) => {
      const retry = () => locateMeLocally(flyToMe); // only shows me the dot, never starts sharing
      if (err.code === 1) return openLocationHelp("denied", retry);
      // Weak GPS: a Wi-Fi/cell estimate is still useful
      navigator.geolocation.getCurrentPosition(
        onPosition,
        (e) => openLocationHelp(e.code === 1 ? "denied" : "trouble", retry),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 }
      );
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
  );
}

function enterPinpointMode(suggestedLabel = "Meeting Spot") {
  state.isPickingPin = true;
  pendingPinLabel = suggestedLabel || "Meeting Spot";
  el.pinPickTitle.textContent = `Pinpoint: ${pendingPinLabel}`;
  el.centerCrosshair.classList.remove("hidden");
  el.pinPickBanner.classList.remove("hidden");
  el.mapSheet.classList.add("hidden");
  panels.foldCard();
}

function exitPinpointMode() {
  state.isPickingPin = false;
  el.centerCrosshair.classList.add("hidden");
  el.pinPickBanner.classList.add("hidden");
  el.mapSheet.classList.remove("hidden");
}

async function confirmPinpointSpot() {
  if (!map) return;
  const center = map.getCenter();
  const lat = center.lat;
  const lng = center.lng;
  const label = cleanText(prompt("Confirm Meeting Spot name:", pendingPinLabel) || pendingPinLabel, LIMITS.label) || "Meeting Spot";
  exitPinpointMode();

  await setMeetingSpot(state.roomCode, {
    label: label,
    lat,
    lng,
    setBy: state.myName,
  });
  await sendMessage(state.roomCode, {
    type: "pin",
    senderId: state.myPeerId,
    senderName: state.myName,
    text: `Meeting Spot pinned • ${label}`,
    lat,
    lng,
  });
  showToast(`Meeting Spot set: ${label}`);
}

let searchId = 0;

/** Hides the list and drops any search still loading, so it cannot reopen it. Returns whether it was open. */
function closeSearchResults() {
  clearTimeout(searchDebounceTimer);
  searchId++;
  const wasOpen = !el.searchResults.classList.contains("hidden");
  el.searchResults.classList.add("hidden");
  if (wasOpen) el.placeSearchInput.blur(); // puts the phone keyboard away too
  return wasOpen;
}

async function searchPlacesFree(query) {
  const id = ++searchId;
  const q = query.trim();
  if (q.length < 2) {
    el.searchResults.classList.add("hidden");
    return;
  }

  const refCoords = state.myCoords
    ? state.myCoords
    : map
    ? { lat: map.getCenter().lat, lng: map.getCenter().lng }
    : { lat: 15.135, lng: 120.585 };
  let items = [];

  try {
    // 100% Free Photon OpenStreetMap Geocoder biased toward user's live location
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${refCoords.lat}&lon=${refCoords.lng}&limit=10`;
    const res = await fetch(url);
    const data = await res.json();
    items = (data.features || []).map((f) => {
      const p = f.properties || {};
      const title = p.name || p.street || q;
      const subParts = [p.street, p.district, p.city || p.county, p.state].filter(Boolean);
      const lng = f.geometry.coordinates[0];
      const lat = f.geometry.coordinates[1];
      const distKm = turf.distance(turf.point([refCoords.lng, refCoords.lat]), turf.point([lng, lat]), {
        units: "kilometers",
      });
      return {
        title,
        subtitle: subParts.join(", ") || "Philippines",
        lng,
        lat,
        distKm,
      };
    });
  } catch {
    items = [];
  }

  // Fallback to Nominatim if Photon returned nothing
  if (items.length === 0) {
    try {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=ph&q=${encodeURIComponent(q)}`;
      const res = await fetch(nomUrl);
      const data = await res.json();
      items = (data || []).map((d) => {
        const lng = Number(d.lon);
        const lat = Number(d.lat);
        const distKm = turf.distance(turf.point([refCoords.lng, refCoords.lat]), turf.point([lng, lat]), {
          units: "kilometers",
        });
        return {
          title: d.display_name.split(",")[0],
          subtitle: d.display_name.split(",").slice(1, 4).join(",").trim(),
          lng,
          lat,
          distKm,
        };
      });
    } catch {}
  }

  if (id !== searchId) return; // cleared, closed or typed again meanwhile

  // Sort strictly from nearest to farthest from user's location
  items.sort((a, b) => a.distKm - b.distKm);
  items = items.slice(0, 6);

  el.searchResults.innerHTML = "";
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "search-item";
    empty.innerHTML = `<span class="search-item-title">No places found for "${escapeHtml(q)}"</span><span class="search-item-sub">Try adding city name (e.g. Jollibee Angeles)</span>`;
    el.searchResults.appendChild(empty);
  } else {
    for (const item of items) {
      const distLabel = item.distKm < 1 ? `${Math.round(item.distKm * 1000)} m` : `${item.distKm.toFixed(1)} km`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "search-item";
      btn.innerHTML = `<span class="search-item-title">${escapeHtml(item.title)} <span style="color:#0284c7;font-size:11px;font-weight:800;">• ${distLabel}</span></span><span class="search-item-sub">${escapeHtml(item.subtitle)}</span>`;
      btn.addEventListener("click", () => {
        closeSearchResults();
        el.placeSearchInput.value = item.title;
        el.clearSearchBtn.classList.remove("hidden");
        if (map) {
          map.flyTo({ center: [item.lng, item.lat], zoom: 17.5, pitch: state.is3D ? 50 : 0, duration: 900 });
        }
        showStreetViewCard(item.lat, item.lng, item.title);
        // Enter pinpoint mode so user can freely drag to the exact spot (e.g. right in front of Jollibee)
        enterPinpointMode(item.title);
      });
      el.searchResults.appendChild(btn);
    }
  }
  el.searchResults.classList.remove("hidden");
}

const routeSource = createRouteSource({ tomtomKey: MEETPIN_CONFIG.tomtomKey });
const routePlanner = createRoutePlanner({
  onRoute: () => renderMembersOnMap(),
  fetchRoutes: routeSource.fetchRoutes,
});

/** White chevron that points along the route, drawn here so no image file is needed. */
function routeArrowImage() {
  const size = 28;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 5;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(10, 6);
  ctx.lineTo(18, 14);
  ctx.lineTo(10, 22);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function ensureLinesLayer() {
  if (!map || map.getSource("friend-lines")) return;
  if (!map.hasImage("route-arrow")) map.addImage("route-arrow", routeArrowImage(), { pixelRatio: 2 });
  map.addSource("friend-lines", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  // kind: "mine" (the way I chose), "option" (my other ways), "friend", "straight" (no road route)
  const addLine = (id, kind, paint) =>
    map.addLayer({
      id,
      type: "line",
      source: "friend-lines",
      filter: ["==", ["get", "kind"], kind],
      layout: kind === "straight" ? {} : { "line-cap": "round", "line-join": "round" },
      paint,
    });
  addLine("route-option-edge", "option", { "line-color": "#475569", "line-width": 8 });
  addLine("route-option", "option", { "line-color": "#cbd5e1", "line-width": 5 });
  addLine("route-friend", "friend", { "line-color": "#38bdf8", "line-width": 4, "line-opacity": 0.92 });
  addLine("route-straight", "straight", {
    "line-color": "#38bdf8",
    "line-width": 3.5,
    "line-dasharray": [2, 2],
    "line-opacity": 0.92,
  });
  addLine("route-mine-edge", "mine", { "line-color": "#ffffff", "line-width": 12 });
  addLine("route-mine", "mine", { "line-color": "#0284c7", "line-width": 8 });
  map.addLayer({
    id: "route-mine-arrows",
    type: "symbol",
    source: "friend-lines",
    filter: ["==", ["get", "kind"], "mine"],
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 60,
      "icon-image": "route-arrow",
      "icon-size": 0.55,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  });
}

/** The way from a member to the meeting spot, or null if either is unknown. Only I get choices. */
function routeOf(m) {
  if (!state.meetingSpot || !m?.sharing || typeof m.lat !== "number" || typeof m.lng !== "number") return null;
  const to = [state.meetingSpot.lng, state.meetingSpot.lat];
  return routePlanner.route(m.id, [m.lng, m.lat], to, { choices: m.id === state.myPeerId });
}

function updateConnectionLines() {
  const source = map?.getSource("friend-lines");
  if (!source) return;
  const features = [];
  const usedSources = new Set();
  const add = (line, kind, index = 0) =>
    features.push({ type: "Feature", properties: { kind, index }, geometry: { type: "LineString", coordinates: line } });

  for (const m of Object.values(state.members)) {
    const route = routeOf(m);
    if (!route) continue;
    route.options.forEach((o) => usedSources.add(o.source));
    if (route.options.length === 0) add(route.line, "straight");
    else if (m.id !== state.myPeerId) add(route.line, "friend");
    else route.options.forEach((o, i) => add(o.line, i === route.chosen ? "mine" : "option", i));
  }
  // The map's credit line reads this again each time the data changes
  const credit = usedSources.size ? `Routes ${[...usedSources].map(routeSource.credit).join(", ")}` : "";
  source.attribution = credit || undefined;
  el.routeCredit.classList.toggle("hidden", !credit);
  if (el.routeCredit.dataset.shown !== credit) {
    el.routeCredit.dataset.shown = credit;
    el.routeCredit.innerHTML = credit; // fixed links; TomTom's own text is escaped in route-sources.js
  }
  source.setData({ type: "FeatureCollection", features });
}

/** Buttons for my ways to the meeting spot, shortest first. */
function renderRouteChoices() {
  const options = routeOf(state.members[state.myPeerId])?.options || [];
  const chosen = options.length ? routeOf(state.members[state.myPeerId]).chosen : 0;
  el.routeRow.classList.toggle("hidden", options.length === 0);

  // Keep the buttons in place while the numbers change, so a tap is never lost
  while (el.routeRow.children.length > options.length) el.routeRow.lastChild.remove();
  while (el.routeRow.children.length < options.length) {
    const index = el.routeRow.children.length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "route-chip";
    btn.append(document.createElement("strong"), document.createElement("span"));
    btn.addEventListener("click", () => chooseRoute(index));
    el.routeRow.append(btn);
  }

  const fastest = Math.min(...options.map((o) => o.seconds));
  options.forEach((o, i) => {
    const btn = el.routeRow.children[i];
    const names = [i === 0 && "Shortest", o.seconds === fastest && "Fastest"].filter(Boolean);
    const name = options.length === 1 ? "Your route" : names.join(" & ") || `Option ${i + 1}`;
    btn.firstChild.textContent = name;
    btn.lastChild.textContent = `${minutesLabel(o.seconds)} • ${distanceLabel(o.metres)}`;
    btn.setAttribute("aria-pressed", String(i === chosen));
  });
}

function minutesLabel(seconds) {
  const mins = Math.max(1, Math.round(seconds / 60));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

function distanceLabel(metres) {
  return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

/** Follows another of my routes and shows all of it on the map. */
function chooseRoute(index) {
  routePlanner.choose(state.myPeerId, index);
  renderMembersOnMap();
  const line = routeOf(state.members[state.myPeerId])?.line;
  if (!map || !line) return;
  const bounds = new maplibregl.LngLatBounds(line[0], line[0]);
  line.forEach((p) => bounds.extend(p));
  // Tilted less, so the far end of the route is not squeezed
  map.fitBounds(bounds, { padding: visibleMapPadding(26), maxZoom: 16.5, pitch: state.is3D ? 25 : 0, duration: 900 });
}

/** Index of my other route under a tap, or -1. */
function routeOptionAt({ x, y }) {
  if (!map.getLayer("route-option")) return -1;
  const reach = 12; // finger-sized
  const box = [[x - reach, y - reach], [x + reach, y + reach]];
  return map.queryRenderedFeatures(box, { layers: ["route-option"] })[0]?.properties.index ?? -1;
}

function renderMeetingSpot() {
  if (!state.meetingSpot) {
    el.meetingSpotName.textContent = "Not set yet";
    el.mapSheetMiniTitle.textContent = "No meeting spot yet";
    return;
  }
  el.meetingSpotName.textContent = state.meetingSpot.label;
  el.mapSheetMiniTitle.textContent = state.meetingSpot.label;

  if (!meetingMarker && map) {
    const wrap = document.createElement("div");
    wrap.className = "meeting-marker";
    wrap.innerHTML = `
      <div class="meeting-flag">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
      </div>
      <span class="meeting-tag">${escapeHtml(state.meetingSpot.label)}</span>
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

function computeEtaLabel(member) {
  const route = routeOf(member);
  if (!route) return "";
  const straightKm = turf.distance(
    turf.point([member.lng, member.lat]),
    turf.point([state.meetingSpot.lng, state.meetingSpot.lat]),
    { units: "kilometers" }
  );
  if (straightKm < 0.1) return "Here";
  return minutesLabel(route.seconds ?? (route.metres / 1000 / MEETPIN_CONFIG.avgTravelSpeedKmh) * 3600);
}

function renderMembersOnMap() {
  const list = Object.values(state.members);
  el.onlineCountLabel.textContent = `${list.length} online`;
  el.chatOnlineCount.textContent = String(list.length);

  const activeIds = new Set();
  for (const m of list) {
    if (!m || !m.sharing || typeof m.lat !== "number" || typeof m.lng !== "number") continue;
    activeIds.add(m.id);

    const eta = computeEtaLabel(m);
    const displayName = m.id === state.myPeerId ? "You" : m.name;
    const badgeText = eta ? `${displayName} • ${eta}` : displayName;

    if (!memberMarkers.has(m.id)) {
      const wrap = document.createElement("div");
      wrap.className = "friend-marker";
      const initials = m.name.slice(0, 2).toUpperCase();
      wrap.innerHTML = `
        <div class="friend-avatar" style="background:${m.color}">${escapeHtml(initials)}</div>
        <span class="friend-label">${escapeHtml(badgeText)}</span>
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
      routePlanner.forget(id);
    }
  }

  renderMemberJumpChips(list);
  updateConnectionLines();
  renderRouteChoices();
}

function renderMemberJumpChips(membersList) {
  if (!el.memberJumpRow) return;
  el.memberJumpRow.innerHTML = "";

  // Meeting Spot quick-jump chip
  if (state.meetingSpot) {
    const spotBtn = document.createElement("button");
    spotBtn.type = "button";
    spotBtn.className = "jump-chip";
    spotBtn.innerHTML = `<span class="jump-dot" style="background:#0ea5e9"></span>📍 ${escapeHtml(state.meetingSpot.label)}`;
    spotBtn.addEventListener("click", () => {
      if (map) {
        map.flyTo({
          center: [state.meetingSpot.lng, state.meetingSpot.lat],
          zoom: 17,
          pitch: state.is3D ? 55 : 0,
          duration: 750,
        });
      }
    });
    el.memberJumpRow.appendChild(spotBtn);
  }

  // Clickable chips for every live member sharing location
  for (const m of membersList) {
    if (!m || !m.sharing || typeof m.lat !== "number" || typeof m.lng !== "number") continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jump-chip";
    const label = m.id === state.myPeerId ? "You" : m.name;
    btn.innerHTML = `<span class="jump-dot" style="background:${m.color}"></span>${escapeHtml(label)}`;
    btn.addEventListener("click", () => {
      if (map) {
        map.flyTo({
          center: [m.lng, m.lat],
          zoom: 17,
          pitch: state.is3D ? 55 : 0,
          duration: 750,
        });
      }
    });
    el.memberJumpRow.appendChild(btn);
  }
}

/** Space covered by the controls, so Fit All keeps everyone in the visible part of the map. */
function visibleMapPadding(edge = 50) {
  const box = map.getContainer().getBoundingClientRect();
  const top = el.mapTop.getBoundingClientRect();
  const bottom = el.mapBottom.getBoundingClientRect();

  // Phones and tablets in portrait: controls span the width, above and below
  if (top.width > box.width * 0.6) {
    const pad = { top: Math.max(0, top.bottom - box.top) + edge, bottom: box.bottom - bottom.top + edge * 0.6, left: edge, right: edge };
    return box.height - pad.top - pad.bottom > 80 ? pad : edge;
  }
  // Landscape and PC: controls sit at the side
  const pad = { top: edge, bottom: edge, left: top.right - box.left + edge, right: edge };
  if (bottom.left > top.right) pad.right = box.right - bottom.left + 20;
  return box.width - pad.left - pad.right > 80 ? pad : edge;
}

function fitAllOnMap() {
  if (!map) return;
  const pts = [];
  if (state.meetingSpot) pts.push([state.meetingSpot.lng, state.meetingSpot.lat]);
  for (const m of Object.values(state.members)) {
    if (m && m.sharing && typeof m.lat === "number" && typeof m.lng === "number") {
      pts.push([m.lng, m.lat]);
    }
  }
  if (pts.length === 0) {
    map.flyTo({ center: MEETPIN_CONFIG.defaultCenter, zoom: 14, pitch: state.is3D ? 52 : 0, duration: 700 });
    return;
  }
  if (pts.length === 1) {
    map.flyTo({ center: pts[0], zoom: 16.5, pitch: state.is3D ? 55 : 0, duration: 750 });
    return;
  }
  const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
  pts.forEach((p) => bounds.extend(p));
  map.fitBounds(bounds, { padding: visibleMapPadding(), maxZoom: 16.5, duration: 800 });
}

function renderMessages() {
  const entries = Object.entries(state.messages).sort(([, a], [, b]) => (a?.sentAt || 0) - (b?.sentAt || 0));
  const renderedKeys = new Set(Array.from(el.messagesList.children).map((n) => n.dataset.msgKey));

  for (const [msgKey, msg] of entries) {
    if (renderedKeys.has(msgKey) || !msg || typeof msg !== "object") continue;
    const text = cleanText(msg.text, LIMITS.message);

    if (msg.type === "pin") {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "msg-pin-card";
      card.dataset.msgKey = msgKey;
      card.textContent = `📍 ${text} (Tap to view on map)`;
      card.addEventListener("click", () => {
        switchTab("mapView");
        const spot = normalizeSpot(msg);
        if (map && spot) {
          map.flyTo({ center: [spot.lng, spot.lat], zoom: 16, duration: 800 });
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
      sys.textContent = text;
      el.messagesList.appendChild(sys);
      continue;
    }

    const isMine = msg.senderId === state.myPeerId;
    const row = document.createElement("div");
    row.className = `msg-row ${isMine ? "mine" : "other"}`;
    row.dataset.msgKey = msgKey;

    const sender = document.createElement("div");
    sender.className = "msg-sender";
    sender.textContent = isMine ? "You" : cleanText(msg.senderName, LIMITS.name) || "Guest";

    const bubble = document.createElement("div");
    if (msg.type === "photo" && isSafePhotoUrl(msg.mediaUrl)) {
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
    } else {
      bubble.className = "msg-bubble";
      bubble.textContent = text;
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
      <div class="call-peer-circle" style="background:${m.color}">${escapeHtml(m.name.slice(0, 2).toUpperCase())}</div>
      <span>${m.id === state.myPeerId ? "You" : escapeHtml(m.name)}</span>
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
  const leftMs = Math.max(0, state.roomMeta.expiresAt - serverNow());
  if (leftMs === 0) return endExpiredRoom();
  const h = Math.floor(leftMs / 3600000);
  const m = Math.floor((leftMs % 3600000) / 60000);
  el.expiryCountdown.textContent = `${h}h ${m}m left`;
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

async function copyRoomCodeOnly() {
  if (!state.roomCode) return;
  try {
    await navigator.clipboard.writeText(state.roomCode);
    showToast(`Code copied: ${state.roomCode}`);
  } catch {
    showToast(`Room code: ${state.roomCode}`);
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
  el.copyCodeMapBtn?.addEventListener("click", copyRoomCodeOnly);
  el.copyCodeChatBtn?.addEventListener("click", copyRoomCodeOnly);
  el.roomCodeDisplay?.addEventListener("click", copyRoomCodeOnly);
  el.leaveRoomMapBtn.addEventListener("click", quitRoom);
  el.leaveRoomChatBtn.addEventListener("click", quitRoom);
  el.mapVoicePill.addEventListener("click", () => switchTab("callView"));

  // Free Place Search (Jollibee, McDonald's, SM, etc.)
  el.placeSearchInput.addEventListener("input", (e) => {
    const val = e.target.value;
    el.clearSearchBtn.classList.toggle("hidden", !val);
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => searchPlacesFree(val), 280);
  });

  el.clearSearchBtn.addEventListener("click", () => {
    el.placeSearchInput.value = "";
    el.clearSearchBtn.classList.add("hidden");
    closeSearchResults();
  });
  el.placeSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSearchResults();
  });
  // Tapping back into the box brings the list back
  el.placeSearchInput.addEventListener("focus", (e) => searchPlacesFree(e.target.value));

  // Set Meeting Pin (Grab-style free pinpoint crosshair)
  el.setPinBtn.addEventListener("click", () => enterPinpointMode(state.meetingSpot?.label || "Meeting Spot"));
  el.confirmPinBtn.addEventListener("click", confirmPinpointSpot);
  el.cancelPinPickBtn.addEventListener("click", exitPinpointMode);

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

  el.myLocBtn.addEventListener("click", () => {
    if (state.myCoords && map) {
      map.flyTo({
        center: [state.myCoords.lng, state.myCoords.lat],
        zoom: 17,
        pitch: state.is3D ? 55 : 0,
        duration: 750,
      });
    } else {
      locateMeLocally(true);
    }
  });
  el.fitAllBtn.addEventListener("click", fitAllOnMap);

  // Live Location Sharing Toggle
  el.shareLocToggle.addEventListener("change", () => {
    if (el.shareLocToggle.checked) startLocationSharing();
    else stopLocationSharing();
  });

  bindLocationHelp();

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
      if (await state.voiceManager.join()) showToast("Joined live voice call");
    } catch (err) {
      showToast(err.message || "Microphone access denied");
    }
  });
  el.muteCallBtn.addEventListener("click", () => state.voiceManager.toggleMute());
  el.chatMuteBtn.addEventListener("click", () => state.voiceManager.toggleMute());
  el.leaveCallBtn.addEventListener("click", () => state.voiceManager.leave());
  el.chatLeaveCallBtn.addEventListener("click", () => state.voiceManager.leave());

  // Bottom-left 360° Street View preview controls
  el.svCloseBtn?.addEventListener("click", panels.hideCard);
  el.svOrbitBtn?.addEventListener("click", () => {
    if (!svCoords || !map) return;
    map.flyTo({
      center: [svCoords.lng, svCoords.lat],
      zoom: 19.5,
      pitch: 70,
      bearing: (map.getBearing() + 45) % 360,
      duration: 850,
    });
  });

  // Live Camera-Only Photo Capture (No gallery file upload)
  el.photoBtn.addEventListener("click", openLiveCamera);
  el.closeCameraBtn.addEventListener("click", closeLiveCamera);
  el.flipCameraBtn.addEventListener("click", flipLiveCamera);
  el.snapPhotoBtn.addEventListener("click", snapAndSendPhoto);
  el.photoLightbox.addEventListener("click", () => el.photoLightbox.classList.add("hidden"));
}

let camStream = null;
let camFacing = "environment";

async function startCameraStream() {
  if (camStream) {
    camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
  camStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: camFacing, width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  el.cameraPreview.srcObject = camStream;
}

async function openLiveCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Live camera requires HTTPS in a modern browser");
    return;
  }
  el.cameraModal.classList.remove("hidden");
  try {
    await startCameraStream();
  } catch {
    closeLiveCamera();
    showToast("Camera permission denied or unavailable");
  }
}

function closeLiveCamera() {
  if (camStream) {
    camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
  el.cameraPreview.srcObject = null;
  el.cameraModal.classList.add("hidden");
}

async function flipLiveCamera() {
  camFacing = camFacing === "environment" ? "user" : "environment";
  try {
    await startCameraStream();
  } catch {
    showToast("Could not switch camera");
  }
}

async function snapAndSendPhoto() {
  const video = el.cameraPreview;
  if (!video.videoWidth || !video.videoHeight) {
    showToast("Camera is still loading...");
    return;
  }
  const maxDim = 960;
  let w = video.videoWidth;
  let h = video.videoHeight;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
  if (!isSafePhotoUrl(dataUrl)) {
    showToast("Photo is too large to send");
    return;
  }

  closeLiveCamera();
  try {
    showToast("Sending live photo...");
    await sendMessage(state.roomCode, {
      type: "photo",
      senderId: state.myPeerId,
      senderName: state.myName,
      mediaUrl: dataUrl,
      text: "Took a live photo",
    });
  } catch {
    showToast("Could not send photo");
  }
}

/** Shown in the meeting panel, and in its folded bar so sharing is never out of sight. */
function setShareLabel(text) {
  el.shareLocLabel.textContent = text;
  el.mapSheetMiniShare.textContent = text;
  const on = text.endsWith("ON");
  el.mapSheetMiniShare.classList.toggle("on", on);
  el.roomApp.classList.toggle("is-sharing", on);
}

function startLocationSharing() {
  if (!("geolocation" in navigator)) {
    el.shareLocToggle.checked = false;
    openLocationHelp("denied");
    return;
  }
  state.stopWatching?.();
  el.shareLocToggle.checked = true;
  setShareLabel("Finding your location…");
  state.lastGpsSent = 0; // send the first position right away
  let firstFix = true;

  state.stopWatching = watchLocation({
    onFix: (lat, lng) => {
      renderMyLocalDot(lat, lng);
      if (firstFix) {
        firstFix = false;
        setShareLabel("Sharing Location: ON");
        closeLocationHelp();
        map?.flyTo({ center: [lng, lat], zoom: 16, pitch: state.is3D ? 55 : 0, duration: 850 });
      }
      const now = Date.now();
      if (now - state.lastGpsSent < MEETPIN_CONFIG.gpsUpdateIntervalMs) return;
      state.lastGpsSent = now;
      updateMember(state.roomCode, state.myPeerId, { sharing: true, lat, lng }).catch((err) =>
        console.warn("Could not send location:", err)
      );
    },
    onDenied: () => {
      stopLocationSharing();
      openLocationHelp("denied");
    },
    onTrouble: () => openLocationHelp("trouble"),
  });
}

async function stopLocationSharing() {
  state.stopWatching?.();
  state.stopWatching = null;
  el.shareLocToggle.checked = false;
  setShareLabel("Sharing Location: OFF");
  await updateMember(state.roomCode, state.myPeerId, { sharing: false, lat: null, lng: null });
}

let retryLocation = startLocationSharing;

/** reason: "denied" (refused, sharing is off) or "trouble" (allowed, but no position yet). */
function openLocationHelp(reason, retry = startLocationSharing) {
  retryLocation = retry;
  const browser = detectBrowser();
  const outside = browser.inApp ? externalBrowserLink(browser.os, window.location.href) : null;

  el.locHelpTitle.textContent = reason === "denied" ? "Location is blocked" : "Still finding you…";
  el.locHelpIntro.textContent = browser.inApp
    ? "You opened MeetPin inside another app, and its built-in browser is not giving us your location."
    : reason === "denied"
    ? `${browser.name === "your browser" ? "Your browser" : browser.name} is not allowing MeetPin to see your location. Here is how to turn it on:`
    : "Your device has not found its position yet. Moving near a window or outdoors helps. If it takes long, check these:";

  el.locHelpSteps.replaceChildren(
    ...locationSteps(browser).map((step) => {
      const li = document.createElement("li");
      li.textContent = step;
      return li;
    })
  );
  el.locHelpOpenLink.classList.toggle("hidden", !outside);
  if (outside) {
    el.locHelpOpenLink.href = outside;
    el.locHelpOpenLink.textContent = `Open in ${browser.os === "ios" ? "Safari" : "browser"}`;
  }
  el.locHelpCopyBtn.classList.toggle("hidden", !browser.inApp);
  el.locHelpReloadBtn.classList.toggle("hidden", browser.inApp);
  el.locationHelp.classList.remove("hidden");
}

function closeLocationHelp() {
  el.locationHelp.classList.add("hidden");
}

function bindLocationHelp() {
  el.locHelpCloseBtn.addEventListener("click", closeLocationHelp);
  el.locHelpRetryBtn.addEventListener("click", () => {
    closeLocationHelp();
    retryLocation();
  });
  el.locHelpReloadBtn.addEventListener("click", () => window.location.reload());
  el.locHelpCopyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Room link copied! Paste it in your browser.");
    } catch {
      showToast(`Open your browser and join room ${state.roomCode}`);
    }
  });
}

subscribeMaintenance((isMaintenance, message) => {
  if (!el.maintenanceOverlay) return;
  el.maintenanceOverlay.classList.toggle("hidden", !isMaintenance);
  if (message && el.maintenanceMsg) {
    el.maintenanceMsg.textContent = message;
  }
}).catch(() => {});

initLobby();
