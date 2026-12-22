/** Joins the parts of MeetPin together: entering and leaving rooms, the map tools, calls and auto leave. */
import { createAutoLeave } from "./auto-leave.js?v=23";
import { bindChat, chatOpened, renderMessages, resetChat, say } from "./chat-view.js?v=23";
import {
  forgetEverything,
  forgetRoom,
  remember,
  rememberOwnerKey,
  rememberRoom,
  rememberedRooms,
  savedOwnerKey,
} from "./device-memory.js?v=23";
import { isLocationAlreadyAllowed } from "./location.js?v=23";
import { bindSharing, endSharing, findMe, startSharing } from "./location-share.js?v=23";
import { createMapPanels } from "./map-panels.js?v=23";
import { flyTo, getMap, initMap, putUnderCrosshair, setMapKind, setTilt, spotUnderCrosshair } from "./map-view.js?v=23";
import { homeTab, isSimple, onModeChange, toggleMode } from "./mode.js?v=23";
import { clearPeople, initials, onSpotPinTap, peopleLabel, renderPeople, renderSpot, showEveryone } from "./people-view.js?v=23";
import { bindSearch, closeSearch, prepareSearch, resetSearch } from "./place-search.js?v=23";
import {
  createRoom,
  deleteRoom,
  endRoomEarly,
  generateRoomCode,
  getRoomMeta,
  joinMember,
  leaveMember,
  removeMeetingSpot,
  removeMember,
  restorePresence,
  serverNow,
  setMeetingSpot,
  subscribeMaintenance,
  subscribeRoom,
  updateMember,
} from "./room-service.js?v=23";
import { $, setText, showToast, state } from "./room-state.js?v=23";
import { chooseRoute, clearRoutes, onRouteReady, renderRoutes, routeOptionAt, showMyRoute } from "./routes-view.js?v=23";
import { LIMITS, cleanText, isValidRoomCode, normalizeMembers, normalizeSpot } from "./sanitize.js?v=23";
import { hideSheet, initSheets, showSheet } from "./sheets.js?v=23";
import { renderHome } from "./simple-home.js?v=23";
import { AUTO_LEAVE_TIMES, createStartPage, showTimeHint } from "./start-page.js?v=23";
import { clearStay, holdRoom, isOpenInAnotherTab, releaseRoom, saveStay, savedStay } from "./stay.js?v=23";
import { toggleTheme } from "./theme.js?v=23";
import { clockLabel, createTimePicker, durationLabel } from "./time-picker.js?v=23";
import { VoiceCallManager } from "./voice-call.js?v=23";

let voice = null;
let call = { inCall: false, muted: false, startedAt: null };
let unsubscribe = null;
let ticker = null;
let rejoinTimer = null;
let place = null; // what the place card is about
let ownerKey = ""; // only the device that created the room has it
let isEnding = false;
let ticks = 0;

/* ---------- Entering and leaving ---------- */

async function startRoom(options) {
  const code = generateRoomCode();
  const key = await createRoom(code, options.minutes / 60, options.name);
  await enterRoom(code, { ...options, key });
}

function roomGone(message) {
  return Object.assign(new Error(message), { roomGone: true });
}

async function checkRoom(code) {
  const meta = await getRoomMeta(code);
  const wasIn = savedStay()?.code === code;
  if (meta && !meta.expiredDeleted && !(meta.expiresAt && serverNow() > meta.expiresAt)) return;
  if (wasIn) clearStay();
  if (meta || wasIn) throw roomGone(`Room ${code} has already closed. Start a new one.`);
  throw roomGone(`Room ${code} was not found. Check the code with your friend.`);
}

async function joinRoom(code, options) {
  await checkRoom(code);
  await enterRoom(code, options);
}

/** The phone closed this page in the background, or it was reloaded: only the user decides to leave. */
async function goBackToRoom() {
  const stay = savedStay();
  if (!stay || (startPage.invite && startPage.invite !== stay.code)) return startPage.checkInvite();
  // Asked twice: a page that was just reloaded can still be letting go
  const isTaken = () => isOpenInAnotherTab(stay.code);
  if ((await isTaken()) && (await new Promise((r) => setTimeout(r, 600)), await isTaken())) return startPage.offer(stay.code);
  await startPage.goBack(stay.code, stay.name);
}

