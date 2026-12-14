const ICON_COPY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const ICON_QR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h3"/></svg>`;

const state = {
  me: null,
  links: [],
  adminLinks: [],
  invites: [],
  users: [],
  selectedTtl: "",
  activeView: "shortener",
  moderateTarget: null,
};

function esc(val) {
  return String(val ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Błąd (${res.status})`);
  }
  return data;
}

// Motyw
function initTheme() {
  const btn = document.getElementById("theme-toggle");
  function syncLabel() {
    const cur = document.documentElement.getAttribute("data-theme");
    btn.textContent = cur === "dark" ? "Jasny" : "Ciemny";
  }
  syncLabel();
  btn.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem("k3ix_theme", next);
    document.documentElement.setAttribute("data-theme", next);
    syncLabel();
  });
}

function formatStatusBadge(link) {
  if (link.isDisabled) {
    return `<span class="badge badge-danger">${link.disabledStatus === 451 ? "Zablokowany (451)" : "Wyłączony (410)"}</span>`;
  }
  if (link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now()) {
    return `<span class="badge badge-warn">Wygasł (410)</span>`;
  }
  if (link.maxClicks !== null && link.clickCount >= link.maxClicks) {
    return `<span class="badge badge-warn">Wyczerpany (410)</span>`;
  }
  if (link.expiresAt) {
    const dt = new Date(link.expiresAt).toLocaleDateString("pl-PL");
    return `<span class="badge badge-ok">Do ${dt}</span>`;
  }
  return `<span class="badge badge-ok">Aktywny</span>`;
}

function copyText(text, btn) {
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  const original = btn.innerHTML;
  btn.textContent = "Skopiowano";
  setTimeout(() => { btn.innerHTML = original; }, 1200);
}

function closeModals() {
  document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.remove("open"));
}

async function openQrModal(link) {
  document.getElementById("qr-url-label").textContent = link.shortUrl;
  const container = document.getElementById("qr-container");
  container.innerHTML = `<img src="/_api/links/${link.id}/qr?format=svg" alt="Kod QR dla ${esc(link.slug)}" />`;
  document.getElementById("qr-dl-svg").href = `/_api/links/${link.id}/qr?format=svg&download=1`;
  document.getElementById("qr-dl-png").href = `/_api/links/${link.id}/qr?format=png&download=1`;
  document.getElementById("modal-qr").classList.add("open");
}

async function openStatsModal(link) {
  document.getElementById("stats-summary").textContent = "Ładowanie...";
  document.getElementById("stats-tbody").innerHTML = "";
  document.getElementById("modal-stats").classList.add("open");
  try {
    const data = await api(`/_api/links/${link.id}/stats`);
    document.getElementById("stats-summary").textContent = `${data.link.shortUrl} (${data.link.clickCount} kliknięć)`;
    if (data.events.length === 0) {
      document.getElementById("stats-tbody").innerHTML = `<tr><td colspan="3" class="field-hint">Brak zarejestrowanych kliknięć.</td></tr>`;
      return;
    }
    document.getElementById("stats-tbody").innerHTML = data.events
      .map((ev) => {
        const dt = new Date(ev.clickedAt).toLocaleString("pl-PL");
        return `<tr><td class="mono">${esc(dt)}</td><td>${esc(ev.referrer)}</td><td>${esc(ev.deviceType)}</td></tr>`;
      })
      .join("");
  } catch (err) {
    document.getElementById("stats-summary").textContent = err.message;
  }
}

function openEditModal(link) {
  document.getElementById("edit-link-id").value = link.id;
  document.getElementById("edit-slug-ro").value = link.shortUrl;
  document.getElementById("edit-url").value = link.targetUrl;
  document.getElementById("edit-max-clicks").value = link.maxClicks !== null ? String(link.maxClicks) : "";
  document.getElementById("edit-status").value = link.isDisabled ? String(link.disabledStatus) : "active";
  document.getElementById("edit-opt-451").style.display = state.me?.user?.role === "admin" ? "" : "none";
  document.getElementById("edit-error").style.display = "none";
  document.getElementById("modal-edit").classList.add("open");
}

function renderLinksTable(links, tbodyEl, wrapEl, stateEl, isAdminTable) {
  if (links.length === 0) {
    wrapEl.style.display = "none";
    stateEl.style.display = "block";
    stateEl.innerHTML = "<strong>Brak linków</strong>Utwórz pierwszy link powyżej.";
    return;
  }
  wrapEl.style.display = "block";
  stateEl.style.display = "none";
  tbodyEl.innerHTML = "";

  for (const link of links) {
    const tr = document.createElement("tr");
    const secondCol = isAdminTable
      ? `<td><span class="badge badge-neutral">${esc(link.ownerLabel)}</span></td>`
      : `<td class="url-cell">${esc(link.targetUrl)}</td>`;

    const clicksText = link.maxClicks !== null ? `${link.clickCount} / ${link.maxClicks}` : String(link.clickCount);
    tr.innerHTML = `
      <td class="mono">${esc(link.shortUrl.replace("https://", ""))}</td>
      ${secondCol}
      <td class="mono">${clicksText}</td>
      <td>${formatStatusBadge(link)}</td>
      <td class="row-actions">
        <button type="button" class="btn btn-sm" data-act="copy">${ICON_COPY} Kopiuj</button>
        <button type="button" class="btn btn-sm" data-act="qr">${ICON_QR} QR</button>
        <button type="button" class="btn btn-sm" data-act="stats">Statystyki</button>
        <button type="button" class="btn btn-sm" data-act="edit">Edytuj</button>
        ${isAdminTable ? `<button type="button" class="btn btn-sm btn-danger" data-act="toggle">${link.isDisabled ? "Włącz" : "Wyłącz"}</button>` : ""}
      </td>
    `;

    tr.querySelector('[data-act="copy"]').onclick = (e) => copyText(link.shortUrl, e.currentTarget);
    tr.querySelector('[data-act="qr"]').onclick = () => openQrModal(link);
    tr.querySelector('[data-act="stats"]').onclick = () => openStatsModal(link);
    tr.querySelector('[data-act="edit"]').onclick = () => openEditModal(link);
    const toggleBtn = tr.querySelector('[data-act="toggle"]');
    if (toggleBtn) {
      toggleBtn.onclick = async () => {
        await api(`/_api/links/${link.id}`, {
          method: "PATCH",
          body: JSON.stringify({ isDisabled: !link.isDisabled }),
        });
        await loadAdminData();
      };
    }

    tbodyEl.appendChild(tr);
  }
}

async function loadMyLinks() {
  const wrap = document.getElementById("links-table-wrap");
  const stateEl = document.getElementById("links-state");
  try {
    const data = await api("/_api/links?scope=own");
    state.links = data.links;
    filterAndRenderMyLinks();
  } catch (err) {
    wrap.style.display = "none";
    stateEl.style.display = "block";
    stateEl.innerHTML = `<strong>Błąd</strong>${esc(err.message)}`;
  }
}

function filterAndRenderMyLinks() {
  const q = document.getElementById("links-search").value.trim().toLowerCase();
  const filtered = q
    ? state.links.filter((l) => l.slug.toLowerCase().includes(q) || l.targetUrl.toLowerCase().includes(q))
    : state.links;
  renderLinksTable(
    filtered,
    document.getElementById("links-tbody"),
    document.getElementById("links-table-wrap"),
    document.getElementById("links-state"),
    false
  );
}

async function loadAdminData() {
  const [linksData, invitesData, usersData] = await Promise.all([
    api("/_api/links?scope=all"),
    api("/_api/admin/invites"),
    api("/_api/admin/users"),
  ]);
  state.adminLinks = linksData.links;
  state.invites = invitesData.invites;
  state.users = usersData.users;

  filterAndRenderAdminLinks();
  renderInvites();
  renderUsers();
}

function filterAndRenderAdminLinks() {
  const q = document.getElementById("admin-links-search").value.trim().toLowerCase();
  const filtered = q
    ? state.adminLinks.filter(
        (l) =>
          l.slug.toLowerCase().includes(q) ||
          l.targetUrl.toLowerCase().includes(q) ||
          l.ownerLabel.toLowerCase().includes(q)
      )
    : state.adminLinks;
  renderLinksTable(
    filtered,
    document.getElementById("admin-links-tbody"),
    document.getElementById("admin-links-wrap"),
    document.getElementById("admin-links-state"),
    true
  );
}

function renderInvites() {
  const tbody = document.getElementById("adm-invites-tbody");
  tbody.innerHTML = "";
  const statusMap = {
    pending: `<span class="badge badge-warn">Oczekujące</span>`,
    accepted: `<span class="badge badge-ok">Zaakceptowane</span>`,
    expired: `<span class="badge badge-danger">Wygasłe</span>`,
    revoked: `<span class="badge badge-neutral">Anulowane</span>`,
  };

  for (const inv of state.invites) {
    const tr = document.createElement("tr");
    const exp = new Date(inv.expiresAt).toLocaleDateString("pl-PL");
    tr.innerHTML = `
      <td class="mono">${esc(inv.email)}</td>
      <td>${esc(inv.note || "")}</td>
      <td>${statusMap[inv.status] || inv.status}</td>
      <td class="mono">${esc(exp)}</td>
      <td class="row-actions"></td>
    `;
    const actionsTd = tr.querySelector(".row-actions");
    if (inv.status !== "accepted") {
      const resendBtn = document.createElement("button");
      resendBtn.type = "button";
      resendBtn.className = "btn btn-sm";
      resendBtn.textContent = "Ponów";
      resendBtn.onclick = async () => {
        await api(`/_api/admin/invites/${inv.id}/resend`, { method: "POST" });
        await loadAdminData();
      };
      actionsTd.appendChild(resendBtn);
    }
    if (inv.status === "pending") {
      const revBtn = document.createElement("button");
      revBtn.type = "button";
      revBtn.className = "btn btn-sm btn-danger";
      revBtn.textContent = "Anuluj";
      revBtn.onclick = async () => {
        await api(`/_api/admin/invites/${inv.id}`, { method: "DELETE" });
        await loadAdminData();
      };
      actionsTd.appendChild(revBtn);
    }
    tbody.appendChild(tr);
  }
}

function renderUsers() {
  const tbody = document.getElementById("adm-users-tbody");
  tbody.innerHTML = "";
  for (const u of state.users) {
    const tr = document.createElement("tr");
    const statusBadge = u.isActive
      ? `<span class="badge badge-ok">Aktywne</span>`
      : `<span class="badge badge-danger">Zablokowane</span>`;
    tr.innerHTML = `
      <td class="mono">${esc(u.username)}</td>
      <td class="mono">${esc(u.email)}</td>
      <td class="mono">${u.linkCount}</td>
      <td>${statusBadge}</td>
      <td class="row-actions"></td>
    `;
    const actionsTd = tr.querySelector(".row-actions");
    if (u.id !== state.me.user.id) {
      if (u.isActive) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-sm";
        b.textContent = "Zablokuj";
        b.onclick = () => openModerateModal(u, "block");
        actionsTd.appendChild(b);
      } else {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-sm";
        b.textContent = "Odblokuj";
        b.onclick = async () => {
          await api(`/_api/admin/users/${u.id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ isActive: true }),
          });
          await loadAdminData();
        };
        actionsTd.appendChild(b);
      }
      const d = document.createElement("button");
      d.type = "button";
      d.className = "btn btn-sm btn-danger";
      d.textContent = "Usuń";
      d.onclick = () => openModerateModal(u, "delete");
      actionsTd.appendChild(d);
    } else {
      actionsTd.innerHTML = `<span class="field-hint">Admin</span>`;
    }
    tbody.appendChild(tr);
  }
}

