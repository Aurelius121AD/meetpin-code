# MeetPin — Temporary Meetup Rooms ($0/month)

Create a temporary meetup room in 1 tap (no account needed), share the link with friends, and coordinate in real time:
- **Live 3D Map (MapLibre GL + Google Satellite + OpenFreeMap 3D):** Everyone sees each other's live GPS and the shared **Meeting Spot** pin with live distance & ETA.
- **Temporary Group Chat:** Real-time messaging + 1-tap quick pings (*"On my way"*, *"5 min away"*, *"I'm here!"*) + inline Meeting Spot cards.
- **Free Peer-to-Peer Voice Call:** Browser-to-browser WebRTC audio using Firebase Realtime Database for signaling and Google's free public STUN servers ($0/month).
- **Auto-Expiring Rooms:** Rooms close for everyone after 2h, 4h, or 12h and their data is deleted by any device still inside, or the next time one of the members' devices opens MeetPin.

## Stack ($0/month)
- **Map:** MapLibre GL JS + Google satellite tiles + OpenFreeMap Liberty 3D + Turf.js
- **Realtime Sync & Signaling:** Firebase Realtime Database (Spark Plan, `/meetpin_rooms/{roomCode}`)
- **Voice Call:** WebRTC (`RTCPeerConnection`) + Google Public STUN
- **Hosting:** Vercel and GitHub Pages (free HTTPS required for GPS & Microphone)

## Run locally
Serve the folder over HTTP, then open http://localhost:8000 (it uses the live Firebase database):

```
python -m http.server 8000
```

## Security
- Data from other members is validated and escaped in `static/js/sanitize.js` before it is shown.
- A Content Security Policy is set in both `index.html` and `vercel.json`; change them together.
- `config/firebase.rules.json` is a **draft** (not deployed or tested) for a Firebase project used only by MeetPin. Do not publish it to the shared `e-jeeptracker` project: it would replace the rules of the other app there.
