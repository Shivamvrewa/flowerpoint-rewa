const els = {
  loginSection: document.getElementById("loginSection"),
  dashboardSection: document.getElementById("dashboardSection"),
  loginForm: document.getElementById("loginForm"),
  adminPassword: document.getElementById("adminPassword"),
  loginError: document.getElementById("loginError"),
  logoutBtn: document.getElementById("logoutBtn"),
  adminGoogleSignIn: document.getElementById("adminGoogleSignIn"),
  tabOrdersBtn: document.getElementById("tabOrdersBtn"),
  tabProductsBtn: document.getElementById("tabProductsBtn"),
  tabAdminsBtn: document.getElementById("tabAdminsBtn"),
  ordersTab: document.getElementById("ordersTab"),
  productsTab: document.getElementById("productsTab"),
  adminsTab: document.getElementById("adminsTab"),
  refreshOrdersBtn: document.getElementById("refreshOrdersBtn"),
  installAppBtn: document.getElementById("installAppBtn"),
  enablePushBtn: document.getElementById("enablePushBtn"),
  testPushBtn: document.getElementById("testPushBtn"),
  statusFilters: document.getElementById("statusFilters"),
  ordersSummary: document.getElementById("ordersSummary"),
  ordersList: document.getElementById("ordersList"),
  addProductForm: document.getElementById("addProductForm"),
  productImageFile: document.getElementById("productImageFile"),
  productImagePreview: document.getElementById("productImagePreview"),
  addProductMsg: document.getElementById("addProductMsg"),
  addProductErr: document.getElementById("addProductErr"),
  refreshProductsBtn: document.getElementById("refreshProductsBtn"),
  adminProductsGrid: document.getElementById("adminProductsGrid"),
  addAdminForm: document.getElementById("addAdminForm"),
  newAdminEmail: document.getElementById("newAdminEmail"),
  addAdminMsg: document.getElementById("addAdminMsg"),
  addAdminErr: document.getElementById("addAdminErr"),
  adminsList: document.getElementById("adminsList"),
  liveOrderAlert: document.getElementById("liveOrderAlert"),
  liveOrderAlertTitle: document.getElementById("liveOrderAlertTitle"),
  liveOrderAlertBody: document.getElementById("liveOrderAlertBody"),
  verifyLiveOrderBtn: document.getElementById("verifyLiveOrderBtn"),
  dismissLiveAlertBtn: document.getElementById("dismissLiveAlertBtn"),
  orderActionOverlay: document.getElementById("orderActionOverlay"),
  overlayOrderTitle: document.getElementById("overlayOrderTitle"),
  overlayOrderDetails: document.getElementById("overlayOrderDetails"),
  acceptOrderOverlayBtn: document.getElementById("acceptOrderOverlayBtn"),
  declineOrderOverlayBtn: document.getElementById("declineOrderOverlayBtn"),
  closeOrderOverlayBtn: document.getElementById("closeOrderOverlayBtn")
};

let cachedOrders = [];
let cachedStatuses = ["Confirmed", "Preparing", "Out for Delivery", "Delivered", "Cancelled"];
let activeStatusFilter = "All";
let uploadedImageDataUrl = "";
let knownOrderIds = new Set();
let hasLoadedOrdersOnce = false;
let latestAlertOrderId = "";
let orderPollTimer = null;
let audioCtx = null;

function playOrderRingtone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended") audioCtx.resume();

    const notes = [880, 1174.66, 1318.51, 1760];
    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = audioCtx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.28, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {}
}

// Unlock audio on first tap anywhere in Admin App
document.addEventListener("pointerdown", () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch {}
}, { once: true });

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

function normalizePhone10(phone) {
  return String(phone || "").replace(/\D/g, "").slice(-10);
}

function buildCustomerMessage(order) {
  const status = order.orderStatus || "Confirmed";
  const siteUrl = window.location.origin;
  return `Hello ${order.customer?.senderName || "Customer"}, your FlowerPoint Rewa order *${order.orderId}* is now *${status}*.\nDelivery: ${order.customer?.deliveryDate || ""} (${order.customer?.deliverySlot || ""})\nTrack your order anytime at: ${siteUrl}`;
}

function compressImageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const maxW = 720;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function checkSession() {
  const res = await fetch("/api/admin/session");
  const data = await res.json();
  if (data.authenticated) {
    showDashboard();
  } else {
    showLogin(data.googleClientId);
  }
}

function showLogin(googleClientId) {
  els.loginSection.hidden = false;
  els.dashboardSection.hidden = true;
  els.logoutBtn.hidden = true;
  if (googleClientId) {
    renderAdminGoogleButton(googleClientId);
  }
}

