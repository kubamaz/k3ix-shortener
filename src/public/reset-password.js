const token = window.location.pathname.split("/").pop();
const fbEl = document.getElementById("reset-feedback");

document.getElementById("reset-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  fbEl.style.display = "none";

  const password = document.getElementById("reset-pass1").value;
  const confirmPassword = document.getElementById("reset-pass2").value;

  if (password !== confirmPassword) {
    fbEl.className = "alert alert-danger";
    fbEl.style.display = "block";
    fbEl.textContent = "Wpisane hasła nie są identyczne.";
    return;
  }

  const res = await fetch("/_api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password, confirmPassword }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    fbEl.className = "alert alert-danger";
    fbEl.style.display = "block";
    fbEl.textContent = data.message || "Link wygasł lub jest nieprawidłowy.";
    return;
  }

  fbEl.className = "alert alert-ok";
  fbEl.style.display = "block";
  fbEl.textContent = "Hasło zmienione. Przekierowanie do logowania...";
  setTimeout(() => {
    window.location.href = "/";
  }, 1200);
});
