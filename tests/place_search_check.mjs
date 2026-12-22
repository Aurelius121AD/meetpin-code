// Checks which places fit what is typed and that they come nearest first. Run: node tests/place_search_check.mjs
import assert from "node:assert/strict";
import { distanceLabel, fit, metresApart, pickPlaces, plain } from "../static/js/place-match.js";

const me = { lng: 120.589, lat: 15.134 };
const at = (title, km, from = "near", more = {}) => ({ title, name: plain(title), lng: me.lng, lat: me.lat + km / 111.32, from, ...more });
const titles = (list) => list.map((p) => p.title);

assert.equal(plain("McDonald's  Café (Dau)"), "mcdonalds cafe dau");
assert.equal(plain("Biñan"), "binan");
assert.deepEqual([fit("sm", "sm"), fit("sm", "sm city clark"), fit("sm", "smart load"), fit("sm", "bismarck")], [3, 2, 1, 0]);
assert.equal(fit("7eleven", plain("7-Eleven")), 1);
console.log("PASS names match however they are typed");

const places = [at("Jollibee Dau", 5), at("Jollibee", 0.4), at("J&T Express", 0.2), at("Jollibee", 2), at("Mang Jose", 1)];
assert.deepEqual(titles(pickPlaces("j", places, me)), ["J&T Express", "Jollibee", "Mang Jose", "Jollibee", "Jollibee Dau"]);
assert.deepEqual(titles(pickPlaces("jol", places, me)), ["Jollibee", "Jollibee", "Jollibee Dau"]);
console.log("PASS one letter is enough, nearest first");

const shops = Array.from({ length: 30 }, (_, i) => at(`Smart Load ${i}`, 0.1 + i / 50));
const sm = pickPlaces("sm", [...shops, at("SM City Clark", 6)], me);
assert.equal(sm.length, 10);
assert.equal(sm.at(-1).title, "SM City Clark");
assert.ok(sm.every((p, i) => !i || p.metres >= sm[i - 1].metres));
const banks = Array.from({ length: 30 }, (_, i) => at(`Manila Bank ${i}`, 0.1 + i / 50));
assert.equal(pickPlaces("manila", [...banks, at("Manila", 80, "online")], me).at(-1).title, "Manila");
console.log("PASS a whole word or full name far away is not pushed out by close ones");

const twins = pickPlaces("jollibee", [at("Jollibee", 0.4), at("Jollibee", 0.45, "online", { subtitle: "Miranda St" }), at("Jollibee", 0.7)], me);
assert.deepEqual(twins.map((p) => p.subtitle), ["Miranda St", undefined]);
console.log("PASS the same place from two sources is shown once");

const areaOf = (p) => (p.metres > 1 || p.lat > me.lat + 0.02 ? "dau" : "santo rosario");
assert.equal(pickPlaces("jollibee dau", [at("Jollibee", 0.4), at("Jollibee", 5)], me, { areaOf }).length, 1);
assert.deepEqual(pickPlaces("  ?! ", places, me), []);
assert.deepEqual([distanceLabel(3), distanceLabel(444), distanceLabel(1240), distanceLabel(120_400)], ["10 m", "440 m", "1.2 km", "120 km"]);
assert.ok(Math.abs(metresApart(me, { lng: 120.599, lat: 15.134 }) - 1075) < 5);
console.log("PASS area names, empty searches and distances");
