const els = {
  loginSection: document.getElementById("loginSection"),
  dashboardSection: document.getElementById("dashboardSection"),
  loginForm: document.getElementById("loginForm"),
  adminPassword: document.getElementById("adminPassword"),
  loginError: document.getElementById("loginError"),
  logoutBtn: document.getElementById("logoutBtn"),
  tabOrdersBtn: document.getElementById("tabOrdersBtn"),
  tabProductsBtn: document.getElementById("tabProductsBtn"),
  ordersTab: document.getElementById("ordersTab"),
  productsTab: document.getElementById("productsTab"),
  refreshOrdersBtn: document.getElementById("refreshOrdersBtn"),
  statusFilters: document.getElementById("statusFilters"),
  ordersSummary: document.getElementById("ordersSummary"),
  ordersList: document.getElementById("ordersList"),
  addProductForm: document.getElementById("addProductForm"),
  productImageFile: document.getElementById("productImageFile"),
  productImagePreview: document.getElementById("productImagePreview"),
  addProductMsg: document.getElementById("addProductMsg"),
  addProductErr: document.getElementById("addProductErr"),
  refreshProductsBtn: document.getElementById("refreshProductsBtn"),
  adminProductsGrid: document.getElementById("adminProductsGrid")
};

let cachedOrders = [];
let cachedStatuses = ["Confirmed", "Preparing", "Out for Delivery", "Delivered", "Cancelled"];
let activeStatusFilter = "All";
let uploadedImageDataUrl = "";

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
  await Promise.all([loadOrders(), loadAdminProducts()]);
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

els.tabOrdersBtn.addEventListener("click", () => {
  els.tabOrdersBtn.classList.add("active");
  els.tabProductsBtn.classList.remove("active");
  els.ordersTab.hidden = false;
  els.productsTab.hidden = true;
});

els.tabProductsBtn.addEventListener("click", () => {
  els.tabProductsBtn.classList.add("active");
  els.tabOrdersBtn.classList.remove("active");
  els.productsTab.hidden = false;
  els.ordersTab.hidden = true;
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

els.refreshOrdersBtn.addEventListener("click", loadOrders);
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
