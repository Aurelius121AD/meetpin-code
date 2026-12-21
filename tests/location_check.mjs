// Checks browser detection and help steps. Run: node tests/location_check.mjs
import assert from "node:assert/strict";
import { detectBrowser, externalBrowserLink, locationSteps } from "../static/js/location.js";

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const DROID = "Mozilla/5.0 (Linux; Android 15; SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko)";
const cases = [
  ["iPhone Safari", `${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, 5, "ios", "Safari", false],
  ["iPhone Chrome", `${IOS} CriOS/138.0 Mobile/15E148 Safari/604.1`, 5, "ios", "Chrome", false],
  ["iPhone Firefox", `${IOS} FxiOS/140.0 Mobile/15E148 Safari/605.1.15`, 5, "ios", "Firefox", false],
  ["iPhone Edge", `${IOS} Version/18.0 EdgiOS/138.0 Mobile/15E148 Safari/605.1.15`, 5, "ios", "Edge", false],
  ["iPhone Messenger", `${IOS} Mobile/22F76 [FBAN/MessengerForiOS;FBAV/500.0;FBDV/iPhone15,2]`, 5, "ios", null, true],
  ["iPhone Instagram", `${IOS} Mobile/22F76 Instagram 385.0 (iPhone15,2; iOS 18_5)`, 5, "ios", null, true],
  ["iPhone unknown web view", `${IOS} Mobile/15E148`, 5, "ios", null, true],
  ["iPad Safari", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15", 5, "ios", "Safari", false],
  ["Mac Safari", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15", 0, "mac", "Safari", false],
  ["Android Chrome", `${DROID} Chrome/138.0.0.0 Mobile Safari/537.36`, 5, "android", "Chrome", false],
  ["Samsung Internet", `${DROID} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 5, "android", "Samsung Internet", false],
  ["Android Firefox", "Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0", 5, "android", "Firefox", false],
  ["Android Messenger", `${DROID.replace("SM-A556E", "SM-A556E; wv")} Version/4.0 Chrome/138.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/500.0;]`, 5, "android", null, true],
  ["Android TikTok", `${DROID} Version/4.0 Chrome/138.0 Mobile Safari/537.36 musical_ly_2024 BytedanceWebview/d8a21c6`, 5, "android", null, true],
  ["Windows Chrome", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36", 0, "windows", "Chrome", false],
  ["Windows Edge", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0", 0, "windows", "Edge", false],
];

for (const [label, ua, touch, os, name, inApp] of cases) {
  const got = detectBrowser(ua, touch);
  assert.equal(got.os, os, `${label}: os`);
  assert.equal(got.inApp, inApp, `${label}: inApp`);
  if (name) assert.equal(got.name, name, `${label}: name`);
  assert.equal(locationSteps(got).length, 3, `${label}: steps`);
  console.log("PASS", label);
}

const room = "https://meetpin-chi.vercel.app/?room=ABC234";
assert.equal(externalBrowserLink("ios", room), "x-safari-https://meetpin-chi.vercel.app/?room=ABC234");
assert.match(externalBrowserLink("android", room), /^intent:\/\/meetpin-chi\.vercel\.app\/\?room=ABC234#Intent;scheme=https;/);
assert.equal(externalBrowserLink("windows", room), null);
console.log("PASS links out of in-app browsers");
