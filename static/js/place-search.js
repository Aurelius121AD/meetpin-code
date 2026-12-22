/**
 * Search for a place by name, nearest first. Each letter is answered at once from this device:
 * places searched before and every named place nearby. The internet then adds places farther away.
 */
import { forgetPlaces, rememberPlace, rememberedPlaces } from "./device-memory.js?v=23";
import { getMap } from "./map-view.js?v=23";
import { areaNear, loadAround, nearbyPlaces } from "./nearby-places.js?v=23";
import { distanceLabel, metresApart, pickPlaces, plain } from "./place-match.js?v=23";
import { searchEverywhere, searchOnline } from "./place-services.js?v=23";
import { $, state } from "./room-state.js?v=23";
import { showRows } from "./search-list.js?v=23";

const TYPING_PAUSE_MS = 180;
const MOST_RECENT = 5;

let onPick = () => {};
let typingTimer = null;
let request = null; // stops the internet search that is no longer needed
let online = { query: "", items: [], waiting: false, failed: false, everywhere: false };

const nearMe = () => state.myCoords || getMap()?.getCenter();
const typedText = () => $("placeSearchInput").value.trim();
const isOpen = () => !$("searchResults").classList.contains("hidden");

/** Gets the places around the user ready before they search. */
export function prepareSearch() {
  const near = nearMe();
  if (near) loadAround(near, () => isOpen() && render());
}

function stopRequest() {
  clearTimeout(typingTimer);
  request?.abort();
  request = null;
}

/** Hides the list and drops any search still loading, so it cannot reopen it. Returns whether it was open. */
export function closeSearch() {
  stopRequest();
  const wasOpen = isOpen();
  $("searchResults").classList.add("hidden");
  if (wasOpen) $("placeSearchInput").blur(); // puts the phone keyboard away too
  return wasOpen;
}

function setQuery(text) {
  $("placeSearchInput").value = text;
  $("clearSearchBtn").classList.toggle("hidden", !text);
}

export function resetSearch() {
  closeSearch();
  setQuery("");
}

function choose(place) {
  closeSearch();
  setQuery(place.title);
  rememberPlace({ title: place.title, subtitle: subtitleOf(place), lng: place.lng, lat: place.lat });
  onPick(place);
}

function subtitleOf(place) {
  if (place.subtitle) return place.subtitle;
  const area = areaNear(place);
  return area ? `${place.kind}, near ${area.title}` : place.kind || "";
}

function placeRow(place) {
  const before = place.from === "recent" ? "Searched before" : "";
  return {
    key: `${place.name}|${place.lng.toFixed(3)}|${place.lat.toFixed(3)}`,
    title: place.title,
    subtitle: [before, subtitleOf(place)].filter(Boolean).join(" · "),
    distance: distanceLabel(place.metres),
    onClick: () => choose(place),
  };
}

const recentPlaces = () => rememberedPlaces().map((p) => ({ ...p, name: plain(p.title), from: "recent" }));

/** Before typing: the places this device searched for lately. */
function recentRows(near) {
  const rows = recentPlaces()
    .slice(0, MOST_RECENT)
    .map((p) => ({ ...p, metres: metresApart(near, p) }))
    .sort((a, b) => a.metres - b.metres)
    .map(placeRow);
  if (rows.length) rows.push({ key: "forget", title: "Clear searched places", action: true, onClick: clearRecent });
  return rows;
}

function clearRecent() {
  forgetPlaces();
  $("searchResults").classList.add("hidden");
  $("placeSearchInput").focus();
}

function render() {
  const near = nearMe();
  const query = typedText();
  const answers = online.query === query ? online : { items: [], waiting: false };
  let rows;
  if (!near) rows = [];
  else if (!plain(query)) rows = recentRows(near);
  else {
    const places = [...recentPlaces(), ...answers.items, ...nearbyPlaces()];
    const areaOf = (place) => areaNear(place)?.name || "";
    rows = pickPlaces(query, places, near, { areaOf }).map(placeRow);
    if (answers.waiting && rows.length < 3) rows.push({ key: "wait", title: "Looking farther away…", waiting: true });
    else if (!answers.waiting && answers.failed && !answers.everywhere) {
      rows.push({ key: "far", title: `Search farther away for “${query}”`, action: true, onClick: () => searchFar(query) });
    } else if (!rows.length && answers.everywhere) {
      rows.push({ key: "none", title: `No places found for “${query}”`, subtitle: "Try adding the city, like Jollibee Angeles" });
    } else if (!rows.length) rows.push({ key: "wait", title: "Looking…", waiting: true });
  }
  if (rows.length) showRows($("searchResults"), rows);
  $("searchResults").classList.toggle("hidden", !rows.length);
}

/** Asks the internet and adds what it finds to the list, if the user is still looking for the same thing. */
async function ask(query, service, everywhere = false) {
  stopRequest();
  const mine = (request = new AbortController());
  const kept = online.query === query ? online.items : [];
  online = { query, items: kept, waiting: true, failed: false, everywhere };
  render();
  let found = null;
  try {
    found = await service(query, nearMe(), mine.signal);
  } catch (err) {
    if (mine.signal.aborted) return;
    console.warn("Place search did not answer:", err.message);
  }
  if (request !== mine) return;
  request = null;
  const items = (found || []).map((p) => ({ ...p, name: plain(p.title), from: "online" }));
  online = { query, items: [...items, ...kept], waiting: false, failed: !items.length, everywhere };
  render();
}

function searchFar(query) {
  $("placeSearchInput").focus();
  return ask(query, searchEverywhere, true);
}

function typed() {
  const query = typedText();
  $("clearSearchBtn").classList.toggle("hidden", !$("placeSearchInput").value);
  stopRequest();
  if (query !== online.query) online = { query, items: [], waiting: plain(query).length > 0, failed: false, everywhere: false };
  render();
  if (plain(query).length > 0 && online.waiting) typingTimer = setTimeout(() => ask(query, searchOnline), TYPING_PAUSE_MS);
}

/** pick({ title, lng, lat }) */
export function bindSearch(pick) {
  onPick = pick;
  const input = $("placeSearchInput");
  input.addEventListener("input", typed);
  // Tapping back into the box brings the list back
  input.addEventListener("focus", () => {
    prepareSearch();
    typed();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSearch();
    if (e.key === "Enter" && plain(typedText()) && !online.everywhere) searchFar(typedText());
  });
  $("clearSearchBtn").addEventListener("click", () => {
    setQuery("");
    input.focus();
    typed();
  });
}
