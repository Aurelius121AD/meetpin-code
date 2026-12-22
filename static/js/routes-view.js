/** Everyone's way to the meeting spot: the lines, my choices, and how long it takes. */
import { MEETPIN_CONFIG } from "./config.js?v=22";
import { fitPoints, getMap, setRouteCredit } from "./map-view.js?v=22";
import { $, hasPosition, setText, state } from "./room-state.js?v=22";
import { createRouteSource } from "./route-sources.js?v=22";
import { createRoutePlanner } from "./routing.js?v=22";

const HERE_METRES = 100;
let onReady = () => {};
const routeSource = createRouteSource({ tomtomKey: MEETPIN_CONFIG.tomtomKey });
const planner = createRoutePlanner({ onRoute: () => onReady(), fetchRoutes: routeSource.fetchRoutes });

/** Called whenever a route arrives. */
export function onRouteReady(fn) {
  onReady = fn;
}

export const forgetRoute = (id) => planner.forget(id);
export const clearRoutes = () => planner.clear();

/** The way from a member to the meeting spot, or null if either is unknown. Only I get choices. */
function routeOf(m) {
  if (!state.meetingSpot || !hasPosition(m)) return null;
  const to = [state.meetingSpot.lng, state.meetingSpot.lat];
  return planner.route(m.id, [m.lng, m.lat], to, { choices: m.id === state.myPeerId });
}

const myRoute = () => routeOf(state.members[state.myPeerId]);

export function minutesLabel(seconds) {
  const mins = Math.max(1, Math.round(seconds / 60));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

function distanceLabel(metres) {
  return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

/** { here } once arrived, else { time, distance }. Null without a route. */
export function travelOf(member) {
  const route = routeOf(member);
  if (!route) return null;
  const { lng, lat } = state.meetingSpot;
  const straight = turf.distance(turf.point([member.lng, member.lat]), turf.point([lng, lat]), { units: "meters" });
  if (straight < HERE_METRES) return { here: true };
  const seconds = route.seconds ?? (route.metres / 1000 / MEETPIN_CONFIG.avgTravelSpeedKmh) * 3600;
  return { time: minutesLabel(seconds), distance: distanceLabel(route.metres) };
}

export function renderRoutes() {
  renderLines();
  renderChoices();
  renderMyTrip();
}

function renderLines() {
  const source = getMap()?.getSource("friend-lines");
  if (!source) return;
  const features = [];
  const used = new Set();
  const add = (line, kind, color, index = 0) =>
    features.push({
      type: "Feature",
      properties: { kind, index, color },
      geometry: { type: "LineString", coordinates: line },
    });

  for (const m of Object.values(state.members)) {
    const route = routeOf(m);
    if (!route) continue;
    route.options.forEach((o) => used.add(o.source));
    if (route.options.length === 0) add(route.line, "straight", m.color);
    else if (m.id !== state.myPeerId) add(route.line, "friend", m.color);
    else route.options.forEach((o, i) => add(o.line, i === route.chosen ? "mine" : "option", m.color, i));
  }
  setRouteCredit(used.size ? `Routes ${[...used].map(routeSource.credit).join(", ")}` : "");
  source.setData({ type: "FeatureCollection", features });
}

/** Buttons for my ways to the meeting spot, shortest first. */
function renderChoices() {
  const route = myRoute();
  const options = route?.options || [];
  const row = $("routeRow");
  $("routeEmpty").textContent = options.length
    ? ""
    : !state.meetingSpot
    ? "Set a meeting spot first. Then your routes show up here."
    : !state.isSharing
    ? "Turn on Share my location to see your routes."
    : route
    ? "No road route right now. The dashed line shows the direction."
    : "Finding your location…";

  // Keep the buttons in place while the numbers change, so a tap is never lost
  while (row.children.length > options.length) row.lastChild.remove();
  while (row.children.length < options.length) {
    const index = row.children.length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "route-chip";
    btn.append(document.createElement("strong"), document.createElement("span"));
    btn.addEventListener("click", () => chooseRoute(index));
    row.append(btn);
  }
  const fastest = Math.min(...options.map((o) => o.seconds));
  options.forEach((o, i) => {
    const btn = row.children[i];
    const names = [i === 0 && "Shortest", o.seconds === fastest && "Fastest"].filter(Boolean);
    btn.firstChild.textContent = options.length === 1 ? "Your route" : names.join(" and ") || `Option ${i + 1}`;
    btn.lastChild.textContent = `${minutesLabel(o.seconds)}, ${distanceLabel(o.metres)}`;
    btn.setAttribute("aria-pressed", String(i === route.chosen));
  });
}

function renderMyTrip() {
  const trip = travelOf(state.members[state.myPeerId]);
  let time = "";
  let rest = "";
  if (!state.meetingSpot) rest = "Search a place or set it on the map";
  else if (trip?.here) time = "You are here";
  else if (trip) [time, rest] = [trip.time, `, ${trip.distance}`];
  else rest = state.isSharing ? "Finding your location…" : "Share your location to see your route";
  setText("eta", time);
  setText("distance", rest);
}

export function showMyRoute() {
  const line = myRoute()?.line;
  if (line) fitPoints(line, { edge: 45 });
}

export function chooseRoute(index) {
  planner.choose(state.myPeerId, index);
  onReady();
  showMyRoute();
}

/** Index of my other route under a tap, or -1. */
export function routeOptionAt({ x, y }) {
  const map = getMap();
  if (!map.getLayer("route-option")) return -1;
  const reach = 12; // finger-sized
  const box = [[x - reach, y - reach], [x + reach, y + reach]];
  return map.queryRenderedFeatures(box, { layers: ["route-option"] })[0]?.properties.index ?? -1;
}
