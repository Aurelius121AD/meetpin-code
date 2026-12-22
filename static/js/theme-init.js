// Runs before the page is drawn, so dark mode never flashes white first.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("meetpin_theme");
  } catch (e) {
    // storage blocked: follow the phone's setting
  }
  var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
