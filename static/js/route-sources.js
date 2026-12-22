/**
 * Where road routes come from: TomTom first (live traffic, free up to 20,000 routes a month
 * per account), then the free OpenStreetMap server (Valhalla, run by FOSSGIS) whenever TomTom
 * has no key, is out of free routes, or does not answer.
 * Both only get coordinates, never names or room codes.
 */
const TOMTOM_ROUTE_URL = "https://api.tomtom.com/maps/orbis/routing/routes/calculate?apiVersion=3";
const TOMTOM_CREDIT_URL = "https://api.tomtom.com/maps/orbis/copyrights/caption?apiVersion=2";
const VALHALLA_URL = "https://valhalla1.openstreetmap.de/route";
const TOMTOM_TIMEOUT_MS = 8000;
const VALHALLA_TIMEOUT_MS = 12000;
const REFUSED_PAUSE_MS = 10 * 60 * 1000;
const EXTRA_ROUTES = 2;

const OSM_CREDIT =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OSM</a>, Valhalla';

/**
 * credit(name): the credit line, as HTML, for the source named in a route's `source` field.
 * fetchRoutes(from, to, choices): [{ line, metres, seconds, source }], points as [lng, lat].
 */
export function createRouteSource({ tomtomKey = "", request = (...args) => fetch(...args) } = {}) {
  const key = tomtomKey.trim();
  let pausedUntil = 0;
  let tomtomCaption = "©TomTom, ©OpenStreetMap";
  let captionAsked = false;

  // TomTom's terms ask for the credit text to come from its own copyright service
  const loadCaption = async () => {
    if (captionAsked) return;
    captionAsked = true;
    try {
      const res = await request(TOMTOM_CREDIT_URL, {
        headers: { "TomTom-Api-Key": key },
        signal: AbortSignal.timeout(TOMTOM_TIMEOUT_MS),
      });
      const caption = res.ok && (await res.json()).copyrightsCaption;
      if (typeof caption === "string" && caption.trim()) tomtomCaption = caption.trim().slice(0, 120);
    } catch {
      // keep the usual text
    }
  };

  const fetchTomTom = async (from, to, choices) => {
    const point = (at) => ({ type: "Point", coordinates: rounded(at) });
    const res = await request(TOMTOM_ROUTE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "TomTom-Api-Key": key,
        Attributes: "routes(summary,legs.path)",
      },
      body: JSON.stringify({
        routePlanningLocations: { origin: point(from), destination: point(to) },
        maxPathAlternativeRoutes: choices ? EXTRA_ROUTES : 0,
        traffic: "live",
      }),
      signal: AbortSignal.timeout(TOMTOM_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Wrong key, or no free routes left: asking again straight away would not help
      if ([401, 403, 429].includes(res.status)) pausedUntil = Date.now() + REFUSED_PAUSE_MS;
      throw new Error(`TomTom answered ${res.status}`);
    }
    const data = await res.json();
    const routes = usable(
      (data.routes || []).map(({ summary, legs }) => ({
        line: (legs || []).flatMap((leg) => leg.path?.coordinates || []).map(([lng, lat]) => [lng, lat]),
        metres: Number(summary?.lengthInMeters),
        seconds: Number(summary?.travelDurationInSeconds),
        source: "tomtom",
      }))
    );
    loadCaption();
    return routes;
  };

  const fetchValhalla = async (from, to, choices) => {
    const point = (at) => {
      const [lon, lat] = rounded(at);
      return { lon, lat };
    };
    const query = {
      locations: [point(from), point(to)],
      costing: "auto",
      alternates: choices ? EXTRA_ROUTES : 0,
      units: "kilometers",
      directions_type: "none",
    };
    const res = await request(`${VALHALLA_URL}?json=${encodeURIComponent(JSON.stringify(query))}`, {
      signal: AbortSignal.timeout(VALHALLA_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Routing server answered ${res.status}`);
    const data = await res.json();
    return usable(
      [data, ...(data.alternates || [])].map(({ trip }) => ({
        line: decodePolyline(String(trip?.legs?.[0]?.shape || "")),
        metres: Number(trip?.summary?.length) * 1000,
        seconds: Number(trip?.summary?.time),
        source: "osm",
      }))
    );
  };

  return {
    async fetchRoutes(from, to, choices) {
      if (key && Date.now() >= pausedUntil) {
        try {
          return await fetchTomTom(from, to, choices);
        } catch (err) {
          console.warn("No TomTom route, using OpenStreetMap instead:", err.message);
        }
      }
      return fetchValhalla(from, to, choices);
    },
    credit(name) {
      if (name !== "tomtom") return OSM_CREDIT;
      const text = tomtomCaption.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      return `<a href="https://www.tomtom.com/legal/en_gb/product-attributions/" target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
  };
}

/** About one metre: all a route needs. */
function rounded([lng, lat]) {
  return [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
}

function usable(routes) {
  const good = routes.filter(
    (o) => o.metres > 0 && o.seconds > 0 && o.line.length > 1 && o.line.flat().every(Number.isFinite)
  );
  if (good.length === 0) throw new Error("No road route found");
  return good;
}

/** Google's polyline format with 6 decimals, as [lng, lat] pairs. */
export function decodePolyline(text) {
  const line = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const number = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = text.charCodeAt(i++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < text.length) {
    lat += number();
    lng += number();
    line.push([lng / 1e6, lat / 1e6]);
  }
  return line;
}
