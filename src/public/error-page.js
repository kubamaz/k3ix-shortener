(function () {
  var img = document.querySelector(".cat-img");
  var fb = document.getElementById("cat-fb");
  if (!img || !fb) return;

  function showFallback() {
    img.style.display = "none";
    fb.style.display = "block";
  }

  img.addEventListener("error", showFallback);
  if (img.complete && img.naturalWidth === 0) {
    showFallback();
  }
})();
