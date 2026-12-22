/** Free OpenStreetMap search services, for places that are not close by. */
const WAIT_MS = 3500;
const REST_MS = 60_000; // after no answer, leave the service alone for a while
const MOST_KEPT = 60;

const answers = new Map(); // what was already asked, so going back a letter is instant
let restUntil = 0;

/** Like fetch, but gives up after WAIT_MS. */
async function getJson(url, signal, wait = WAIT_MS) {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  signal?.addEventListener("abort", cancel);
  const timer = setTimeout(cancel, wait);
  try {
    const response = await fetch(url, { signal: stop.signal });
    if (!response.ok) throw new Error(`Search service ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

async function remembering(key, load) {
  if (answers.has(key)) return answers.get(key);
  const found = await load();
  answers.set(key, found);
  if (answers.size > MOST_KEPT) answers.delete(answers.keys().next().value);
  return found;
}

const spotKey = (near) => `${near.lat.toFixed(2)},${near.lng.toFixed(2)}`;

/** While typing: Photon is made for this. */
export function searchOnline(query, near, signal) {
  return remembering(`photon|${query}|${spotKey(near)}`, async () => {
    if (Date.now() < restUntil) throw new Error("resting");
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${near.lat}&lon=${near.lng}&limit=15`;
      const data = await getJson(url, signal);
      return (data.features || []).map((f) => {
        const p = f.properties || {};
        const [lng, lat] = f.geometry.coordinates;
        const area = [p.street, p.district, p.city || p.county, p.state].filter(Boolean).join(", ");
        return { title: p.name || p.street || query, subtitle: area || p.country || "", lng, lat };
      });
    } catch (err) {
      if (!signal?.aborted) restUntil = Date.now() + REST_MS;
      throw err;
    }
  });
}

/** Only when the user asks for it (Enter or the button): Nominatim does not allow searching on every letter. */
export function searchEverywhere(query, near, signal) {
  return remembering(`nominatim|${query}|${spotKey(near)}`, async () => {
    const around = [near.lng - 1, near.lat + 1, near.lng + 1, near.lat - 1].map((n) => n.toFixed(3)).join(",");
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=15&countrycodes=ph&viewbox=${around}&q=${encodeURIComponent(query)}`;
    const data = await getJson(url, signal, 8000);
    return (data || []).map((d) => {
      const [title, ...area] = d.display_name.split(",");
      return { title, subtitle: area.slice(0, 3).join(",").trim(), lng: Number(d.lon), lat: Number(d.lat) };
    });
  });
}
