import { MEETPIN_CONFIG } from "./config.js?v=1";

let fbDb = null;
let fbMod = null;

async function ensureDb() {
  if (fbDb) return { db: fbDb, mod: fbMod };
  const [appMod, dbMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js"),
  ]);
  const app = appMod.initializeApp(MEETPIN_CONFIG.firebaseConfig, "meetpin");
  fbDb = dbMod.getDatabase(app);
  fbMod = dbMod;
  return { db: fbDb, mod: fbMod };
}

export function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function generatePeerId() {
  return "u_" + Math.random().toString(36).slice(2, 10);
}

const AVATAR_COLORS = ["#0ea5e9", "#2563eb", "#0891b2", "#10b981", "#8b5cf6", "#f59e0b", "#ec4899"];
export function pickAvatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 10000;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export async function createRoom(roomCode, durationHours, hostName) {
  const { db, mod } = await ensureDb();
  const now = Date.now();
  const expiresAt = now + durationHours * 3600 * 1000;
  const roomRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/meta`);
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
  const snap = await mod.get(mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/meta`));
  if (!snap.exists()) return null;
  const meta = snap.val();
  // Auto-delete expired rooms from Firebase so temporary chats don't stay stored
  if (meta.expiresAt && Date.now() > meta.expiresAt) {
    await mod.remove(mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}`));
    return { ...meta, expiredDeleted: true };
  }
  return meta;
}

export async function deleteRoom(roomCode) {
  const { db, mod } = await ensureDb();
  await mod.remove(mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}`));
}

export async function joinMember(roomCode, peerId, name) {
  const { db, mod } = await ensureDb();
  const memberRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/members/${peerId}`);
  const color = pickAvatarColor(peerId + name);
  await mod.set(memberRef, {
    id: peerId,
    name,
    color,
    sharing: false,
    inCall: false,
    lat: null,
    lng: null,
    updatedAt: Date.now(),
  });
  mod.onDisconnect(memberRef).remove();
  return color;
}

export async function updateMember(roomCode, peerId, patch) {
  const { db, mod } = await ensureDb();
  const memberRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/members/${peerId}`);
  await mod.update(memberRef, { ...patch, updatedAt: Date.now() });
}

export async function leaveMember(roomCode, peerId) {
  const { db, mod } = await ensureDb();
  const memberRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/members/${peerId}`);
  await mod.remove(memberRef);
}

export async function setMeetingSpot(roomCode, spot) {
  const { db, mod } = await ensureDb();
  const spotRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/meetingSpot`);
  await mod.set(spotRef, { ...spot, updatedAt: Date.now() });
}

export async function sendMessage(roomCode, message) {
  const { db, mod } = await ensureDb();
  const msgsRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/messages`);
  await mod.push(msgsRef, { ...message, sentAt: Date.now() });
}

export async function subscribeRoom(roomCode, callbacks) {
  const { db, mod } = await ensureDb();
  const base = `${MEETPIN_CONFIG.rootPath}/${roomCode}`;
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
  const inboxRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/signals/${toPeerId}`);
  await mod.push(inboxRef, { ...signal, ts: Date.now() });
}

export async function subscribeSignals(roomCode, myPeerId, onSignal) {
  const { db, mod } = await ensureDb();
  const inboxRef = mod.ref(db, `${MEETPIN_CONFIG.rootPath}/${roomCode}/signals/${myPeerId}`);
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