function openModerateModal(user, mode) {
  state.moderateTarget = { user, mode };
  document.getElementById("modal-mod-title").textContent =
    mode === "block" ? `Zablokuj konto: ${user.username}` : `Usuń konto: ${user.username}`;
  document.getElementById("mod-desc").textContent =
    mode === "block"
      ? "Użytkownik zostanie natychmiast wylogowany."
      : "Trwałe usunięcie konta z bazy danych.";
  document.getElementById("mod-block-options").style.display = mode === "block" ? "flex" : "none";
  document.getElementById("mod-delete-options").style.display = mode === "delete" ? "block" : "none";
  document.getElementById("mod-block-reason").value = "";
  document.getElementById("modal-moderate").classList.add("open");
}

function showView(viewName) {
  state.activeView = viewName;
  document.getElementById("boot-loading").style.display = "none";
  document.getElementById("view-shortener").style.display = viewName === "shortener" ? "block" : "none";
  document.getElementById("view-login").style.display = viewName === "login" ? "block" : "none";
  document.getElementById("view-admin").style.display = viewName === "admin" ? "block" : "none";

  const navLinks = document.getElementById("nav-my-links");
  const navAdmin = document.getElementById("nav-admin");
  navLinks.classList.toggle("active", viewName === "shortener");
  navAdmin.classList.toggle("active", viewName === "admin");
}

