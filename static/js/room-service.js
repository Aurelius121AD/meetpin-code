import { MEETPIN_CONFIG } from "./config.js?v=23";
import { isValidRoomCode } from "./sanitize.js?v=23";

let dbPromise = null;
let fbDb = null;
let fbMod = null;

// Server clock offset, so a wrong phone clock cannot expire a room early
let serverOffsetMs = 0;
let clockSynced = false;
let online = false;
const connectListeners = new Set();

// This device's own member record. Kept here so it can be restored in full
// after Firebase removes it on a dropped connection.
let presence = null;

function ensureDb() {
  dbPromise ??= connectDb().catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

async function connectDb() {
  const [appMod, dbMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js"),
  ]);
  const app = appMod.initializeApp(MEETPIN_CONFIG.firebaseConfig, "meetpin");
  fbDb = dbMod.getDatabase(app);
  fbMod = dbMod;
  dbMod.onValue(dbMod.ref(fbDb, ".info/serverTimeOffset"), (s) => {
    serverOffsetMs = Number(s.val()) || 0;
  });
  dbMod.onValue(dbMod.ref(fbDb, ".info/connected"), (s) => {
    online = s.val() === true;
    if (!online) return;
    clockSynced = true;
    connectListeners.forEach((fn) => fn());
    restorePresence();
  });
  // Browsers can keep the connection of a closed page open for a while: hang up, so friends see "last seen" at once
  window.addEventListener("pagehide", () => dbMod.goOffline(fbDb));
  window.addEventListener("pageshow", (e) => e.persisted && dbMod.goOnline(fbDb));
  return { db: fbDb, mod: fbMod };
}

export function serverNow() {
  return Date.now() + serverOffsetMs;
}

async function waitForServerClock(timeoutMs = 8000) {
  await ensureDb();
  if (clockSynced) return true;
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      connectListeners.delete(finish);
      resolve(clockSynced);
    };
    const timer = setTimeout(finish, timeoutMs);
    connectListeners.add(finish);
  });
}

function roomPath(roomCode, child = "") {
  if (!isValidRoomCode(roomCode)) throw new Error("Invalid room code.");
  return `${MEETPIN_CONFIG.rootPath}/${roomCode}${child ? `/${child}` : ""}`;
}

/** The creator's secret key lives here. Nobody can read this part of the database, not even the creator. */
function ownerPath(roomCode, key = "") {
  if (!isValidRoomCode(roomCode)) throw new Error("Invalid room code.");
  return `${MEETPIN_CONFIG.ownersPath}/${roomCode}${key ? `/${key}` : ""}`;
}

function randomInts(count) {
  return crypto.getRandomValues(new Uint32Array(count));
}

export function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  // The code is the only key to a room, so it must not be guessable (32 chars: no modulo bias)
  return Array.from(randomInts(6), (n) => chars[n % chars.length]).join("");
}

export function generatePeerId() {
  return "u_" + Array.from(randomInts(3), (n) => n.toString(36).padStart(7, "0")).join("");
}

function generateOwnerKey() {
  return Array.from(randomInts(4), (n) => n.toString(16).padStart(8, "0")).join("");
}

const AVATAR_COLORS = ["#0ea5e9", "#2563eb", "#0891b2", "#10b981", "#8b5cf6", "#f59e0b", "#ec4899"];
export function pickAvatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 10000;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/** Returns the secret key that lets this device end the room for everyone. */
export async function createRoom(roomCode, durationHours, hostName) {
  const { db, mod } = await ensureDb();
  await waitForServerClock();
  const now = serverNow();
  const expiresAt = now + durationHours * 3600 * 1000;
  const key = generateOwnerKey();
  await mod.update(mod.ref(db), {
    [roomPath(roomCode, "meta")]: { code: roomCode, createdAt: now, expiresAt, createdBy: hostName },
    [ownerPath(roomCode, key)]: true,
  });
  return key;
}

export async function getRoomMeta(roomCode) {
  const { db, mod } = await ensureDb();
  const snap = await mod.get(mod.ref(db, roomPath(roomCode, "meta")));
  if (!snap.exists()) return null;
  const meta = snap.val();
  // Auto-delete expired rooms from Firebase so temporary chats don't stay stored
  if (meta.expiresAt && (await waitForServerClock()) && serverNow() > meta.expiresAt) {
    await deleteRoom(roomCode);
    return { ...meta, expiredDeleted: true };
  }
  return meta;
}

/** Only works once the room is over. */
export async function deleteRoom(roomCode) {
  const { db, mod } = await ensureDb();
  await mod.update(mod.ref(db), { [roomPath(roomCode)]: null, [ownerPath(roomCode)]: null });
}

/** Deletes a room before its time. The database only accepts this together with the creator's key. */
export async function endRoomEarly(roomCode, key) {
  const { db, mod } = await ensureDb();
  if (!online) throw new Error("No connection"); // else it would wait, and end the room at some later moment
  await mod.update(mod.ref(db), { [roomPath(roomCode)]: null, [ownerPath(roomCode, key)]: null });
}

function memberRefFor(mod, db, roomCode, peerId) {
  return mod.ref(db, roomPath(roomCode, `members/${peerId}`));
}

function isPresent(roomCode, peerId) {
  return presence?.roomCode === roomCode && presence.peerId === peerId;
}

