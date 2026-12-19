# MeetPin — Temporary Meetup Rooms ($0/month)

Create a temporary meetup room in 1 tap (no account needed), share the link with friends, and coordinate in real time:
- **Live 3D Map (MapLibre GL + Free Esri Satellite + OpenFreeMap 3D):** Everyone sees each other's live GPS and the shared **Meeting Spot** pin with live distance & ETA.
- **Temporary Group Chat:** Real-time messaging + 1-tap quick pings (*"On my way"*, *"5 min away"*, *"I'm here!"*) + inline Meeting Spot cards.
- **Free Peer-to-Peer Voice Call:** Browser-to-browser WebRTC audio using Firebase Realtime Database for signaling and Google's free public STUN servers ($0/month).
- **Auto-Expiring Rooms:** Rooms expire automatically after 2h, 6h, or 12h.

## Stack ($0/month)
- **Map:** MapLibre GL JS + Esri World Imagery + OpenFreeMap Liberty 3D + Turf.js
- **Realtime Sync & Signaling:** Firebase Realtime Database (Spark Plan, `/meetpin_rooms/{roomCode}`)
- **Voice Call:** WebRTC (`RTCPeerConnection`) + Google Public STUN
- **Hosting:** GitHub Pages (free HTTPS required for GPS & Microphone)