async function enterRoom(code, { name, remember: keep, share, autoLeaveMinutes, key = "", isBack = false }) {
  const before = savedStay();
  const back = isBack && before?.code === code ? before : null;
  if (back) share = back.sharing;
  Object.assign(state, { roomCode: code, myName: name, members: {}, meetingSpot: null, roomMeta: null });
  if (keep) remember(name, state.myPeerId);
  else forgetEverything();
  saveStay({ code, name, sharing: share, leavesAt: back?.leavesAt ?? null });
  holdRoom(code);
  if (before && before.code !== code) leaveMember(before.code, state.myPeerId).catch(() => {}); // one room at a time
  if (key) rememberOwnerKey(code, key);
  ownerKey = savedOwnerKey(code);
  setText("leave", ownerKey ? "Leave or end" : "Leave room");
  resetChat();

  // The address becomes the invite link
  window.history.replaceState({}, "", `${window.location.pathname}?room=${code}`);
  setText("roomCode", code);
  switchTab(homeTab());
  startPage.close();
  $("roomApp").classList.remove("hidden");
  if (!getMap()) openMap();
  else setTimeout(() => getMap().resize(), 60);
  renderSpot();
  renderRoom();

  try {
    await joinMember(code, state.myPeerId, name, { returning: Boolean(back) });
    if (!back) await say({ type: "system", text: `${name} joined the room` });
  } catch (err) {
    if (state.roomCode === code) closeRoom();
    if (!back) clearStay();
    throw err;
  }
  if (state.roomCode !== code) return; // left while still joining

  openVoice();
  if (share) startSharing();
  // Never prompt someone who unticked sharing: a surprised "Don't Allow" blocks it later
  else isLocationAlreadyAllowed().then((allowed) => allowed && state.roomCode === code && findMe());
  if (back?.leavesAt) autoLeave.resume(back.leavesAt);
  else if (autoLeaveMinutes) autoLeave.set(autoLeaveMinutes);
  if (state.roomCode !== code) return; // the auto leave time passed while the page was closed

  const unsub = await subscribeRoom(code, {
    onMeta: (meta) => {
      if (state.roomCode !== code || isEnding) return;
      if (!meta) return endExpiredRoom(); // its creator ended it, or a device deleted it after its time
      state.roomMeta = meta;
      rememberRoom(code, meta.expiresAt);
      updateTimeLeft();
    },
    onMembers: (members) => {
      if (state.roomCode !== code || isEnding) return;
      state.members = normalizeMembers(members);
      renderRoom();
      voice.syncPeers(state.members);
      if (!amPresent()) scheduleRejoin();
    },
    onMeetingSpot: (spot) => {
      if (state.roomCode !== code || isEnding) return;
      state.meetingSpot = normalizeSpot(spot);
      if (!state.meetingSpot) hideSheet("spotSheet"); // a friend may have just removed it
      renderSpot();
      updateOutsideLinks();
      renderRoom();
    },
    onMessages: (messages) => {
      if (state.roomCode !== code || isEnding) return;
      state.messages = messages || {};
      renderMessages();
    },
  });
  // The room can turn out to be over while we were still subscribing
  if (state.roomCode !== code) return unsub();
  unsubscribe = unsub;
  clearInterval(ticker);
  ticker = setInterval(tick, 1000);
}

function tick() {
  updateTimeLeft();
  updateCallTimer();
  autoLeave.tick();
  if (!state.roomCode) return;
  const away = Object.values(state.members).filter((m) => m.away);
  if (away.length && ++ticks % 15 === 0) renderPeople(); // "5 min ago" goes on counting
  for (const m of away) {
    if (!m.leaveAt || serverNow() < m.leaveAt + 5000) continue;
    delete state.members[m.id];
    removeMember(state.roomCode, m.id).catch((err) => console.warn("Could not finish an auto leave:", err));
  }
}

