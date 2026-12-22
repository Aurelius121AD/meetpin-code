/** Light and dark mode. Follows the phone's setting until the user picks one. */
const KEY = "meetpin_theme";
const BAR_COLOR = { light: "#ffffff", dark: "#0c1416" };
const listeners = new Set();

export function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function apply(theme) {
  if (theme !== currentTheme()) {
    document.documentElement.dataset.theme = theme;
    listeners.forEach((fn) => fn(theme));
  }
  document.querySelector('meta[name="theme-color"]').content = BAR_COLOR[theme];
}

function savedTheme() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function toggleTheme() {
  const theme = currentTheme() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // storage blocked: it lasts until the page closes
  }
  apply(theme);
}

export function onThemeChange(fn) {
  listeners.add(fn);
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  if (!savedTheme()) apply(e.matches ? "dark" : "light");
});
apply(currentTheme());
