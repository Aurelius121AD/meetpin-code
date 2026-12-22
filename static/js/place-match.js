/** Decides which places fit what is typed, and puts them nearest first. */
const SAME_PLACE_M = 90;
const EARTH_M = 111_320; // one degree of latitude

/** "McDonald's Café" becomes "mcdonalds cafe", so typing it any way finds it. */
export function plain(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’`.]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function metresApart(a, b) {
  const x = (a.lng - b.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(x, a.lat - b.lat) * EARTH_M;
}

/** 0: does not fit, 1: a word starts with it, 2: a whole word, 3: the full name. extra: its area, so "jollibee angeles" fits. */
export function fit(query, name, extra = "") {
  if (name === query) return 3;
  const padded = ` ${name} `;
  if (padded.includes(` ${query} `)) return 2;
  if (padded.includes(` ${query}`)) return 1;
  // "7eleven" for "7-Eleven"
  const joined = query.replaceAll(" ", "");
  if (joined.length > 2 && name.replaceAll(" ", "").startsWith(joined)) return 1;
  const words = query.split(" ");
  if (words.length < 2 || !words.some((w) => padded.includes(` ${w}`))) return 0;
  const all = `${padded}${extra} `;
  return words.every((w) => all.includes(` ${w}`)) ? 1 : 0;
}

/**
 * places: [{ title, name, lng, lat, from: "recent" | "online" | "near" }], name being plain(title).
 * Full names and whole words get a seat first ("sm" must not drown in Smart shops),
 * then the nearest of the rest. What is shown is always nearest first.
 */
export function pickPlaces(typed, places, near, { limit = 10, areaOf = () => "" } = {}) {
  const query = plain(typed);
  if (!query) return [];
  const words = query.split(" ");
  const fitting = [];
  for (const place of places) {
    let score = fit(query, place.name);
    if (!score && words.length > 1 && words.some((w) => ` ${place.name}`.includes(` ${w}`))) {
      score = fit(query, place.name, ` ${areaOf(place)}`);
    }
    if (!score && place.from === "online") score = 1; // the search service also forgives typing mistakes
    if (score) fitting.push({ ...place, score, metres: metresApart(near, place) });
  }
  fitting.sort((a, b) => a.metres - b.metres);

  const chosen = [];
  const take = (minScore, seats) => {
    for (const place of fitting) {
      if (seats <= 0 || chosen.length >= limit) return;
      if (place.score < minScore || chosen.includes(place)) continue;
      const twin = chosen.find((c) => c.name === place.name && metresApart(c, place) < SAME_PLACE_M);
      if (twin) {
        // Same place from two sources: keep the one that knows more about it
        if (twin.from === "near" && place.from !== "near") Object.assign(twin, { from: place.from, subtitle: place.subtitle });
        continue;
      }
      chosen.push(place);
      seats--;
    }
  };
  if (query.length > 1) {
    take(3, 3);
    take(2, 5);
  }
  take(1, limit);
  return chosen.sort((a, b) => a.metres - b.metres);
}

export function distanceLabel(metres) {
  if (metres < 950) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  return `${(metres / 1000).toFixed(metres < 99_500 ? 1 : 0)} km`;
}