async function bootstrap() {
  initTheme();
  const me = await api("/_api/me");
  state.me = me;

  const badge = document.getElementById("context-badge");
  const topNav = document.getElementById("topbar-nav");
  const navAdmin = document.getElementById("nav-admin");
  const authBtn = document.getElementById("header-auth-btn");

  if (me.user) {
    badge.textContent = me.user.username;
    topNav.style.display = "flex";
    navAdmin.style.display = me.user.role === "admin" ? "inline-flex" : "none";
    authBtn.style.display = "inline-flex";
    authBtn.textContent = "Wyloguj";
    authBtn.onclick = async () => {
      await api("/_api/auth/logout", { method: "POST" });
      window.location.href = "/";
    };

    document.getElementById("links-table-title").textContent = "Moje linki";
    if (window.location.pathname === "/_admin" && me.user.role === "admin") {
      showView("admin");
      await loadAdminData();
    } else {
      showView("shortener");
      await loadMyLinks();
    }
  } else if (me.canCreateAnonymously) {
    badge.textContent = me.clientIp || "LAN";
    topNav.style.display = "none";
    authBtn.style.display = "inline-flex";
    authBtn.textContent = "Zaloguj się";
    authBtn.onclick = () => showView("login");
    document.getElementById("links-table-title").textContent = `Linki z tego urządzenia (${me.clientIp})`;
    showView("shortener");
    await loadMyLinks();
  } else {
    badge.textContent = "Public";
    topNav.style.display = "none";
    authBtn.style.display = "none";
    showView("login");
  }
}

