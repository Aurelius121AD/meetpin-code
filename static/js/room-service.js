import { MEETPIN_CONFIG } from "./config.js?v=22";
import { isValidRoomCode } from "./sanitize.js?v=22";

let dbPromise = null;
let fbDb = null;
let fbMod = null;

// Server clock offset, so a wrong phone clock cannot expire a room early
let serverOffsetMs = 0;
let clockSynced = false;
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
    if (s.val() !== true) return;
    clockSynced = true;
    connectListeners.forEach((fn) => fn());
    restorePresence();
  });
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

const AVATAR_COLORS = ["#0ea5e9", "#2563eb", "#0891b2", "#10b981", "#8b5cf6", "#f59e0b", "#ec4899"];
export function pickAvatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 10000;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export async function createRoom(roomCode, durationHours, hostName) {
  const { db, mod } = await ensureDb();
  await waitForServerClock();
  const now = serverNow();
  const expiresAt = now + durationHours * 3600 * 1000;
  const roomRef = mod.ref(db, roomPath(roomCode, "meta"));
  await mod.set(roomRef, {
    code: roomCode,
    createdAt: now,
    expiresAt,
    createdBy: hostName,
  });
  return { code: roomCode, createdAt: now, expiresAt };
}

export async function getRoomMeta(roomCode) {
  const { db, mod } = await ensureDb();
  const snap = await mod.get(mod.ref(db, roomPath(roomCode, "meta")));
  if (!snap.exists()) return null;
  const meta = snap.val();
  // Auto-delete expired rooms from Firebase so temporary chats don't stay stored
  if (meta.expiresAt && (await waitForServerClock()) && serverNow() > meta.expiresAt) {
    await mod.remove(mod.ref(db, roomPath(roomCode)));
    return { ...meta, expiredDeleted: true };
  }
  return meta;
}

export async function deleteRoom(roomCode) {
  const { db, mod } = await ensureDb();
  await mod.remove(mod.ref(db, roomPath(roomCode)));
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
  // Register the cleanup first so a drop between the two calls leaves no ghost
  await Promise.all([
    fbMod.onDisconnect(memberRef).remove(),
    fbMod.set(memberRef, { ...record, updatedAt: serverNow() }),
  ]);
}

/** Re-adds this device's full member record after Firebase removed it. */
export function restorePresence() {
  if (presence) writePresence().catch((err) => console.warn("Could not restore presence:", err));
}

export async function joinMember(roomCode, peerId, name) {
  await ensureDb();
  const color = pickAvatarColor(peerId + name);
  presence = {
    roomCode,
    peerId,
    record: { id: peerId, name, color, sharing: false, inCall: false, callId: null, lat: null, lng: null },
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
