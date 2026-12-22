/** The map itself: its look, where it points, and what of it is not covered by controls. */
import { MEETPIN_CONFIG } from "./config.js?v=23";
import { addRouteLayers, mapCredit, mapStyle } from "./map-styles.js?v=23";
import { isSimple } from "./mode.js?v=23";
import { $, state } from "./room-state.js?v=23";
import { openSheetRect } from "./sheets.js?v=23";
import { currentTheme, onThemeChange } from "./theme.js?v=23";

let map = null;
let myDot = null;
let routeCredit = "";

export const getMap = () => map;

/** onTap(event), onDrag(), onMoved(), onStyleReady() */
export function initMap({ onTap, onDrag, onMoved, onStyleReady }) {
  map = new maplibregl.Map({
    container: "map",
    center: MEETPIN_CONFIG.defaultCenter,
    zoom: MEETPIN_CONFIG.defaultZoom,
    pitch: tilt(),
    maxPitch: 75,
    attributionControl: false, // shown in #mapCredit, clear of the panels
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
  map.on("style.load", () => {
    addRouteLayers(map, state.mapKind, currentTheme());
    onStyleReady();
  });
  map.on("click", onTap);
  map.on("dragstart", onDrag);
  map.on("moveend", onMoved);
  loadStyle();
  onThemeChange(() => {
    if (state.mapKind === "streets") loadStyle();
  });
  if (state.myCoords) showMyDot(state.myCoords.lat, state.myCoords.lng);
}

function loadStyle() {
  map.setStyle(...mapStyle(state.mapKind, currentTheme()));
  renderCredit();
}

function renderCredit() {
  // Fixed links; TomTom's own text is escaped in route-sources.js
  $("mapCredit").innerHTML = [mapCredit(state.mapKind), routeCredit].filter(Boolean).join(" | ");
}

export function setRouteCredit(html) {
  if (html === routeCredit) return;
  routeCredit = html;
  renderCredit();
}

function press(selector, on) {
  document.querySelectorAll(selector).forEach((b) => b.setAttribute("aria-pressed", String(on)));
}

export function setMapKind(kind) {
  press('[data-map="streets"]', kind === "streets");
  press('[data-map="satellite"], [data-act="satellite"]', kind === "satellite");
  if (kind === state.mapKind) return;
  state.mapKind = kind;
  if (map) loadStyle();
}

export function setTilt(on) {
  state.is3D = on;
  $("tiltSwitch").checked = on;
  press('[data-act="tilt"]', on);
  map?.easeTo({ pitch: tilt(), bearing: on ? -10 : 0, duration: 450 });
}

const tilt = () => (state.is3D ? 55 : 0);

/** The blue dot that only I see, for when I am not sharing. */
export function showMyDot(lat, lng) {
  state.myCoords = { lat, lng };
  if (!map) return;
  if (!myDot) {
    const dot = document.createElement("div");
    dot.className = "my-dot";
    myDot = new maplibregl.Marker({ element: dot }).setLngLat([lng, lat]).addTo(map);
  } else myDot.setLngLat([lng, lat]);
}

/** Space covered by the search box, the panel or an open sheet. */
function coveredSpace(edge) {
  const box = map.getContainer().getBoundingClientRect();
  const pad = { top: edge, right: edge, bottom: edge, left: edge };
  const covers = ["mapTop", "peek", "pinBanner"].map((id) => $(id).getBoundingClientRect());
  covers.push(openSheetRect());
  for (const r of covers) {
    if (!r || !r.width || !r.height) continue;
    if (box.width > box.height) pad.left = Math.max(pad.left, r.right - box.left + edge);
    else if (r.top + r.height / 2 < box.top + box.height / 2) pad.top = Math.max(pad.top, r.bottom - box.top + edge);
    else pad.bottom = Math.max(pad.bottom, box.bottom - r.top + edge);
  }
  const tooTight = box.height - pad.top - pad.bottom < 80 || box.width - pad.left - pad.right < 80;
  return tooTight ? { top: edge, right: edge, bottom: edge, left: edge } : pad;
}

/** Brings one place to the middle of the free part of the map. */
export function flyTo(lng, lat, { zoom = 17, pitch = tilt(), bearing = map?.getBearing() } = {}) {
  if (!map) return;
  const pad = coveredSpace(0);
  const offset = [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2];
  map.flyTo({ center: [lng, lat], zoom, pitch, bearing, offset, duration: 850 });
}

/** Shows all the points at once. */
export function fitPoints(points, { edge = 50, pitch = state.is3D ? 25 : 0 } = {}) {
  if (!map || points.length === 0) return;
  map.resize();
  if (points.length === 1) return flyTo(...points[0], { zoom: 16.5 });
  const bounds = new maplibregl.LngLatBounds(points[0], points[0]);
  points.forEach((p) => bounds.extend(p));
  const padding = coveredSpace(isSimple() ? edge + 32 : edge); // bigger faces and names
  // Room for the pin and its name above the spot
  if (map.getContainer().clientHeight - padding.top - padding.bottom > 170) {
    padding.top += 45;
    if (isSimple()) padding.bottom += 50; // clear of the credit and the rounded panel
  }
  // Tilted less, so the far end is not squeezed
  map.fitBounds(bounds, { padding, maxZoom: 16.5, pitch, duration: 900 });
}

/** Where the tip of the pin is while choosing a spot, measured from the map's corner. */
function crosshairPoint() {
  const box = map.getContainer().getBoundingClientRect();
  const pin = $("centerCrosshair").getBoundingClientRect();
  return { x: pin.left + pin.width / 2 - box.left, y: pin.bottom - box.top, box };
}

export function putUnderCrosshair(lng, lat) {
  map.resize(); // what is under the map may have just changed its height
  const { x, y, box } = crosshairPoint();
  const offset = [x - box.width / 2, y - box.height / 2];
  map.flyTo({ center: [lng, lat], zoom: 17.5, pitch: tilt(), offset, duration: 900 });
}

export function spotUnderCrosshair() {
  const { x, y } = crosshairPoint();
  return map.unproject([x, y]);
}