function renderAdminGoogleButton(clientId) {
  if (!window.google || !window.google.accounts || !window.google.accounts.id) {
    setTimeout(() => renderAdminGoogleButton(clientId), 250);
    return;
  }
  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: async (response) => {
      els.loginError.hidden = true;
      const res = await fetch("/api/admin/google-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential })
      });
      const data = await res.json();
      if (!res.ok) {
        els.loginError.textContent = data.error || "Google login failed.";
        els.loginError.hidden = false;
        return;
      }
      await showDashboard();
    }
  });
  els.adminGoogleSignIn.innerHTML = "";
  window.google.accounts.id.renderButton(els.adminGoogleSignIn, {
    theme: "outline",
    size: "large",
    text: "signin_with",
    width: 320
  });
}

async function showDashboard() {
  els.loginSection.hidden = true;
  els.dashboardSection.hidden = false;
  els.logoutBtn.hidden = false;
  await Promise.all([loadOrders(), loadAdminProducts(), loadAdminUsers()]);
  const urlParams = new URLSearchParams(window.location.search);
  const targetOrderId = urlParams.get("orderId");
  if (targetOrderId) {
    const match = cachedOrders.find((o) => o.orderId === targetOrderId);
    if (match) {
      showMainScreenOrderAlert(match);
    }
    window.history.replaceState({}, "", "/admin");
  }
  if (!orderPollTimer) {
    orderPollTimer = setInterval(() => {
      if (!els.dashboardSection.hidden) loadOrders();
    }, 20000);
  }
}

function showMainScreenOrderAlert(order) {
  latestAlertOrderId = order.orderId;
  const itemsText = (order.items || []).map((i) => `${i.name} × ${i.qty}`).join(", ");
  els.liveOrderAlertTitle.textContent = `🔔 Order Received! ${order.orderId} — ${formatINR(order.total)}`;
  els.liveOrderAlertBody.textContent = `${itemsText} • To: ${order.customer?.recipientName || ""} (${order.customer?.address || ""}, ${order.customer?.pincode || ""})`;
  els.liveOrderAlert.hidden = false;

  if (els.orderActionOverlay) {
    els.overlayOrderTitle.textContent = `${order.orderId} — ${formatINR(order.total)}`;
    els.overlayOrderDetails.innerHTML = `
      <p style="margin:0 0 0.35rem;"><strong>Items:</strong> ${escapeHtml(itemsText)}</p>
      <p style="margin:0 0 0.35rem;"><strong>Payment:</strong> ${escapeHtml(order.paymentStatus)}</p>
      <p style="margin:0 0 0.35rem;"><strong>Deliver To:</strong> ${escapeHtml(order.customer?.recipientName)} (${escapeHtml(order.customer?.recipientPhone)})</p>
      <p style="margin:0 0 0.35rem;"><strong>Address:</strong> ${escapeHtml(order.customer?.address)} — ${escapeHtml(order.customer?.pincode)}</p>
      <p style="margin:0;"><strong>Slot:</strong> ${escapeHtml(order.customer?.deliveryDate)} • ${escapeHtml(order.customer?.deliverySlot)}</p>
    `;
    els.orderActionOverlay.hidden = false;
  }

  playOrderRingtone();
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

  if (!hasLoadedOrdersOnce) {
    cachedOrders.forEach((o) => knownOrderIds.add(o.orderId));
    hasLoadedOrdersOnce = true;
  } else {
    const newOrders = cachedOrders.filter((o) => !knownOrderIds.has(o.orderId));
    if (newOrders.length > 0) {
      newOrders.forEach((o) => knownOrderIds.add(o.orderId));
      showMainScreenOrderAlert(newOrders[0]);
    }
  }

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

  els.ordersList.innerHTML = filtered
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
                ${cachedStatuses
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
              <div style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-top:0.6rem;">
                <a class="btn-secondary" style="text-decoration:none; font-size:0.82rem; padding:0.4rem 0.75rem;" target="_blank" rel="noopener"
                   href="https://wa.me/91${normalizePhone10(o.customer?.senderPhone)}?text=${encodeURIComponent(buildCustomerMessage(o))}">
                  📲 WhatsApp Customer
                </a>
                <a class="btn-secondary" style="text-decoration:none; font-size:0.82rem; padding:0.4rem 0.75rem;"
                   href="sms:+91${normalizePhone10(o.customer?.senderPhone)}?body=${encodeURIComponent(buildCustomerMessage(o).replace(/\*/g, ""))}">
                  💬 SMS Customer
                </a>
              </div>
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
      }
      await loadOrders();
    });
  });
}

