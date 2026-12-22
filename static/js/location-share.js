/** Sharing my location with the room, finding me on my own map, and help when the browser says no. */
import { MEETPIN_CONFIG } from "./config.js?v=22";
import { detectBrowser, externalBrowserLink, locationSteps, watchLocation } from "./location.js?v=22";
import { flyTo, showMyDot } from "./map-view.js?v=22";
import { updateMember } from "./room-service.js?v=22";
import { $, setText, showToast, state } from "./room-state.js?v=22";

const LABEL = { off: "Share my location", finding: "Finding your location…", on: "Sharing my location" };
let stopWatching = null;
let retry = startSharing;
let onFirstFix = () => {};
let onStatus = () => {};

function setStatus(status) {
  state.isSharing = status !== "off";
  document.querySelectorAll(".js-share").forEach((input) => (input.checked = state.isSharing));
  setText("share", LABEL[status]);
  $("roomApp").classList.toggle("is-sharing", status === "on");
  onStatus();
}

export function startSharing() {
  if (!state.roomCode) return;
  if (!("geolocation" in navigator)) {
    setStatus("off");
    return openHelp("denied", startSharing);
  }
  stopWatching?.();
  setStatus("finding");
  let lastSent = 0; // send the first position right away
  let found = false;

  stopWatching = watchLocation({
    onFix: (lat, lng) => {
      showMyDot(lat, lng);
      if (!found) {
        found = true;
        setStatus("on");
        closeHelp();
        onFirstFix(lat, lng);
      }
      const now = Date.now();
      if (now - lastSent < MEETPIN_CONFIG.gpsUpdateIntervalMs) return;
      lastSent = now;
      updateMember(state.roomCode, state.myPeerId, { sharing: true, lat, lng }).catch((err) =>
        console.warn("Could not send location:", err)
      );
    },
    onDenied: () => {
      stopSharing();
      openHelp("denied", startSharing);
    },
    onTrouble: () => openHelp("trouble", startSharing),
  });
}

/** Stops the GPS without telling the room, for when I am leaving it anyway. */
export function endSharing() {
  stopWatching?.();
  stopWatching = null;
  closeHelp();
  setStatus("off");
}

export function stopSharing() {
  endSharing();
  updateMember(state.roomCode, state.myPeerId, { sharing: false, lat: null, lng: null }).catch((err) => {
    console.warn("Could not stop sharing:", err);
    showToast("No connection. Your last location may still show.");
  });
}

/** Shows me on my own map only. Never starts sharing. */
export function findMe() {
  if (state.isSharing && state.myCoords) return flyTo(state.myCoords.lng, state.myCoords.lat);
  if (!("geolocation" in navigator)) return openHelp("denied", findMe);
  const show = ({ coords }) => {
    showMyDot(coords.latitude, coords.longitude);
    flyTo(coords.longitude, coords.latitude, { zoom: 16 });
  };
  const fail = (err) => openHelp(err.code === 1 ? "denied" : "trouble", findMe);
  navigator.geolocation.getCurrentPosition(
    show,
    (err) => {
      if (err.code === 1) return fail(err);
      // Weak GPS: a Wi-Fi or cell estimate is still useful
      navigator.geolocation.getCurrentPosition(show, fail, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
  );
}

/** reason: "denied" (refused) or "trouble" (allowed, but no position yet). */
function openHelp(reason, retryWith) {
  retry = retryWith;
  const browser = detectBrowser();
  const outside = browser.inApp ? externalBrowserLink(browser.os, window.location.href) : null;
  const name = browser.name === "your browser" ? "Your browser" : browser.name;

  $("locHelpTitle").textContent = reason === "denied" ? "Location is blocked" : "Still finding you…";
  $("locHelpIntro").textContent = browser.inApp
    ? "You opened MeetPin inside another app, and its built-in browser is not giving us your location."
    : reason === "denied"
    ? `${name} is not allowing MeetPin to see your location. Here is how to turn it on:`
    : "Your device has not found its position yet. Moving near a window or outdoors helps. If it takes long, check these:";
  $("locHelpSteps").replaceChildren(
    ...locationSteps(browser).map((step) => {
      const li = document.createElement("li");
      li.textContent = step;
      return li;
    })
  );
  $("locHelpOpenLink").classList.toggle("hidden", !outside);
  if (outside) {
    $("locHelpOpenLink").href = outside;
    $("locHelpOpenLink").textContent = `Open in ${browser.os === "ios" ? "Safari" : "browser"}`;
  }
  $("locHelpCopyBtn").classList.toggle("hidden", !browser.inApp);
  $("locHelpReloadBtn").classList.toggle("hidden", browser.inApp);
  $("locationHelp").classList.remove("hidden");
}

function closeHelp() {
  $("locationHelp").classList.add("hidden");
}

export function bindSharing({ firstFix, status }) {
  onFirstFix = firstFix;
  onStatus = status;
  document.querySelectorAll(".js-share").forEach((input) =>
    input.addEventListener("change", () => (input.checked ? startSharing() : stopSharing()))
  );
  $("locHelpCloseBtn").addEventListener("click", closeHelp);
  $("locHelpRetryBtn").addEventListener("click", () => {
    closeHelp();
    retry();
  });
  $("locHelpReloadBtn").addEventListener("click", () => window.location.reload());
  $("locHelpCopyBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Room link copied. Paste it in your browser.");
    } catch {
      showToast(`Open your browser and join room ${state.roomCode}`);
    }
  });
}
