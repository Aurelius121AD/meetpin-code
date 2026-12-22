// Checks route trimming and how often routes are requested. Run: node tests/routing_check.mjs
import assert from "node:assert/strict";
import { decodePolyline } from "../static/js/route-sources.js";
import { createRoutePlanner, trimRoute } from "../static/js/routing.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const spot = [120.6, 15.14];
const road = [[120.59, 15.13], [120.6, 15.13], [120.6, 15.14]]; // east, then north

const mid = trimRoute(road, [120.595, 15.1301]);
assert.ok(mid.away > 10 && mid.away < 12.5);
assert.deepEqual(mid.line.slice(1), road.slice(1));
assert.ok(Math.abs(mid.line[0][0] - 120.595) < 1e-9);
console.log("PASS travelled part is trimmed");

assert.deepEqual(decodePolyline("_izlhA~rlgdF_{geC~ywl@"), [[-120.2, 38.5], [-120.95, 40.7]]);
console.log("PASS polyline is decoded");

const detour = [[120.59, 15.13], [120.59, 15.142], [120.6, 15.14]]; // north, then east
const options = () => [
  { line: detour, metres: 2430, seconds: 300 },
  { line: road, metres: 2184, seconds: 360 },
];
let calls = [];
let redraws = 0;
const planner = createRoutePlanner({ onRoute: () => redraws++, fetchRoutes: async (...a) => (calls.push(a), options()) });
assert.equal(planner.route("a", road[0], spot, { choices: true }).options.length, 0);
await wait(20);
const first = planner.route("a", road[0], spot, { choices: true });
assert.equal(redraws, 1);
assert.equal(calls[0][2], true);
assert.equal(first.options.length, 2);
assert.equal(first.chosen, 0);
assert.ok(first.metres < first.options[1].metres && Math.abs(first.metres - 2184) < 20 && Math.abs(first.seconds - 360) < 5);
console.log("PASS straight line first, then the choices, shortest chosen");

planner.choose("a", 1);
assert.equal(planner.route("a", road[0], spot).chosen, 1);
planner.choose("a", 9);
assert.equal(planner.route("a", road[0], spot).chosen, 1);
console.log("PASS another route can be chosen");

for (let i = 1; i < 10; i++) planner.route("a", [120.59, 15.13 + i / 1000], spot);
const half = planner.route("a", [120.59, 15.136], spot);
assert.ok(half.seconds > 170 && half.seconds < 240, `time left shrinks, got ${half.seconds}`);
planner.choose("a", 1);
assert.equal(planner.route("a", [120.597, 15.13], spot).chosen, 0);
await wait(1700);
assert.equal(calls.length, 1);
console.log("PASS moving asks for nothing new, and switches to the option really taken");

planner.route("a", [120.593, 15.135], spot);
await wait(20);
assert.equal(calls.length, 2);
planner.route("a", [120.593, 15.135], spot); // road is far from here: must not ask in a loop
await wait(1700);
planner.route("a", [120.593, 15.135], spot);
await wait(20);
assert.equal(calls.length, 2);
console.log("PASS leaving the route asks once, not in a loop");

planner.route("a", road[0], [120.61, 15.15]);
planner.route("b", road[0], [120.61, 15.15]);
await wait(20);
assert.equal(calls.length, 3, "one at a time");
await wait(1600);
assert.equal(calls.length, 4);
console.log("PASS new meeting spot reroutes everyone, one request at a time");

let failures = 0;
const offline = createRoutePlanner({ onRoute() {}, fetchRoutes: async () => { failures++; throw new Error("down"); } });
offline.route("a", road[0], spot);
await wait(1700);
assert.equal(offline.route("a", road[0], spot).options.length, 0);
await wait(20);
assert.equal(failures, 1);
assert.equal(offline.route("n", spot, spot).options.length, 0);
console.log("PASS server down keeps the straight line and does not hammer");

let late;
const left = createRoutePlanner({ onRoute: () => assert.fail("drew after leaving"), fetchRoutes: () => new Promise((r) => (late = r)) });
left.route("a", road[0], spot);
left.clear();
late(options());
await wait(20);
assert.equal(left.route("a", road[0], spot).options.length, 0);
console.log("PASS a route arriving after leaving the room is dropped");
process.exit(0);
