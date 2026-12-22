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
- **Road routes:** TomTom Routing API with live traffic (free: 20,000 routes a month per account, no card), with up to three choices, shortest first. Without a key, when the free routes run out, or if TomTom is down, MeetPin uses the free OpenStreetMap server instead (Valhalla, run by FOSSGIS). Both receive the coordinates of a member and of the meeting spot, never names or room codes. If both are down, a dashed straight line is shown. Set the key as `tomtomKey` in `static/js/config.js`; it is public, so keep that TomTom account without a card or prepaid credit.

## Run locally
Serve the folder over HTTP, then open http://localhost:8000 (it uses the live Firebase database):

```
python -m http.server 8000
```

## Security
- Data from other members is validated and escaped in `static/js/sanitize.js` before it is shown.
- A Content Security Policy is set in both `index.html` and `vercel.json`; change them together.
- `config/firebase.rules.json` holds the live database rules for MeetPin's own Firebase project (`meetpin-5d5a5`). A room can only be opened by someone who has its code, and the server refuses writes once it expires.
- There is no login, so anyone with a room's code can act as any member of that room. Share codes only with people you trust.

Publish the rules, then check them:

```
npx firebase-tools deploy --only database
python tests/rules_check.py
```

## Maintenance Mode
Only the project owner can switch it. Use `true` before an update and `false` after:

```
npx firebase-tools database:set /meetpin_config/maintenance/active -d true --force
```
