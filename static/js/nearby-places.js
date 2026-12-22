/** Every named place around the user, kept on the device so search can answer on each letter. */
import { readPoints } from "./map-tiles.js?v=23";
import { metresApart, plain } from "./place-match.js?v=23";

// The same free tiles the map is drawn from, so many are already on the device
const TILES_INFO = "https://tiles.openfreemap.org/planet";
const ZOOM = 14; // the first zoom with every shop; one tile is about 2.4 km wide
const ACROSS = 2 ** ZOOM;
const MOST_TILES = 100;

const AREAS = new Set(["city", "town", "village", "suburb", "quarter", "neighbourhood", "hamlet"]);
const CLUTTER = new Set(["motorcycle_parking", "bicycle_parking", "waste_basket", "recycling", "toilets"]);
const KINDS = { lodging: "Hotel", shop: "Store", grocery: "Grocery", bus: "Bus stop", railway: "Station", beer: "Bar" };

const tiles = new Map(); // "x/y" -> its places, or null while loading
let tileUrl = null;
let all = [];
let areas = [];

export const nearbyPlaces = () => all;

function tileUrls() {
  tileUrl ??= fetch(TILES_INFO)
    .then((r) => r.json())
    .then((info) => info.tiles[0])
    .catch((err) => {
      tileUrl = null; // try again next time
      throw err;
    });
  return tileUrl;
}

function kindLabel(kind) {
  const words = (KINDS[kind] || kind || "place").replaceAll("_", " ");
  return words[0].toUpperCase() + words.slice(1);
}

function toPlace(point, x, y) {
  const title = point.tags["name:latin"] || point.tags.name;
  const kind = point.tags.class;
  if (!title || CLUTTER.has(kind) || (point.layer === "place" && !AREAS.has(kind))) return null;
  return {
    title,
    name: plain(title),
    kind: point.layer === "place" ? (kind === "city" || kind === "town" ? "City or town" : "Area") : kindLabel(kind),
    isArea: point.layer === "place",
    lng: ((x + point.x) / ACROSS) * 360 - 180,
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + point.y)) / ACROSS))) * 180) / Math.PI,
    from: "near",
  };
}

async function loadTile(x, y) {
  const key = `${x}/${y}`;
  if (tiles.has(key)) return;
  tiles.set(key, null);
  try {
    const url = (await tileUrls()).replace("{z}", ZOOM).replace("{x}", x).replace("{y}", y);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Map tile ${response.status}`);
    const points = readPoints(new Uint8Array(await response.arrayBuffer()), ["poi", "place"]);
    tiles.set(key, points.map((p) => toPlace(p, x, y)).filter(Boolean));
  } catch (err) {
    tiles.delete(key);
    console.warn("Nearby places could not load:", err.message);
  }
}

function refresh() {
  for (const key of tiles.keys()) {
    if (tiles.size <= MOST_TILES) break;
    if (tiles.get(key)) tiles.delete(key); // the oldest go first
  }
  all = [...tiles.values()].filter(Boolean).flat();
  areas = all.filter((p) => p.isArea);
}

/** Loads the places around a point, closest tiles first. Resolves when done, calling onMore as they come in. */
export async function loadAround({ lng, lat }, onMore = () => {}) {
  const cx = Math.floor(((lng + 180) / 360) * ACROSS);
  const cy = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * ACROSS);
  const rings = navigator.connection?.saveData ? [1] : [1, 2];
  for (const ring of rings) {
    const missing = [];
    for (let x = cx - ring; x <= cx + ring; x++) {
      for (let y = cy - ring; y <= cy + ring; y++) if (!tiles.has(`${x}/${y}`)) missing.push([x, y]);
    }
    if (!missing.length) continue;
    await Promise.all(missing.map(([x, y]) => loadTile(x, y)));
    refresh();
    onMore();
  }
}

/** The closest village or city centre, to tell two branches of the same shop apart. */
export function areaNear(place) {
  let best = null;
  let bestMetres = 5000;
  for (const area of areas) {
    if (area.name === place.name) continue;
    const metres = metresApart(area, place);
    if (metres < bestMetres) [best, bestMetres] = [area, metres];
  }
  return best;
}
