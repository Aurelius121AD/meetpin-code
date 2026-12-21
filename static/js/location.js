/**
 * Location access across browsers: a GPS watcher that survives weak signal, and
 * the right "how to turn it on" steps for whichever browser the user is in.
 */
const NO_FIX_WARNING_MS = 25000;
const PRECISE_FIX_FRESH_MS = 30000;

/** Browsers inside Messenger, Instagram, TikTok etc., which often block location. */
const IN_APP_PATTERN =
  /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|musical_ly|TikTok|Bytedance|BytedanceWebview|Snapchat|Twitter|Viber|WhatsApp|MicroMessenger|Discord|\bLine\/|; wv\)/i;

export function detectBrowser(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints || 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1); // iPads say "Macintosh"
  const android = /Android/.test(ua);
  const os = ios ? "ios" : android ? "android" : /Macintosh/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : "other";

  const name = /SamsungBrowser/.test(ua)
    ? "Samsung Internet"
    : /EdgiOS|EdgA|Edg\//.test(ua)
    ? "Edge"
    : /FxiOS|Firefox/.test(ua)
    ? "Firefox"
    : /OPR\/|OPT\/|OPiOS/.test(ua)
    ? "Opera"
    : /GSA\//.test(ua)
    ? "Google"
    : /CriOS|Chrome/.test(ua)
    ? "Chrome"
    : /Safari/.test(ua)
    ? "Safari"
    : "your browser";

  // Every real iPhone browser says "Safari" somewhere; a bare web view does not
  const inApp = IN_APP_PATTERN.test(ua) || (ios && !/Safari/.test(ua));
  return { os, name, inApp };
}

/** Steps to allow location, most likely fix first. */
export function locationSteps({ os, name, inApp }) {
  if (inApp) {
    const target = os === "ios" ? "Safari" : "Chrome";
    return [
      `Tap the button below to open this room in ${os === "ios" || os === "android" ? target : "your normal browser"}.`,
      "If nothing happens, tap the ••• or share icon on this screen and choose “Open in browser”.",
      "Join the room there, then turn on Sharing Location and tap Allow.",
    ];
  }
  if (os === "ios" && name === "Safari") {
    return [
      "Tap the icon at the left of Safari’s address bar, then ••• or Website Settings, and set Location to Allow.",
      "Still off? Open iPhone Settings → Privacy & Security → Location Services. Turn it on, then set Safari Websites to While Using the App.",
      "Come back here and tap Refresh page.",
    ];
  }
  if (os === "ios") {
    return [
      `Open iPhone Settings → Privacy & Security → Location Services and turn it on.`,
      `In the same list, tap ${name} and choose While Using the App.`,
      "Come back here and tap Refresh page. When asked, tap Allow.",
    ];
  }
  if (os === "android") {
    return [
      "Swipe down from the top of the screen and turn on Location.",
      `In ${name}, tap the icon at the left of the address bar → Permissions → Location → Allow.`,
      `Still off? Open phone Settings → Apps → ${name} → Permissions → Location → Allow while using the app.`,
    ];
  }
  const system =
    os === "mac"
      ? `Still off? Open System Settings → Privacy & Security → Location Services, and turn on ${name}.`
      : os === "windows"
      ? "Still off? Open Windows Settings → Privacy & security → Location. Turn on Location services and app access."
      : "Still off? Check that location is turned on in your device’s settings.";
  return ["Click the icon at the left of the address bar and set Location to Allow.", system, "Come back here and click Refresh page."];
}

/** Link that leaves an in-app browser for the phone's real one, or null if there is none. */
export function externalBrowserLink(os, href) {
  const url = new URL(href);
  if (url.protocol !== "https:") return null;
  const rest = `${url.host}${url.pathname}${url.search}`;
  if (os === "ios") return `x-safari-https://${rest}`;
  if (os === "android") return `intent://${rest}#Intent;scheme=https;action=android.intent.action.VIEW;end`;
  return null;
}

/** True only if location was already allowed, so asking again shows no prompt. */
export async function isLocationAlreadyAllowed() {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    return false; // older browsers cannot tell: treat as "not yet"
  }
}

/**
 * Watches the GPS until the returned function is called.
 * onDenied: the user or device refused, and watching has stopped.
 * onTrouble: no position yet. Watching continues, and onFix may still come.
 */
export function watchLocation({ onFix, onDenied, onTrouble }) {
  const watchIds = [];
  let stopped = false;
  let hasFix = false;
  let warned = false;
  let coarseStarted = false;
  let lastPreciseAt = 0;

  const stop = () => {
    stopped = true;
    clearTimeout(warningTimer);
    watchIds.forEach((id) => navigator.geolocation.clearWatch(id));
  };

  const warn = () => {
    if (stopped || hasFix || warned) return;
    warned = true;
    onTrouble();
  };

  const watch = (precise) => {
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        if (stopped) return;
        if (precise) lastPreciseAt = Date.now();
        else if (Date.now() - lastPreciseAt < PRECISE_FIX_FRESH_MS) return; // GPS beats Wi-Fi estimates
        hasFix = true;
        onFix(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        if (stopped) return;
        if (err.code === 1) {
          stop();
          onDenied();
          return;
        }
        // Timeout or no signal: the watch keeps running, so add a Wi-Fi/cell one beside it
        if (precise && !coarseStarted) {
          coarseStarted = true;
          watch(false);
        } else if (!precise) {
          warn();
        }
      },
      precise
        ? { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
        : { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 }
    );
    watchIds.push(id);
    if (stopped) navigator.geolocation.clearWatch(id);
  };

  // Some in-app browsers never answer at all, so do not wait forever
  const warningTimer = setTimeout(warn, NO_FIX_WARNING_MS);
  watch(true);
  return stop;
}