function amPresent() {
  const me = state.members[state.myPeerId];
  return Boolean(me) && !me.away;
}

/** Firebase can mark us as away while we are still here (e.g. just after a phone found its signal again). */
function scheduleRejoin() {
  if (rejoinTimer) return;
  rejoinTimer = setTimeout(() => {
    rejoinTimer = null;
    if (state.roomCode && !amPresent()) restorePresence();
  }, 1500);
}

function logFailures(results) {
  for (const r of results) if (r.reason) console.warn("Error while leaving the room:", r.reason);
}

async function leaveRoom(message = "") {
  if (!state.roomCode) return;
  const code = state.roomCode;
  clearStay();
  // Sent together, in order, so a slow connection cannot leave us half-joined
  const goodbye = say({ type: "system", text: `${state.myName} left the room` });
  const callEnded = closeRoom(message);
  if (!message) showToast("You left the room");
  logFailures(await Promise.allSettled([callEnded, goodbye, leaveMember(code, state.myPeerId)]));
}

/** Time is up or the creator ended the room: everyone still inside goes back to the start page and the room data is deleted. */
async function endExpiredRoom() {
  if (!state.roomCode) return;
  const code = state.roomCode;
  const meta = state.roomMeta;
  const early = meta?.expiresAt && serverNow() < meta.expiresAt;
  const how = early ? `${cleanText(meta.createdBy, LIMITS.name) || "The creator"} ended room ${code} for everyone.` : `Room ${code} has closed.`;
  const callEnded = closeRoom(`${how} Its chat, photos and locations were deleted.`);
  forgetRoom(code);
  clearStay();
  // Delete last, so our own goodbye writes cannot bring the room back
  logFailures(await Promise.allSettled([callEnded, leaveMember(code, state.myPeerId), deleteRoom(code)]));
}

/** For the creator only: sends everyone out and deletes the room now. */
async function endRoomForEveryone() {
  const code = state.roomCode;
  if (!code || !ownerKey || isEnding) return;
  hideSheet();
  isEnding = true; // the room looks empty on this device before the database has agreed
  showToast("Ending the room…");
  try {
    await endRoomEarly(code, ownerKey);
  } catch (err) {
    console.warn("Could not end the room:", err);
    showToast("The room could not be ended. Check your internet and try again.");
    return;
  } finally {
    isEnding = false;
  }
  if (state.roomCode !== code) return;
  const callEnded = closeRoom(`You ended room ${code} for everyone. Its chat, photos and locations were deleted.`);
  showToast("Room ended");
  forgetRoom(code);
  clearStay();
  logFailures(await Promise.allSettled([callEnded, leaveMember(code, state.myPeerId)]));
}

/** Stops everything tied to the room and shows the start page. Resolves once the call is closed. */
function closeRoom(message = "") {
  state.roomCode = null;
  ownerKey = "";
  releaseRoom();
  endSharing();
  clearInterval(ticker);
  clearTimeout(rejoinTimer);
  rejoinTimer = null;
  unsubscribe?.();
  unsubscribe = null;
  const callEnded = voice?.dispose();
  voice = null;
  autoLeave.off();

  stopPicking();
  panels.reset();
  resetSearch();
  resetChat();
  clearPeople();
  clearRoutes();
  state.members = {};
  state.meetingSpot = null;
  switchTab(homeTab());
  window.history.replaceState({}, "", window.location.pathname);
  $("roomApp").classList.add("hidden");
  startPage.open(message);
  return callEnded;
}

/** Deletes this device's expired rooms that nobody had open when their time ran out. */
async function sweepExpiredRooms() {
  for (const [code, expiresAt] of Object.entries(rememberedRooms())) {
    if (expiresAt > Date.now()) continue;
    try {
      if (isValidRoomCode(code)) await getRoomMeta(code); // deletes the room if it really expired
      forgetRoom(code);
    } catch (err) {
      console.warn("Could not clean up an expired room:", err);
    }
  }
}

function updateTimeLeft() {
  if (!state.roomMeta?.expiresAt || !state.roomCode) return;
  const left = state.roomMeta.expiresAt - serverNow();
  if (left <= 0) return endExpiredRoom();
  setText("timeLeft", leftLabel(left));
}

