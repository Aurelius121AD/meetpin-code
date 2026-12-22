/**
 * MeetPin — Configuration ($0/month stack)
 * Uses /meetpin_rooms/{roomCode} in Firebase Realtime Database (Spark Plan)
 * and Google's free public STUN servers for P2P WebRTC voice calls.
 */
export const MEETPIN_CONFIG = {
  appName: "MeetPin",
  rootPath: "meetpin_rooms",
  ownersPath: "meetpin_owners",
  defaultCenter: [120.585, 15.135], // Pampanga
  defaultZoom: 14,
  gpsUpdateIntervalMs: 4000,
  avgTravelSpeedKmh: 22,
  // TomTom key from https://my.tomtom.com/ (free: 20,000 routes a month, no card). Everyone can see it
  // in this public page, so never add a card or prepaid credit to that account. Empty = OpenStreetMap routes.
  tomtomKey: "4SUfjRqePlAmPV7YFon4Hec6f73OAQ8s",
  rtcConfig: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" },
    ],
  },
  firebaseConfig: {
    apiKey: "AIzaSyB5HNBxz8jUcFu16kVBwvwWSJEiYvo8nyw",
    authDomain: "meetpin-5d5a5.firebaseapp.com",
    databaseURL: "https://meetpin-5d5a5-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "meetpin-5d5a5",
    storageBucket: "meetpin-5d5a5.firebasestorage.app",
    messagingSenderId: "743807125130",
    appId: "1:743807125130:web:4138edb137618365340f73",
  },
};
