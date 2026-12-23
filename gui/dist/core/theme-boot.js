// Classic script, loaded before the stylesheets so the first paint already has
// the right colours. Mirrors the last theme choice; core/theme.js corrects it
// from the saved config a moment later.
(function () {
  var root = document.documentElement;
  var choice = null;
  try { choice = localStorage.getItem("cachereaper.theme"); } catch (_) { /* private mode */ }
  var asked = /[?&]theme=(light|dark|system)/.exec(location.search);
  if (asked && !window.__TAURI__) choice = asked[1];
  var dark = choice === "dark" || (choice !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  var agent = navigator.userAgent;
  var platform = /Windows/.test(agent) ? "windows" : /Mac/.test(agent) ? "macos" : "linux";
  root.setAttribute("data-platform", platform);
  root.setAttribute("data-glass", "none");
})();