function leftLabel(ms) {
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins} min left`;
  return `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""} left`;
}

/* ---------- Showing the room ---------- */

function renderRoom() {
  if (!state.roomCode) return;
  renderPeople();
  renderRoutes();
  renderCall();
  renderHome();
}

function switchTab(tabId) {
  $("roomApp").dataset.view = tabId;
  $("roomApp").classList.remove("is-searching");
  document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === tabId));
  document.querySelectorAll(".nav-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabId);
    b.setAttribute("aria-current", b.dataset.tab === tabId ? "page" : "false");
  });
  if (tabId === "mapView") setTimeout(() => getMap()?.resize(), 50);
  else hideSheet();
  if (tabId === "chatView") chatOpened();
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText(state.roomCode);
    showToast(`Room code copied: ${state.roomCode}`);
  } catch {
    showToast(`Room code: ${state.roomCode}`);
  }
}

/** simple: the link opens in Simple mode, for friends who want bigger buttons. */
async function invite({ simple = false } = {}) {
  const url = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}${simple ? "&simple=1" : ""}`;
  if (navigator.share) {
    try {
      return await navigator.share({ title: `Join MeetPin room ${state.roomCode}`, url });
    } catch (err) {
      if (err.name === "AbortError") return; // closed without choosing
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(simple ? "Simple mode link copied. Send it to your friend." : "Invite link copied. Send it to your friends.");
  } catch {
    showToast(`Room code: ${state.roomCode}`);
  }
}

/* ---------- Map ---------- */

function openMap() {
  initMap({
    onTap: (e) => {
      if (closeSearch() || state.isPickingPin || isSimple()) return; // in Simple mode a stray tap changes nothing
      const option = routeOptionAt(e.point);
      if (option >= 0) return chooseRoute(option);
      showPlace(e.lngLat.lat, e.lngLat.lng, "This spot");
    },
    onDrag: closeSearch, // dragging the map means the user is done with the list
    onMoved: updateOutsideLinks,
    onStyleReady: renderRoutes,
  });
}

