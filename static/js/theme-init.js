// Runs before the page is drawn, so neither dark mode nor Simple mode flashes the other look first.
(function () {
  var root = document.documentElement;
  // A Simple mode invite link turns it on by itself, and this device keeps it
  var simple = new URLSearchParams(window.location.search).get("simple") === "1";
  var saved = null;
  try {
    if (simple) localStorage.setItem("meetpin_mode", "simple");
    else simple = localStorage.getItem("meetpin_mode") === "simple";
    saved = localStorage.getItem("meetpin_theme");
  } catch (e) {
    // storage blocked: follow the link and the phone's setting
  }
  var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.mode = simple ? "simple" : "full";
})();
