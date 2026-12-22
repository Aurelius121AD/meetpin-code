// Checks TomTom routes and the switch to OpenStreetMap. Run: node tests/route_sources_check.mjs
import assert from "node:assert/strict";
import { createRouteSource } from "../static/js/route-sources.js";

console.warn = () => {};
const from = [120.5850001, 15.1350001];
const to = [120.6, 15.14];
const json = (status, body) => ({ ok: status === 200, status, json: async () => body });
const tomtomRoute = (metres, seconds) => ({
  summary: { lengthInMeters: metres, travelDurationInSeconds: seconds },
  legs: [{ path: { type: "LineString", coordinates: [from, [120.59, 15.136], to] } }],
});
const osmAnswer = { trip: { legs: [{ shape: "_izlhA~rlgdF_{geC~ywl@" }], summary: { length: 2.5, time: 400 } } };

/** Fake network: `tomtom` answers route requests, OpenStreetMap always works unless `osm` says otherwise. */
function network(tomtom, { osm = () => json(200, osmAnswer), caption = "©TomTom, ©OpenStreetMap" } = {}) {
  const calls = { tomtom: [], osm: [], caption: 0 };
  const request = async (url, options) => {
    if (url.includes("/copyrights/caption")) return calls.caption++, json(200, { copyrightsCaption: caption });
    if (url.includes("tomtom")) return calls.tomtom.push(options), tomtom();
    return calls.osm.push(url), osm();
  };
  return { calls, request };
}

let net = network(() => json(200, { routes: [tomtomRoute(2100, 540), tomtomRoute(2400, 480)] }));
let source = createRouteSource({ tomtomKey: " test-key ", request: net.request });
const routes = await source.fetchRoutes(from, to, true);
assert.deepEqual(routes.map((r) => [r.metres, r.seconds, r.source, r.line.length]), [[2100, 540, "tomtom", 3], [2400, 480, "tomtom", 3]]);
const sent = JSON.parse(net.calls.tomtom[0].body);
assert.deepEqual(sent.routePlanningLocations.origin, { type: "Point", coordinates: [120.585, 15.135] });
assert.equal(sent.maxPathAlternativeRoutes, 2);
assert.equal(sent.traffic, "live");
assert.equal(net.calls.tomtom[0].headers["TomTom-Api-Key"], "test-key");
assert.equal(net.calls.osm.length, 0);
await source.fetchRoutes(from, to, false);
assert.equal(JSON.parse(net.calls.tomtom[1].body).maxPathAlternativeRoutes, 0);
assert.equal(net.calls.caption, 1);
console.log("PASS TomTom is used first, with live traffic");

net = network(() => json(200, { routes: [tomtomRoute(1, 1)] }));
source = createRouteSource({ request: net.request });
assert.equal((await source.fetchRoutes(from, to, true))[0].source, "osm");
assert.equal(net.calls.tomtom.length + net.calls.caption, 0);
console.log("PASS without a key nothing is sent to TomTom");

for (const status of [401, 403, 429]) {
  net = network(() => json(status, {}));
  source = createRouteSource({ tomtomKey: "k", request: net.request });
  for (let i = 0; i < 3; i++) assert.equal((await source.fetchRoutes(from, to, true))[0].source, "osm");
  assert.equal(net.calls.tomtom.length, 1, "TomTom is left alone after refusing");
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60 * 1000;
  await source.fetchRoutes(from, to, true);
  Date.now = realNow;
  assert.equal(net.calls.tomtom.length, 2, "TomTom is tried again later");
}
console.log("PASS out of free routes or a bad key: OpenStreetMap takes over, TomTom is tried again later");

for (const broken of [
  () => json(500, {}),
  () => json(400, { detailedError: { code: "MAP_MATCHING_FAILURE" } }),
  () => json(200, {}),
  () => json(200, { routes: [{ summary: {}, legs: [] }] }),
  () => { throw new Error("offline"); },
]) {
  net = network(broken);
  source = createRouteSource({ tomtomKey: "k", request: net.request });
  for (let i = 0; i < 2; i++) assert.equal((await source.fetchRoutes(from, to, true))[0].source, "osm");
  assert.equal(net.calls.tomtom.length, 2);
}
console.log("PASS a failed TomTom answer uses OpenStreetMap for that route only");

net = network(() => json(500, {}), { osm: () => json(503, {}) });
await assert.rejects(createRouteSource({ tomtomKey: "k", request: net.request }).fetchRoutes(from, to, true));
console.log("PASS both down is reported, so the straight line stays");

net = network(() => json(200, { routes: [tomtomRoute(2100, 540)] }), { caption: '©TomTom <img src=x onerror="1">' });
source = createRouteSource({ tomtomKey: "k", request: net.request });
await source.fetchRoutes(from, to, true);
await new Promise((r) => setTimeout(r, 20));
assert.ok(source.credit("tomtom").includes("©TomTom") && !source.credit("tomtom").includes("<img"));
assert.ok(source.credit("osm").includes("openstreetmap.org/copyright"));
console.log("PASS the credit names the source in use, and is escaped");
