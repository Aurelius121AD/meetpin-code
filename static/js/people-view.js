/** The people in the room and the meeting spot: markers on the map and the People panel. */
import { fitPoints, flyTo, getMap } from "./map-view.js?v=23";
import { serverNow } from "./room-service.js?v=23";
import { $, PIN_SVG, hasPosition, setText, state } from "./room-state.js?v=23";
import { forgetRoute, travelOf } from "./routes-view.js?v=23";
import { hideSheet } from "./sheets.js?v=23";

const markers = new Map();
const rows = new Map();
let spotMarker = null;
let onSpotTap = () => {};

/** Called when the meeting spot's pin is tapped on the map. */
export function onSpotPinTap(fn) {
  onSpotTap = fn;
}

const isMe = (m) => m.id === state.myPeerId;
const nameOf = (m) => (isMe(m) ? "You" : m.name);
export const initials = (name) => name.slice(0, 2).toUpperCase();

/** "5 min ago", for someone whose phone closed MeetPin or lost its connection. */
function lastSeen(member) {
  const minutes = Math.floor((serverNow() - member.awayAt) / 60_000);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

export function peopleLabel(count) {
  return `${count} ${count === 1 ? "person" : "people"}`;
}

export function renderSpot() {
  const spot = state.meetingSpot;
  $("roomApp").classList.toggle("no-spot", !spot);
  setText("spot", spot ? spot.label : "No meeting spot yet");
  setText("pinAction", spot ? "Move or remove pin" : "Set pin");
  if (!spot) {
    if (spotMarker) fadeOut(spotMarker);
    spotMarker = null;
    return;
  }
  if (!spotMarker) {
    const wrap = document.createElement("button");
    wrap.type = "button";
    wrap.className = "spot-marker";
    wrap.innerHTML = `${PIN_SVG}<span class="spot-label"></span>`;
    wrap.addEventListener("click", (e) => {
      e.stopPropagation(); // the map below would open its place card
      onSpotTap();
    });
    spotMarker = new maplibregl.Marker({ element: wrap, anchor: "bottom" });
    spotMarker.setLngLat([spot.lng, spot.lat]).addTo(getMap());
  }
  spotMarker.setLngLat([spot.lng, spot.lat]);
  spotMarker.getElement().querySelector(".spot-label").textContent = spot.label;
  spotMarker.getElement().setAttribute("aria-label", `Meeting spot: ${spot.label}. Move or remove it`);
}

export function renderPeople() {
  const list = Object.values(state.members);
  const count = Math.max(1, list.length);
  setText("people", peopleLabel(count));
  setText("peopleCount", String(count));
  $("peopleBtn").setAttribute("aria-label", `People in this room: ${count}`);
  renderMarkers(list);
  renderRows(list);
}

/** Pins and faces fade off the map. */
function fadeOut(marker) {
  const el = marker.getElement();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return marker.remove();
  el.style.pointerEvents = "none";
  el.inert = true;
  const fades = [...el.children].map((part) => part.animate({ opacity: 0 }, { duration: 220, easing: "ease-out", fill: "forwards" }).finished);
  Promise.allSettled(fades).then(() => marker.remove());
}

function renderMarkers(list) {
  const shown = new Set();
  for (const m of list) {
    if (!hasPosition(m)) continue;
    shown.add(m.id);
    let marker = markers.get(m.id);
    if (!marker) {
      const wrap = document.createElement("div");
      wrap.className = "friend-marker";
      const avatar = document.createElement("div");
      avatar.className = "friend-avatar";
      avatar.style.background = m.color;
      avatar.textContent = initials(m.name);
      const label = document.createElement("span");
      label.className = "friend-label";
      wrap.append(avatar, label);
      marker = new maplibregl.Marker({ element: wrap }).setLngLat([m.lng, m.lat]).addTo(getMap());
      markers.set(m.id, marker);
    }
    marker.setLngLat([m.lng, m.lat]);
    const trip = m.away ? null : travelOf(m);
    const when = m.away ? `, ${lastSeen(m)}` : trip ? (trip.here ? ", here" : `, ${trip.time}`) : "";
    marker.getElement().classList.toggle("away", m.away);
    marker.getElement().lastChild.textContent = nameOf(m) + when;
  }
  for (const [id, marker] of markers) {
    if (shown.has(id)) continue;
    fadeOut(marker);
    markers.delete(id);
    forgetRoute(id);
  }
}

/** Rows stay in place while times change, so a tap is never lost. */
function renderRows(list) {
  const people = [...list].sort((a, b) => isMe(b) - isMe(a) || a.name.localeCompare(b.name));
  const wanted = people.map((m) => {
    const trip = m.away ? null : travelOf(m);
    const note = m.away ? `Last seen ${lastSeen(m)}` : !hasPosition(m) ? "Not sharing location" : trip?.here ? "At the meeting spot" : trip ? `${trip.distance} to go` : "Sharing location";
    return {
      id: m.id,
      title: nameOf(m),
      note: m.inCall ? `${note}, in call` : note,
      time: trip?.time || "",
      away: m.away,
      at: hasPosition(m) ? m : null,
      paint: (avatar) => {
        avatar.style.background = m.color;
        avatar.textContent = initials(m.name);
      },
    };
  });
  if (state.meetingSpot) {
    const paint = (avatar) => {
      avatar.classList.add("spot");
      avatar.innerHTML = PIN_SVG;
    };
    wanted.unshift({ id: "spot", title: state.meetingSpot.label, note: "Meeting spot", time: "", at: state.meetingSpot, paint });
  }

  for (const [id, row] of rows) {
    if (wanted.some((w) => w.id === id)) continue;
    row.remove();
    rows.delete(id);
  }
  wanted.forEach((w, i) => {
    let row = rows.get(w.id);
    if (!row) {
      row = document.createElement("button");
      row.type = "button";
      row.className = "person";
      row.innerHTML = '<span class="avatar"></span><span><strong></strong><small></small></span><b></b>';
      w.paint(row.firstChild);
      row.addEventListener("click", () => {
        hideSheet("peopleSheet");
        if (row.at) flyTo(row.at.lng, row.at.lat);
      });
      rows.set(w.id, row);
    }
    row.at = w.at;
    row.disabled = !w.at;
    row.classList.toggle("away", Boolean(w.away));
    row.querySelector("strong").textContent = w.title;
    row.querySelector("small").textContent = w.note;
    row.lastChild.textContent = w.time;
    if ($("peopleList").children[i] !== row) $("peopleList").insertBefore(row, $("peopleList").children[i] || null);
  });
}

export function showEveryone() {
  const points = Object.values(state.members).filter(hasPosition).map((m) => [m.lng, m.lat]);
  if (state.meetingSpot) points.push([state.meetingSpot.lng, state.meetingSpot.lat]);
  fitPoints(points);
  return points.length > 0;
}

export function clearPeople() {
  markers.forEach((marker) => marker.remove());
  markers.clear();
  rows.forEach((row) => row.remove());
  rows.clear();
  spotMarker?.remove();
  spotMarker = null;
}
