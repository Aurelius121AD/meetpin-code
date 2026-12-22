/** Full version or Simple mode (bigger text, fewer buttons). theme-init.js sets it before the page is drawn. */
const KEY = "meetpin_mode";
const listeners = new Set();

export const isSimple = () => document.documentElement.dataset.mode === "simple";

/** The page to start from in a room: the big buttons, or the map. */
export const homeTab = () => (isSimple() ? "homeView" : "mapView");

export function toggleMode() {
  const mode = isSimple() ? "full" : "simple";
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // storage blocked: it lasts until the page closes
  }
  document.documentElement.dataset.mode = mode;
  listeners.forEach((fn) => fn());
}

export function onModeChange(fn) {
  listeners.add(fn);
}