function satelliteTile(lat, lng, zoom) {
  const n = 2 ** zoom;
  const rad = (lat * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return `https://mt1.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${zoom}&scale=2`;
}

function googleLinks(lat, lng) {
  const at = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return {
    street: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${at}`,
    directions: `https://www.google.com/maps/dir/?api=1&destination=${at}`,
  };
}

function showPlace(lat, lng, title) {
  if (isSimple()) return;
  place = { lat, lng };
  const links = googleLinks(lat, lng);
  $("placeThumb").src = satelliteTile(lat, lng, 19);
  $("placeTitle").textContent = title;
  $("placeStreetLink").href = links.street;
  $("placeDirLink").href = links.directions;
  panels.showCard();
}

/** Street View and Google Maps open the tapped place, else the meeting spot, else the middle of the map. */
function updateOutsideLinks() {
  const spot = state.meetingSpot;
  if (spot) $("homeWayLink").href = googleLinks(spot.lat, spot.lng).directions;
  const card = $("placeCard").classList.contains("hidden") ? null : place;
  const at = card || spot || getMap()?.getCenter();
  if (!at) return;
  const links = googleLinks(at.lat, at.lng);
  $("streetViewLink").href = links.street;
  $("googleMapsLink").href = links.directions;
}

let pickedPlace = null; // the search result being placed, to come back to on Cancel

function startPicking(name = "", at = null) {
  panels.closeMore();
  panels.setFullMap(false);
  panels.hideCard();
  hideSheet();
  switchTab("mapView");
  state.isPickingPin = true;
  $("roomApp").classList.add("is-picking");
  pickedPlace = at && { ...at, title: name };
  $("pinNameInput").value = name;
  $("centerCrosshair").classList.remove("hidden");
  $("pinBanner").classList.remove("hidden");
  $("peek").classList.add("hidden");
  if (at) putUnderCrosshair(at.lng, at.lat);
}

function stopPicking() {
  state.isPickingPin = false;
  $("roomApp").classList.remove("is-picking");
  $("centerCrosshair").classList.add("hidden");
  $("pinBanner").classList.add("hidden");
  $("peek").classList.remove("hidden");
}

async function confirmPin() {
  const { lat, lng } = spotUnderCrosshair();
  const label = cleanText($("pinNameInput").value, LIMITS.label) || "Meeting spot";
  stopPicking();
  try {
    await setMeetingSpot(state.roomCode, { label, lat, lng, setBy: state.myName });
    showToast(`Meeting spot set: ${label}`);
    await say({ type: "pin", text: `Meeting spot: ${label}`, lat, lng });
  } catch (err) {
    console.warn("Could not set the meeting spot:", err);
    showToast("Could not save it. Check your connection and try again.");
  }
}

/** Move or remove the pin, or place the first one. */
function editPin() {
  if (state.isPickingPin || panels.isFull()) return;
  if (!state.meetingSpot) return startPicking();
  panels.closeMore();
  panels.hideCard();
  switchTab("mapView");
  showSheet("spotSheet");
}

async function removePin() {
  const label = state.meetingSpot?.label;
  hideSheet("spotSheet");
  if (!label) return;
  try {
    await removeMeetingSpot(state.roomCode);
    showToast("Meeting spot removed");
    await say({ type: "system", text: `${state.myName} removed the meeting spot: ${label}` });
  } catch (err) {
    console.warn("Could not remove the meeting spot:", err);
    showToast("Could not remove it. Check your connection and try again.");
  }
}

/* ---------- Call ---------- */

function openVoice() {
  voice = new VoiceCallManager({
    roomCode: state.roomCode,
    myPeerId: state.myPeerId,
    audioContainer: $("remoteAudioContainer"),
    onStateChange: (now) => {
      call = now;
      renderCallButtons();
    },
  });
}

function renderCallButtons() {
  const { inCall, muted } = call;
  $("joinCallBtn").classList.toggle("hidden", inCall);
  $("chatCallBtn").classList.toggle("hidden", inCall);
  $("muteCallBtn").classList.toggle("hidden", !inCall);
  $("leaveCallBtn").classList.toggle("hidden", !inCall);
  $("chatVoiceBanner").classList.toggle("hidden", !inCall);
  if (isSimple()) $("muteCallBtn").textContent = `Turn ${muted ? "on" : "off"} my microphone`;
  else $("muteCallBtn").textContent = muted ? "Unmute mic" : "Mute mic";
  $("chatMuteBtn").textContent = muted ? "Unmute" : "Mute";
  $("callStatusTitle").textContent = !inCall ? "Talk while you travel" : muted ? "Your mic is off" : "You are in the call";
  updateCallTimer();
}

async function joinCall() {
  try {
    if (await voice?.join()) showToast("You joined the call");
  } catch (err) {
    showToast(err.message || "Allow the microphone in your browser to join.");
  }
}

function renderCall() {
  const inCall = Object.values(state.members).filter((m) => m.inCall);
  setText("callCount", inCall.length ? `${inCall.length} in call` : "");
  setText("callStatus", inCall.length ? `${peopleLabel(inCall.length)} in the call` : "Nobody is in the call yet");
  const names = inCall.map((m) => (m.id === state.myPeerId ? "You" : m.name));
  $("chatCallPeers").textContent = names.join(", ");
  $("callAvatarGrid").replaceChildren(
    ...inCall.map((m, i) => {
      const chip = document.createElement("div");
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.style.background = m.color;
      avatar.textContent = initials(m.name);
      const name = document.createElement("span");
      name.textContent = names[i];
      chip.append(avatar, name);
      return chip;
    })
  );
}

function clock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function updateCallTimer() {
  if (call.startedAt) $("chatCallTimer").textContent = clock(Math.floor((Date.now() - call.startedAt) / 1000));
}

/* ---------- Auto leave ---------- */

const autoLeave = createAutoLeave({
  onChange: (left) => {
    setText("autoLeave", left === null ? "" : leftLabel(left));
    $("autoLeaveOffBtn").classList.toggle("hidden", left === null);
  },
  onWarn: (left) => {
    if (left === null) return hideSheet("leaveSoonSheet");
    if ($("leaveSoonSheet").classList.contains("hidden")) {
      panels.setFullMap(false);
      navigator.vibrate?.([200, 100, 200]);
    }
    $("leaveSoonTime").textContent = clock(Math.ceil(left / 1000));
    showSheet("leaveSoonSheet");
  },
  onSet: (at) => {
    if (!state.roomCode) return;
    saveStay({ leavesAt: at });
    // Friends' devices take me out at that time if mine is closed by then
    updateMember(state.roomCode, state.myPeerId, { leaveAt: at && at - Date.now() + serverNow() }).catch(() => {});
  },
  onLeave: (at) => leaveRoom(`Auto leave took you out of the room at ${clockLabel(at)}.`),
});

const autoLeavePicker = createTimePicker($("autoLeavePicker"), {
  ...AUTO_LEAVE_TIMES,
  value: 30,
  onChange: (minutes, problem) => {
    const at = Date.now() + (minutes || 0) * 60_000;
    const closes = state.roomMeta?.expiresAt;
    const text = closes && at > closes ? `The room closes before that, at ${clockLabel(closes)}` : `You will leave at ${clockLabel(at)}`;
    showTimeHint($("autoLeaveHint"), problem, text);
    $("autoLeaveSaveBtn").disabled = Boolean(problem);
  },
});

function openAutoLeave() {
  autoLeavePicker.set(autoLeavePicker.minutes || 30); // the clock moved on since it was last shown
  showSheet("autoLeaveSheet");
}

function bindAutoLeave() {
  $("autoLeaveSaveBtn").addEventListener("click", () => {
    const { minutes } = autoLeavePicker;
    hideSheet("autoLeaveSheet");
    autoLeave.set(minutes);
    showToast(`You will leave in ${durationLabel(minutes)}`);
  });
  $("autoLeaveOffBtn").addEventListener("click", () => {
    hideSheet("autoLeaveSheet");
    autoLeave.off();
    showToast("Auto leave is off");
  });
  $("stayBtn").addEventListener("click", () => {
    autoLeave.extend(15);
    showToast("You stay 15 more minutes");
  });
  $("leaveSoonOffBtn").addEventListener("click", () => {
    autoLeave.off();
    showToast("Auto leave is off");
  });
  $("leaveNowBtn").addEventListener("click", () => leaveRoom());
}

/* ---------- Buttons ---------- */

/** Shows the map first, then does something on it. */
function onMap(action) {
  return () => {
    panels.closeMore();
    switchTab("mapView");
    action();
  };
}

const actions = {
  chat: () => {
    panels.closeMore();
    switchTab("chatView");
  },
  call: () => {
    panels.closeMore();
    switchTab("callView");
  },
  routes: onMap(() => {
    showSheet("routesSheet");
    showMyRoute();
  }),
  search: onMap(() => {
    $("roomApp").classList.add("is-searching");
    $("placeSearchInput").focus();
  }),
  pin: editPin,
  me: onMap(findMe),
  people: onMap(() => showSheet("peopleSheet")),
  everyone: onMap(() => showEveryone() || showToast("Nobody is sharing a location yet")),
  satellite: onMap(() => setMapKind(state.mapKind === "satellite" ? "streets" : "satellite")),
  tilt: onMap(() => setTilt(!state.is3D)),
  fullscreen: onMap(() => panels.setFullMap(true)),
  autoLeave: openAutoLeave,
  theme: toggleTheme,
  mode: toggleMode,
  simpleInvite: () => invite({ simple: true }),
};

/** The creator chooses between leaving and ending. In Simple mode one stray tap must not end the meetup. */
function askToLeave() {
  if (!isSimple() && !ownerKey) return leaveRoom();
  setText(
    "leaveAsk",
    ownerKey ? "Your friends can stay if you leave. You made this room, so you can also end it for everyone." : "Your friends will not see where you are anymore."
  );
  $("endRoomBtn").classList.toggle("hidden", !ownerKey);
  showSheet("leaveAskSheet");
}

function bindSimpleMode() {
  $("homeMapBtn").addEventListener("click", () => {
    switchTab("mapView");
    showEveryone();
  });
  $("backHomeBtn").addEventListener("click", () => {
    closeSearch();
    switchTab("homeView");
  });
  $("whereBtn").addEventListener("click", findMe);
  $("homeInviteBtn").addEventListener("click", () => invite());
  $("homeLeaveBtn").addEventListener("click", askToLeave);
  $("leaveYesBtn").addEventListener("click", () => leaveRoom());
  onModeChange(() => {
    stopPicking();
    panels.reset();
    switchTab(homeTab());
    renderCallButtons();
    renderRoom();
  });
}

function bindRoom() {
  document.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", actions[b.dataset.act]));
  document.querySelectorAll(".nav-tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  document.querySelectorAll("[data-map]").forEach((b) => b.addEventListener("click", () => setMapKind(b.dataset.map)));
  $("tiltSwitch").addEventListener("change", (e) => setTilt(e.target.checked));

  $("copyCodeBtn").addEventListener("click", copyCode);
  $("inviteBtn").addEventListener("click", () => invite());
  $("peopleInviteBtn").addEventListener("click", () => invite());
  $("leaveRoomBtn").addEventListener("click", askToLeave);
  $("endRoomBtn").addEventListener("click", () => showSheet("endAskSheet"));
  $("endYesBtn").addEventListener("click", endRoomForEveryone);
  $("peopleBtn").addEventListener("click", actions.people);
  $("layersBtn").addEventListener("click", () => showSheet("layersSheet"));
  $("locateBtn").addEventListener("click", findMe);

  $("peekPinBtn").addEventListener("click", () => startPicking());
  $("movePinBtn").addEventListener("click", () => startPicking(state.meetingSpot?.label, state.meetingSpot));
  $("removePinBtn").addEventListener("click", removePin);
  onSpotPinTap(editPin);
  $("confirmPinBtn").addEventListener("click", confirmPin);
  $("pinNameInput").addEventListener("keydown", (e) => e.key === "Enter" && e.target.blur());
  $("cancelPinBtn").addEventListener("click", () => {
    stopPicking();
    // A searched place can still be looked at without making it the meeting spot
    if (pickedPlace && pickedPlace.title !== state.meetingSpot?.label) showPlace(pickedPlace.lat, pickedPlace.lng, pickedPlace.title);
  });
  $("placeOrbitBtn").addEventListener("click", () =>
    flyTo(place.lng, place.lat, { zoom: 19, pitch: 70, bearing: (getMap().getBearing() + 45) % 360 })
  );

  for (const id of ["joinCallBtn", "chatCallBtn"]) $(id).addEventListener("click", joinCall);
  for (const id of ["muteCallBtn", "chatMuteBtn"]) $(id).addEventListener("click", () => voice?.toggleMute());
  for (const id of ["leaveCallBtn", "chatLeaveCallBtn"]) $(id).addEventListener("click", () => voice?.leave());
}

const panels = createMapPanels({ onCardChange: updateOutsideLinks });
const startPage = createStartPage({ onStart: startRoom, onJoin: joinRoom, onCheck: checkRoom });

initSheets();
bindRoom();
bindSimpleMode();
bindAutoLeave();
bindSearch((found) => startPicking(found.title, found));
bindChat((spot) => {
  switchTab("mapView");
  flyTo(spot.lng, spot.lat, { zoom: 16 });
});
bindSharing({
  status: () => {
    if (state.roomCode) saveStay({ sharing: state.isSharing });
    renderRoom();
  },
  firstFix: (lat, lng) => {
    prepareSearch();
    if (state.isPickingPin) return; // do not move the map from under the pin
    if (state.meetingSpot) showEveryone();
    else flyTo(lng, lat, { zoom: 16 });
  },
});
onRouteReady(renderRoom);
goBackToRoom().finally(sweepExpiredRooms);

subscribeMaintenance((isOn, message) => {
  $("maintenanceOverlay").classList.toggle("hidden", !isOn);
  if (message) $("maintenanceMsg").textContent = message;
}).catch(() => {});
