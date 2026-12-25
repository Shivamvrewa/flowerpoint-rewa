const els = {
  loginSection: document.getElementById("loginSection"),
  dashboardSection: document.getElementById("dashboardSection"),
  loginForm: document.getElementById("loginForm"),
  adminPassword: document.getElementById("adminPassword"),
  loginError: document.getElementById("loginError"),
  logoutBtn: document.getElementById("logoutBtn"),
  refreshOrdersBtn: document.getElementById("refreshOrdersBtn"),
  statusFilters: document.getElementById("statusFilters"),
  ordersSummary: document.getElementById("ordersSummary"),
  ordersList: document.getElementById("ordersList")
};

let cachedOrders = [];
let cachedStatuses = ["Confirmed", "Preparing", "Out for Delivery", "Delivered", "Cancelled"];
let activeStatusFilter = "All";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatINR(n) {
  return `₹${Number(n || 0).toLocaleString("en-IN")}`;
}

async function checkSession() {
  const res = await fetch("/api/admin/session");
  const data = await res.json();
  if (data.authenticated) {
    showDashboard();
  } else {
    showLogin();
  }
}

function showLogin() {
  els.loginSection.hidden = false;
  els.dashboardSection.hidden = true;
  els.logoutBtn.hidden = true;
}

async function showDashboard() {
  els.loginSection.hidden = true;
  els.dashboardSection.hidden = false;
  els.logoutBtn.hidden = false;
  await loadOrders();
}

async function loadOrders() {
  const res = await fetch("/api/admin/orders");
  if (res.status === 401) {
    showLogin();
    return;
  }
  const data = await res.json();
  cachedOrders = data.orders || [];
  cachedStatuses = data.statuses || cachedStatuses;
  renderOrders();
}

function renderOrders() {
  const filtered =
    activeStatusFilter === "All"
      ? cachedOrders
      : cachedOrders.filter((o) => (o.orderStatus || "Confirmed") === activeStatusFilter);

  const revenue = cachedOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
  els.ordersSummary.textContent = `${cachedOrders.length} received order(s) • Total Value: ${formatINR(revenue)}`;

  if (filtered.length === 0) {
    els.ordersList.innerHTML = `<div class="order-card">No orders in "${escapeHtml(activeStatusFilter)}" status.</div>`;
    return;
  }

  const orders = filtered;
  const statuses = cachedStatuses;

  els.ordersList.innerHTML = orders
    .map((o) => {
      const itemsHtml = (o.items || [])
        .map((i) => `${escapeHtml(i.name)} × ${i.qty} (${formatINR(i.price * i.qty)})`)
        .join("<br/>");
      const addonsHtml = (o.addons || []).length
        ? `<br/><small>Add-ons: ${o.addons.map((a) => escapeHtml(a.name)).join(", ")}</small>`
        : "";
      const dateStr = new Date(o.createdAt).toLocaleString("en-IN");
      const currentStatus = o.orderStatus || "Confirmed";

      return `
        <article class="order-card">
          <div class="order-top">
            <div>
              <strong>${escapeHtml(o.orderId)}</strong>
              <span style="color: var(--muted); font-size: 0.85rem; margin-left: 0.5rem;">${escapeHtml(dateStr)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 0.75rem;">
              <span><strong>${formatINR(o.total)}</strong> (${escapeHtml(o.paymentStatus)})</span>
              <select class="status-select" data-order-id="${escapeHtml(o.orderId)}">
                ${statuses
                  .map(
                    (s) => `<option value="${escapeHtml(s)}" ${s === currentStatus ? "selected" : ""}>${escapeHtml(s)}</option>`
                  )
                  .join("")}
              </select>
            </div>
          </div>
          <div class="order-grid">
            <div>
              <strong>Items</strong><br/>
              ${itemsHtml}${addonsHtml}
            </div>
            <div>
              <strong>Recipient &amp; Address</strong><br/>
              ${escapeHtml(o.customer?.recipientName)} (${escapeHtml(o.customer?.recipientPhone)})<br/>
              ${escapeHtml(o.customer?.address)} — <strong>${escapeHtml(o.customer?.pincode)}</strong>
            </div>
            <div>
              <strong>Sender &amp; Slot</strong><br/>
              ${escapeHtml(o.customer?.senderName)} (${escapeHtml(o.customer?.senderPhone)})<br/>
              Slot: ${escapeHtml(o.customer?.deliveryDate)} • ${escapeHtml(o.customer?.deliverySlot)}
              ${o.customer?.cardMessage ? `<br/>Card: "${escapeHtml(o.customer.cardMessage)}"` : ""}
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  els.ordersList.querySelectorAll(".status-select").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const orderId = sel.dataset.orderId;
      const orderStatus = sel.value;
      const updateRes = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderStatus })
      });
      if (!updateRes.ok) {
        alert("Could not update order status.");
        await loadOrders();
      }
    });
  });
}

els.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.loginError.hidden = true;
  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: els.adminPassword.value })
  });
  const data = await res.json();
  if (!res.ok) {
    els.loginError.textContent = data.error || "Login failed.";
    els.loginError.hidden = false;
    return;
  }
  els.adminPassword.value = "";
  await showDashboard();
});

els.logoutBtn.addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST" });
  showLogin();
});

els.refreshOrdersBtn.addEventListener("click", loadOrders);

els.statusFilters.addEventListener("click", (e) => {
  const btn = e.target.closest(".pill");
  if (!btn) return;
  els.statusFilters.querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  activeStatusFilter = btn.dataset.status;
  renderOrders();
});

checkSession();
