/**
 * MeetPin — Configuration ($0/month stack)
 * Uses /meetpin_rooms/{roomCode} in Firebase Realtime Database (Spark Plan)
 * and Google's free public STUN servers for P2P WebRTC voice calls.
 */
export const MEETPIN_CONFIG = {
  appName: "MeetPin",
  rootPath: "meetpin_rooms",
  defaultCenter: [120.585, 15.135], // Pampanga
  defaultZoom: 14,
  gpsUpdateIntervalMs: 4000,
  avgTravelSpeedKmh: 22,
  rtcConfig: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" },
    ],
  },
  firebaseConfig: {
    apiKey: "AIzaSyC7Ha2b23BxEjR9abQLXpSAnSlCXkEIr0o",
    authDomain: "e-jeeptracker.firebaseapp.com",
    databaseURL: "https://e-jeeptracker-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "e-jeeptracker",
    storageBucket: "e-jeeptracker.firebasestorage.app",
    messagingSenderId: "70273822028",
    appId: "1:70273822028:web:11a063db4efe56b53273e9",
  },
};