// Event listeners
document.getElementById("nav-my-links").addEventListener("click", async () => {
  showView("shortener");
  await loadMyLinks();
});

document.getElementById("nav-admin").addEventListener("click", async () => {
  showView("admin");
  await loadAdminData();
});

document.querySelectorAll("#ttl-presets .preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#ttl-presets .preset-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.selectedTtl = btn.dataset.ttl || "";
    document.getElementById("custom-date-wrap").style.display = state.selectedTtl === "custom" ? "flex" : "none";
  });
});

document.getElementById("create-link-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.getElementById("create-error");
  errEl.style.display = "none";

  const payload = {
    targetUrl: document.getElementById("create-url").value.trim(),
    customSlug: document.getElementById("create-slug").value.trim() || undefined,
    maxClicks: document.getElementById("create-max-clicks").value || undefined,
  };
  if (state.selectedTtl === "custom") {
    payload.expiresAt = document.getElementById("create-custom-date").value;
  } else if (state.selectedTtl) {
    payload.expiresPreset = state.selectedTtl;
  }

  try {
    const data = await api("/_api/links", { method: "POST", body: JSON.stringify(payload) });
    const link = data.link;
    document.getElementById("result-url").textContent = link.shortUrl;
    document.getElementById("result-meta").textContent = link.expiresAt
      ? `Wygasa: ${new Date(link.expiresAt).toLocaleString("pl-PL")}`
      : "Bezterminowy";
    document.getElementById("result-copy-btn").onclick = (ev) => copyText(link.shortUrl, ev.currentTarget);
    document.getElementById("result-qr-btn").onclick = () => openQrModal(link);
    document.getElementById("create-result").style.display = "flex";
    document.getElementById("create-link-form").reset();
    await loadMyLinks();
  } catch (err) {
    errEl.style.display = "block";
    errEl.textContent = err.message;
  }
});

document.getElementById("links-search").addEventListener("input", filterAndRenderMyLinks);
document.getElementById("admin-links-search").addEventListener("input", filterAndRenderAdminLinks);

