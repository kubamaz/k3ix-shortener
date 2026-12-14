const token = window.location.pathname.split("/").pop();
const loadingEl = document.getElementById("invite-loading");
const invalidEl = document.getElementById("invite-invalid");
const cardEl = document.getElementById("invite-card");
const errEl = document.getElementById("invite-error");

fetch("/_api/auth/invite/" + encodeURIComponent(token))
  .then(async (res) => {
    loadingEl.style.display = "none";
    if (!res.ok) {
      invalidEl.style.display = "block";
      return;
    }
    const data = await res.json();
    document.getElementById("invite-email").value = data.email;
    cardEl.style.display = "block";
  })
  .catch(() => {
    loadingEl.style.display = "none";
    invalidEl.style.display = "block";
  });

document.getElementById("invite-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.style.display = "none";

  const username = document.getElementById("invite-username").value.trim();
  const password = document.getElementById("invite-pass1").value;
  const confirmPassword = document.getElementById("invite-pass2").value;

  if (password !== confirmPassword) {
    errEl.style.display = "block";
    errEl.textContent = "Wpisane hasła nie są identyczne.";
    return;
  }

  const res = await fetch("/_api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, username, password, confirmPassword }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    errEl.style.display = "block";
    errEl.textContent = data.message || "Nie udało się utworzyć konta.";
    return;
  }

  window.location.href = "/";
});
