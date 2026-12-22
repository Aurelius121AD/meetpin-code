/** Search for a place by name: free OpenStreetMap services, nearest first. */
import { getMap } from "./map-view.js?v=21";
import { $, state } from "./room-state.js?v=21";

const TYPING_PAUSE_MS = 280;
let searchId = 0;
let typingTimer = null;

function kmBetween(from, lng, lat) {
  return turf.distance(turf.point([from.lng, from.lat]), turf.point([lng, lat]), { units: "kilometers" });
}

async function askPhoton(query, near) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${near.lat}&lon=${near.lng}&limit=10`;
  const data = await (await fetch(url)).json();
  return (data.features || []).map((f) => {
    const p = f.properties || {};
    const [lng, lat] = f.geometry.coordinates;
    const area = [p.street, p.district, p.city || p.county, p.state].filter(Boolean).join(", ");
    return { title: p.name || p.street || query, subtitle: area || "Philippines", lng, lat };
  });
}

async function askNominatim(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=ph&q=${encodeURIComponent(query)}`;
  const data = await (await fetch(url)).json();
  return (data || []).map((d) => {
    const [title, ...area] = d.display_name.split(",");
    return { title, subtitle: area.slice(0, 3).join(",").trim(), lng: Number(d.lon), lat: Number(d.lat) };
  });
}

function row(title, subtitle, distance, onClick) {
  const node = document.createElement(onClick ? "button" : "div");
  node.className = "search-item";
  for (const [tag, text] of [["strong", title], ["span", distance], ["small", subtitle]]) {
    const part = document.createElement(tag);
    part.textContent = text;
    node.append(part);
  }
  if (onClick) {
    node.type = "button";
    node.addEventListener("click", onClick);
  }
  return node;
}

/** Hides the list and drops any search still loading, so it cannot reopen it. Returns whether it was open. */
export function closeSearch() {
  clearTimeout(typingTimer);
  searchId++;
  const wasOpen = !$("searchResults").classList.contains("hidden");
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

async function search(text, onPick) {
  const id = ++searchId;
  const query = text.trim();
  if (query.length < 2) return $("searchResults").classList.add("hidden");

  const near = state.myCoords || getMap().getCenter();
  let items = await askPhoton(query, near).catch(() => []);
  if (items.length === 0) items = await askNominatim(query).catch(() => []);
  if (id !== searchId) return; // cleared, closed or typed again meanwhile

  items = items.map((item) => ({ ...item, km: kmBetween(near, item.lng, item.lat) }));
  items.sort((a, b) => a.km - b.km);
  const found = items.slice(0, 6).map((item) =>
    row(item.title, item.subtitle, item.km < 1 ? `${Math.round(item.km * 1000)} m` : `${item.km.toFixed(1)} km`, () => {
      closeSearch();
      setQuery(item.title);
      onPick(item);
    })
  );
  if (found.length === 0) found.push(row(`No places found for "${query}"`, "Try adding the city, like Jollibee Angeles", ""));
  $("searchResults").replaceChildren(...found);
  $("searchResults").classList.remove("hidden");
}

/** onPick({ title, lng, lat }) */
export function bindSearch(onPick) {
  const input = $("placeSearchInput");
  input.addEventListener("input", () => {
    $("clearSearchBtn").classList.toggle("hidden", !input.value);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => search(input.value, onPick), TYPING_PAUSE_MS);
  });
  // Tapping back into the box brings the list back
  input.addEventListener("focus", () => search(input.value, onPick));
  input.addEventListener("keydown", (e) => e.key === "Escape" && closeSearch());
  $("clearSearchBtn").addEventListener("click", () => {
    resetSearch();
    input.focus();
  });
}