document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.getElementById("login-error");
  errEl.style.display = "none";
  try {
    await api("/_api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: document.getElementById("login-id").value.trim(),
        password: document.getElementById("login-pass").value,
      }),
    });
    window.location.href = "/";
  } catch (err) {
    errEl.style.display = "block";
    errEl.textContent = err.message;
  }
});

document.getElementById("show-forgot-btn").onclick = () => {
  document.getElementById("login-card").style.display = "none";
  document.getElementById("forgot-card").style.display = "block";
};
document.getElementById("back-login-btn").onclick = () => {
  document.getElementById("forgot-card").style.display = "none";
  document.getElementById("login-card").style.display = "block";
};

document.getElementById("forgot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fb = document.getElementById("forgot-feedback");
  fb.style.display = "none";
  try {
    const res = await api("/_api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: document.getElementById("forgot-email").value.trim() }),
    });
    fb.className = "alert alert-ok";
    fb.style.display = "block";
    fb.textContent = res.message;
  } catch (err) {
    fb.className = "alert alert-danger";
    fb.style.display = "block";
    fb.textContent = err.message;
  }
});

document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-admin-tab]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".admin-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById("admin-tab-" + btn.dataset.adminTab).classList.add("active");
  });
});

document.getElementById("invite-create-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fb = document.getElementById("adm-invite-feedback");
  fb.style.display = "none";
  try {
    await api("/_api/admin/invites", {
      method: "POST",
      body: JSON.stringify({
        email: document.getElementById("adm-invite-email").value.trim(),
        note: document.getElementById("adm-invite-note").value.trim() || undefined,
      }),
    });
    fb.className = "alert alert-ok";
    fb.style.display = "block";
    fb.textContent = "Zaproszenie wysłane przez Resend.";
    document.getElementById("invite-create-form").reset();
    await loadAdminData();
  } catch (err) {
    fb.className = "alert alert-danger";
    fb.style.display = "block";
    fb.textContent = err.message;
  }
});

document.getElementById("edit-link-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.getElementById("edit-error");
  errEl.style.display = "none";
  const id = document.getElementById("edit-link-id").value;
  const statusVal = document.getElementById("edit-status").value;
  const maxRaw = document.getElementById("edit-max-clicks").value;

  const body = {
    targetUrl: document.getElementById("edit-url").value.trim(),
    maxClicks: maxRaw ? Number(maxRaw) : null,
    isDisabled: statusVal !== "active",
  };
  if (statusVal === "410" || statusVal === "451") {
    body.disabledStatus = Number(statusVal);
  }

  try {
    await api(`/_api/links/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    closeModals();
    if (state.activeView === "admin") await loadAdminData();
    else await loadMyLinks();
  } catch (err) {
    errEl.style.display = "block";
    errEl.textContent = err.message;
  }
});

document.getElementById("edit-delete-btn").addEventListener("click", async () => {
  const id = document.getElementById("edit-link-id").value;
  await api(`/_api/links/${id}`, { method: "DELETE" });
  closeModals();
  if (state.activeView === "admin") await loadAdminData();
  else await loadMyLinks();
});

document.getElementById("mod-confirm-btn").addEventListener("click", async () => {
  if (!state.moderateTarget) return;
  const { user, mode } = state.moderateTarget;
  if (mode === "block") {
    const selected = document.querySelector('input[name="mod-link-action"]:checked')?.value || "keep";
    const reason = document.getElementById("mod-block-reason").value.trim() || undefined;
    await api(`/_api/admin/users/${user.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ isActive: false, linkAction: selected, reason }),
    });
  } else {
    const deleteLinks = document.getElementById("mod-delete-links-cb").checked;
    await api(`/_api/admin/users/${user.id}?deleteLinks=${deleteLinks}`, { method: "DELETE" });
  }
  closeModals();
  await loadAdminData();
});

document.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", closeModals));
document.querySelectorAll(".modal-backdrop").forEach((m) => {
  m.addEventListener("click", (e) => { if (e.target === m) closeModals(); });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModals();
});

bootstrap().catch((err) => {
  document.getElementById("boot-loading").innerHTML = `<strong>Błąd</strong>${esc(err.message)}`;
});
