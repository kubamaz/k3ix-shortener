(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("k3ix_theme");
  } catch (e) {}
  var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", saved || (dark ? "dark" : "light"));
})();