async function writePresence() {
  const { roomCode, peerId, record } = presence;
  const memberRef = memberRefFor(fbMod, fbDb, roomCode, peerId);
  await fbMod.set(memberRef, { ...record, updatedAt: serverNow() });
  // A lost connection is not leaving: friends see "last seen" until I am back or leave myself.
  // Registered second, because the rules only allow marking someone who is already in the room.
  if (isPresent(roomCode, peerId)) await fbMod.onDisconnect(memberRef).update({ awayAt: fbMod.serverTimestamp() });
}

/** Puts back this device's full member record after Firebase marked it as away or it was removed. */
export function restorePresence() {
  if (presence) writePresence().catch((err) => console.warn("Could not restore presence:", err));
}

/** returning: keep showing friends my last place until the GPS has a new one. */
export async function joinMember(roomCode, peerId, name, { returning = false } = {}) {
  const { db, mod } = await ensureDb();
  const old = returning ? (await mod.get(memberRefFor(mod, db, roomCode, peerId))).val() : null;
  const kept = old?.sharing ? { sharing: true, lat: old.lat ?? null, lng: old.lng ?? null } : {};
  const color = pickAvatarColor(peerId + name);
  presence = {
    roomCode,
    peerId,
    record: { id: peerId, name, color, sharing: false, inCall: false, callId: null, lat: null, lng: null, ...kept },
  };
  await writePresence();
  return color;
}

export async function updateMember(roomCode, peerId, patch) {
  const { db, mod } = await ensureDb();
  if (!isPresent(roomCode, peerId)) return; // already left: a late GPS fix must not re-add us
  Object.assign(presence.record, patch);
  // Always send the whole record: a partial one would come back without a name or id
  await mod.set(memberRefFor(mod, db, roomCode, peerId), { ...presence.record, updatedAt: serverNow() });
}

export async function leaveMember(roomCode, peerId) {
  const { db, mod } = await ensureDb();
  if (isPresent(roomCode, peerId)) presence = null;
  const memberRef = memberRefFor(mod, db, roomCode, peerId);
  await Promise.all([mod.onDisconnect(memberRef).cancel(), mod.remove(memberRef)]);
}

/** Takes out someone whose own auto leave time passed while their page was closed. */
export async function removeMember(roomCode, peerId) {
  const { db, mod } = await ensureDb();
  await mod.remove(memberRefFor(mod, db, roomCode, peerId));
}

export async function setMeetingSpot(roomCode, spot) {
  const { db, mod } = await ensureDb();
  const spotRef = mod.ref(db, roomPath(roomCode, "meetingSpot"));
  await mod.set(spotRef, { ...spot, updatedAt: serverNow() });
}

export async function removeMeetingSpot(roomCode) {
  const { db, mod } = await ensureDb();
  await mod.remove(mod.ref(db, roomPath(roomCode, "meetingSpot")));
}

export async function sendMessage(roomCode, message) {
  const { db, mod } = await ensureDb();
  const msgsRef = mod.ref(db, roomPath(roomCode, "messages"));
  await mod.push(msgsRef, { ...message, sentAt: serverNow() });
}

export async function subscribeRoom(roomCode, callbacks) {
  const { db, mod } = await ensureDb();
  const base = roomPath(roomCode);
  const unsubs = [];

  if (callbacks.onMeta) {
    unsubs.push(mod.onValue(mod.ref(db, `${base}/meta`), (s) => callbacks.onMeta(s.val())));
  }
  if (callbacks.onMembers) {
    unsubs.push(mod.onValue(mod.ref(db, `${base}/members`), (s) => callbacks.onMembers(s.val() || {})));
  }
  if (callbacks.onMeetingSpot) {
    unsubs.push(mod.onValue(mod.ref(db, `${base}/meetingSpot`), (s) => callbacks.onMeetingSpot(s.val())));
  }
  if (callbacks.onMessages) {
    unsubs.push(mod.onValue(mod.ref(db, `${base}/messages`), (s) => callbacks.onMessages(s.val() || {})));
  }
  return () => unsubs.forEach((u) => u());
}

export async function sendSignal(roomCode, toPeerId, signal) {
  const { db, mod } = await ensureDb();
  const inboxRef = mod.ref(db, roomPath(roomCode, `signals/${toPeerId}`));
  await mod.push(inboxRef, { ...signal, ts: serverNow() });
}

/** Drops signals left over from an earlier call so they are not replayed into a new one. */
export async function clearSignals(roomCode, myPeerId) {
  const { db, mod } = await ensureDb();
  await mod.remove(mod.ref(db, roomPath(roomCode, `signals/${myPeerId}`)));
}

export async function subscribeSignals(roomCode, myPeerId, onSignal) {
  const { db, mod } = await ensureDb();
  const inboxRef = mod.ref(db, roomPath(roomCode, `signals/${myPeerId}`));
  mod.onDisconnect(inboxRef).remove();
  const unsub = mod.onChildAdded(inboxRef, (snap) => {
    const val = snap.val();
    if (val) onSignal(val);
    mod.remove(snap.ref);
  });
  return () => unsub();
}

export async function subscribeMaintenance(onUpdate) {
  const { db, mod } = await ensureDb();
  const mRef = mod.ref(db, "meetpin_config/maintenance");
  const unsub = mod.onValue(mRef, (snap) => {
    const val = snap.val();
    if (typeof val === "object" && val !== null) {
      onUpdate(Boolean(val.active), val.message || "");
    } else {
      onUpdate(Boolean(val), "");
    }
  });
  return () => unsub();
}
