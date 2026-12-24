# MeetPin — Temporary Meetup Rooms ($0/month)

**Live app:** https://meetpin-chi.vercel.app

Create a temporary meetup room in 1 tap (no account needed), share the link with friends, and coordinate in real time:
- **Live map:** Everyone who shares sees each other and the **meeting spot**, with road routes, times and distances. Street map by default, with satellite and 3D as options.
- **Location on by default:** "Share my location" is already ticked on the start page. The browser still asks first, and anyone can turn it off.
- **Room time:** 2, 4 or 12 hours, or a custom time from 5 minutes to 24 hours. Then the room closes for everyone and its data is deleted by any device still inside, or the next time one of the members' devices opens MeetPin.
- **Auto leave:** Takes only you out of the room at a time you choose, with a warning one minute before.
- **Group chat:** Messages, quick pings and live photos.
- **Group call:** Browser-to-browser audio (WebRTC), using Firebase for signaling and Google's free public STUN servers.
- **Simple mode:** Bigger text and one home page with four big buttons, for older or less techy friends. Turn it on from the start page, the button on the map or the room's buttons, or send a **Simple invite** link (`&simple=1`) that opens in it. **Full version** goes back.
- **Light and dark mode:** Follows the phone's setting, with a button to change it.

## Stack ($0/month)
- **Map:** MapLibre GL JS + OpenFreeMap (light and dark) + Google satellite tiles (unofficial addresses, optional view) + Turf.js
- **Icons and font:** Lucide (ISC licence, `static/img/icons.svg`) and Figtree (Google Fonts)
- **Realtime Sync & Signaling:** Firebase Realtime Database (Spark Plan, `/meetpin_rooms/{roomCode}`)
- **Voice Call:** WebRTC (`RTCPeerConnection`) + Google Public STUN
- **Hosting:** Vercel (free HTTPS required for GPS & Microphone). The public `meetpin` repo only shows the project and forwards old GitHub Pages links to it
- **Road routes:** TomTom Routing API with live traffic (free: 20,000 routes a month per account, no card), with up to three choices, shortest first. Without a key, when the free routes run out, or if TomTom is down, MeetPin uses the free OpenStreetMap server instead (Valhalla, run by FOSSGIS). Both receive the coordinates of a member and of the meeting spot, never names or room codes. If both are down, a dashed straight line is shown. Set the key as `tomtomKey` in `static/js/config.js`; it is public, so keep that TomTom account without a card or prepaid credit.

## Run locally
Serve the folder over HTTP, then open http://localhost:8000 (it uses the live Firebase database):

```
python -m http.server 8000
```

## Make your own copy
The settings in `static/js/config.js` belong to the live app. For your own version, replace them with your own:

1. Create a free Firebase project with a Realtime Database, then put its settings in `firebaseConfig` and its project ID in `.firebaserc`.
2. Publish the rules in `config/firebase.rules.json` to it (see Security below).
3. Put your own TomTom key in `tomtomKey`, or leave it empty to use OpenStreetMap routes. The live app's key only works on its own site.
4. If your database address is not on `firebasedatabase.app` or `firebaseio.com`, add it to the Content Security Policy in `index.html` and `vercel.json`.

## Code
| Files in `static/js/` | Job |
|---|---|
| `app.js` | Entering and leaving rooms, and connecting the parts below |
| `start-page.js`, `time-picker.js`, `device-memory.js` | Start page, room time, what this device remembers |
| `stay.js` | Keeps the user in their room when the phone closes or reloads the page, until they leave |
| `map-view.js`, `map-styles.js`, `map-panels.js`, `sheets.js` | The map, its look, and the panels over it |
| `people-view.js`, `routes-view.js`, `routing.js`, `route-sources.js`, `place-search.js` | Markers, routes and the search box |
| `nearby-places.js`, `map-tiles.js`, `place-match.js`, `place-services.js`, `search-list.js` | Search: places nearby kept on the device, what fits and in which order, the internet services, the list |
| `location.js`, `location-share.js` | GPS, sharing, and help when it is blocked |
| `chat-view.js`, `camera.js`, `voice-call.js` | Chat, photos and calls |
| `auto-leave.js`, `theme.js`, `theme-init.js` | Auto leave, light and dark mode |
| `mode.js`, `simple-home.js` | Simple mode and its home page |
| `room-service.js`, `room-state.js`, `sanitize.js`, `config.js` | Database, shared state, input checks, settings |

`static/css/`: `base` (colours, buttons), `start`, `map`, `panels`, `chat`, `layout` (screen sizes), `motion`, `simple` (Simple mode). All files share one `?v=` number, in `index.html` and `static/js/`. Raise it everywhere on each update, so browsers never mix old and new files.

Run the checks with `node tests/<name>.mjs`.

## Security
- Data from other members is validated and escaped in `static/js/sanitize.js` before it is shown.
- A Content Security Policy is set in both `index.html` and `vercel.json`; change them together.
- `config/firebase.rules.json` holds the live database rules for MeetPin's own Firebase project (`meetpin-5d5a5`). A room can only be opened by someone who has its code, and the server refuses writes once it expires. Only the device that created a room can end it early: it holds a secret key kept under `meetpin_owners`, which nobody can read, and the server deletes the room only together with that key. Publish these rules before any version of the app that needs them.
- There is no login, so anyone with a room's code can act as any member of that room. Share codes only with people you trust.

Publish the rules, then check them:

```
npx firebase-tools deploy --only database
python tests/rules_check.py
```

The rules must allow the longest room time (24 hours) before a version that offers it goes live.

## Maintenance Mode
Only the project owner can switch it. Use `true` before an update and `false` after:

```
npx firebase-tools database:set /meetpin_config/maintenance/active -d true --force
```

## Licence
MIT, see [LICENSE](LICENSE). The icons come from Lucide, see [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Map data and the outside services have their own terms.