async function loadAdminProducts() {
  const res = await fetch("/api/admin/products");
  if (res.status === 401) return;
  const data = await res.json();
  const products = data.products || [];

  els.adminProductsGrid.innerHTML = products
    .map(
      (p) => `
      <article class="admin-prod-card">
        <img class="prod-thumb" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" />
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
          <strong>${escapeHtml(p.name)}</strong>
          <span class="stock-pill ${p.inStock ? "stock-in" : "stock-out"}">
            ${p.inStock ? "In Stock" : "Out of Stock"}
          </span>
        </div>
        <div style="margin:0.4rem 0; color: var(--muted); font-size:0.88rem;">
          ${escapeHtml(p.category)} • <strong>${formatINR(p.price)}</strong>
        </div>
        <div class="prod-actions">
          <button type="button" class="btn-secondary toggle-stock-btn" data-id="${escapeHtml(p.id)}" data-instock="${p.inStock}">
            ${p.inStock ? "Mark Out of Stock" : "Mark In Stock"}
          </button>
          <button type="button" class="btn-secondary edit-price-btn" data-id="${escapeHtml(p.id)}" data-price="${p.price}">
            Edit Price
          </button>
          <button type="button" class="btn-primary delete-prod-btn" data-id="${escapeHtml(p.id)}">
            Remove
          </button>
        </div>
      </article>
    `
    )
    .join("");

  els.adminProductsGrid.querySelectorAll(".toggle-stock-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextStock = btn.dataset.instock !== "true";
      await fetch(`/api/admin/products/${encodeURIComponent(btn.dataset.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inStock: nextStock })
      });
      await loadAdminProducts();
    });
  });

  els.adminProductsGrid.querySelectorAll(".edit-price-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const newPrice = prompt("Enter new selling price (₹):", btn.dataset.price);
      if (!newPrice) return;
      const parsed = parseInt(newPrice, 10);
      if (!parsed || parsed < 1) {
        alert("Please enter a valid price.");
        return;
      }
      await fetch(`/api/admin/products/${encodeURIComponent(btn.dataset.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: parsed })
      });
      await loadAdminProducts();
    });
  });

  els.adminProductsGrid.querySelectorAll(".delete-prod-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Remove this product from your store?")) return;
      await fetch(`/api/admin/products/${encodeURIComponent(btn.dataset.id)}`, {
        method: "DELETE"
      });
      await loadAdminProducts();
    });
  });
}

els.productImageFile.addEventListener("change", async () => {
  const file = els.productImageFile.files[0];
  if (!file) return;
  try {
    uploadedImageDataUrl = await compressImageToDataUrl(file);
    els.productImagePreview.src = uploadedImageDataUrl;
  } catch (err) {
    alert(err.message);
  }
});

els.addProductForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.addProductMsg.hidden = true;
  els.addProductErr.hidden = true;

  const fd = new FormData(els.addProductForm);
  const payload = {
    name: fd.get("name"),
    category: fd.get("category"),
    price: Number(fd.get("price")),
    originalPrice: Number(fd.get("originalPrice")) || Number(fd.get("price")),
    occasions: fd.get("occasions"),
    badge: fd.get("badge"),
    description: fd.get("description"),
    inStock: els.addProductForm.querySelector('[name="inStock"]').checked,
    image: uploadedImageDataUrl || "/images/red-roses.svg"
  };

  const res = await fetch("/api/admin/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    els.addProductErr.textContent = data.error || "Could not add product.";
    els.addProductErr.hidden = false;
    return;
  }

  els.addProductForm.reset();
  uploadedImageDataUrl = "";
  els.productImagePreview.src = "/images/red-roses.svg";
  els.addProductMsg.textContent = `✓ Added "${data.product.name}" to your store!`;
  els.addProductMsg.hidden = false;
  await loadAdminProducts();
});

async function loadAdminUsers() {
  const res = await fetch("/api/admin/users");
  if (res.status === 401) return;
  const data = await res.json();
  const admins = data.admins || [];
  const primary = data.primaryAdmin || "";

  els.adminsList.innerHTML = admins
    .map((a) => {
      const isPrimary = a.email === primary;
      return `
        <article class="order-card" style="display:flex; justify-content:space-between; align-items:center; gap:1rem;">
          <div>
            <strong>${escapeHtml(a.email)}</strong>
            <div style="color:var(--muted); font-size:0.84rem;">
              ${isPrimary ? "Primary Owner" : `Added by ${escapeHtml(a.addedBy || "admin")}`}
            </div>
          </div>
          ${
            isPrimary
              ? `<span class="stock-pill stock-in">Owner</span>`
              : `<button type="button" class="btn-primary remove-admin-btn" data-email="${escapeHtml(a.email)}">Remove</button>`
          }
        </article>
      `;
    })
    .join("");

  els.adminsList.querySelectorAll(".remove-admin-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm(`Remove admin access for ${btn.dataset.email}?`)) return;
      await fetch(`/api/admin/users/${encodeURIComponent(btn.dataset.email)}`, {
        method: "DELETE"
      });
      await loadAdminUsers();
    });
  });
}

els.addAdminForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.addAdminMsg.hidden = true;
  els.addAdminErr.hidden = true;
  const email = els.newAdminEmail.value.trim();
  const res = await fetch("/api/admin/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email })
  });
  const data = await res.json();
  if (!res.ok) {
    els.addAdminErr.textContent = data.error || "Could not add admin.";
    els.addAdminErr.hidden = false;
    return;
  }
  els.newAdminEmail.value = "";
  els.addAdminMsg.textContent = `✓ Added ${data.admin.email} as admin!`;
  els.addAdminMsg.hidden = false;
  await loadAdminUsers();
});

els.tabOrdersBtn.addEventListener("click", () => {
  els.tabOrdersBtn.classList.add("active");
  els.tabProductsBtn.classList.remove("active");
  els.tabAdminsBtn.classList.remove("active");
  els.ordersTab.hidden = false;
  els.productsTab.hidden = true;
  els.adminsTab.hidden = true;
});

els.tabProductsBtn.addEventListener("click", () => {
  els.tabProductsBtn.classList.add("active");
  els.tabOrdersBtn.classList.remove("active");
  els.tabAdminsBtn.classList.remove("active");
  els.productsTab.hidden = false;
  els.ordersTab.hidden = true;
  els.adminsTab.hidden = true;
});

els.tabAdminsBtn.addEventListener("click", () => {
  els.tabAdminsBtn.classList.add("active");
  els.tabOrdersBtn.classList.remove("active");
  els.tabProductsBtn.classList.remove("active");
  els.adminsTab.hidden = false;
  els.ordersTab.hidden = true;
  els.productsTab.hidden = true;
});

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

let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (els.installAppBtn) els.installAppBtn.hidden = false;
});

if (els.installAppBtn) {
  els.installAppBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    els.installAppBtn.hidden = true;
  });
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function registerAdminServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  return navigator.serviceWorker.register("/admin-sw.js");
}

async function enablePhonePushAlerts() {
  if (!("Notification" in window) || !("PushManager" in window)) {
    alert("Push notifications are not supported in this browser. Open in Chrome on Android.");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    alert("Please allow Notifications in Chrome settings so you receive order alerts.");
    return;
  }
  const reg = await registerAdminServiceWorker();
  if (!reg) {
    alert("Service Worker failed to register.");
    return;
  }
  await navigator.serviceWorker.ready;
  const keyRes = await fetch("/api/admin/push/public-key");
  const keyData = await keyRes.json();
  if (!keyRes.ok || !keyData.publicKey) {
    alert(keyData.error || "Could not get Web Push key.");
    return;
  }
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
  });
  const saveRes = await fetch("/api/admin/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub })
  });
  if (!saveRes.ok) {
    alert("Could not save push subscription.");
    return;
  }
  els.enablePushBtn.textContent = "🔔 Alerts Enabled";
  alert("Phone push alerts enabled! Tap 'Test Push' to verify.");
}

if (els.enablePushBtn) {
  els.enablePushBtn.addEventListener("click", enablePhonePushAlerts);
}

registerAdminServiceWorker();

async function handleOverlayDecision(newStatus) {
  if (!latestAlertOrderId) return;
  const res = await fetch(`/api/admin/orders/${encodeURIComponent(latestAlertOrderId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderStatus: newStatus })
  });
  if (res.ok) {
    els.orderActionOverlay.hidden = true;
    els.liveOrderAlert.hidden = true;
    await loadOrders();
  } else {
    alert("Could not update order status.");
  }
}

els.acceptOrderOverlayBtn.addEventListener("click", () => handleOverlayDecision("Preparing"));
els.declineOrderOverlayBtn.addEventListener("click", () => {
  if (confirm("Decline and cancel this order?")) {
    handleOverlayDecision("Cancelled");
  }
});
els.closeOrderOverlayBtn.addEventListener("click", () => {
  els.orderActionOverlay.hidden = true;
});

els.verifyLiveOrderBtn.addEventListener("click", () => handleOverlayDecision("Preparing"));

els.dismissLiveAlertBtn.addEventListener("click", () => {
  els.liveOrderAlert.hidden = true;
});

els.refreshOrdersBtn.addEventListener("click", loadOrders);
els.testPushBtn.addEventListener("click", async () => {
  playOrderRingtone();
  const res = await fetch("/api/admin/test-push", { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Push test failed.");
    return;
  }
  alert(`Test notification sent to ${data.webPushSent || 0} device(s)!`);
});
els.refreshProductsBtn.addEventListener("click", loadAdminProducts);

els.statusFilters.addEventListener("click", (e) => {
  const btn = e.target.closest(".pill");
  if (!btn) return;
  els.statusFilters.querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  activeStatusFilter = btn.dataset.status;
  renderOrders();
});

checkSession();
