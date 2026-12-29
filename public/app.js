const state = {
  products: [],
  addons: [],
  cart: JSON.parse(localStorage.getItem("fp_rewa_cart") || "[]"),
  selectedAddons: new Set(),
  activeOccasion: "All",
  activeCategory: "All",
  searchQuery: "",
  deliveryFee: 0,
  pendingPaymentPayload: null
};

const els = {
  productGrid: document.getElementById("productGrid"),
  occasionFilters: document.getElementById("occasionFilters"),
  searchInput: document.getElementById("searchInput"),
  pincodeInput: document.getElementById("pincodeInput"),
  checkPincodeBtn: document.getElementById("checkPincodeBtn"),
  pincodeStatus: document.getElementById("pincodeStatus"),
  cartCount: document.getElementById("cartCount"),
  openCartBtn: document.getElementById("openCartBtn"),
  closeCartBtn: document.getElementById("closeCartBtn"),
  cartDrawer: document.getElementById("cartDrawer"),
  drawerBackdrop: document.getElementById("drawerBackdrop"),
  cartItemsContainer: document.getElementById("cartItemsContainer"),
  addonsSection: document.getElementById("addonsSection"),
  addonsList: document.getElementById("addonsList"),
  checkoutForm: document.getElementById("checkoutForm"),
  checkoutPincode: document.getElementById("checkoutPincode"),
  checkoutPincodeError: document.getElementById("checkoutPincodeError"),
  deliveryDate: document.getElementById("deliveryDate"),
  orderSummary: document.getElementById("orderSummary"),
  orderConfirmation: document.getElementById("orderConfirmation"),
  demoPayModal: document.getElementById("demoPayModal"),
  demoPayAmountText: document.getElementById("demoPayAmountText"),
  confirmDemoPayBtn: document.getElementById("confirmDemoPayBtn"),
  cancelDemoPayBtn: document.getElementById("cancelDemoPayBtn"),
  openTrackBtn: document.getElementById("openTrackBtn"),
  closeTrackBtn: document.getElementById("closeTrackBtn"),
  trackOrderModal: document.getElementById("trackOrderModal"),
  trackOrderForm: document.getElementById("trackOrderForm"),
  trackOrderId: document.getElementById("trackOrderId"),
  trackOrderPhone: document.getElementById("trackOrderPhone"),
  trackOrderResult: document.getElementById("trackOrderResult"),
  googleSignInWrap: document.getElementById("googleSignInWrap"),
  userAccountWrap: document.getElementById("userAccountWrap"),
  openMyOrdersBtn: document.getElementById("openMyOrdersBtn"),
  userLogoutBtn: document.getElementById("userLogoutBtn"),
  myOrdersModal: document.getElementById("myOrdersModal"),
  closeMyOrdersBtn: document.getElementById("closeMyOrdersBtn"),
  myOrdersList: document.getElementById("myOrdersList"),
  instaPopupModal: document.getElementById("instaPopupModal"),
  closeInstaPopupBtn: document.getElementById("closeInstaPopupBtn"),
  laterInstaBtn: document.getElementById("laterInstaBtn"),
  visitInstaBtn: document.getElementById("visitInstaBtn"),
  visitInstaDecorBtn: document.getElementById("visitInstaDecorBtn")
};

function saveCart() {
  localStorage.setItem("fp_rewa_cart", JSON.stringify(state.cart));
}

function formatINR(amount) {
  return `₹${Number(amount).toLocaleString("en-IN")}`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setDefaultDeliveryDate() {
  const today = new Date().toISOString().split("T")[0];
  els.deliveryDate.min = today;
  els.deliveryDate.value = today;
}

async function loadCatalog() {
  const params = new URLSearchParams();
  if (state.activeOccasion !== "All") params.set("occasion", state.activeOccasion);
  if (state.activeCategory !== "All") params.set("category", state.activeCategory);
  if (state.searchQuery.trim()) params.set("search", state.searchQuery.trim());

  const res = await fetch(`/api/products?${params.toString()}`);
  const data = await res.json();
  if (state.products.length === 0 && state.activeOccasion === "All" && state.activeCategory === "All" && !state.searchQuery) {
    state.allProducts = data.products;
  }
  state.products = data.products;
  state.addons = data.addons;
  renderProducts();
  renderAddons();
  renderCart();
}

function renderProducts() {
  if (state.products.length === 0) {
    els.productGrid.innerHTML = `<p>No bouquets matched your filter. Try another occasion or search term.</p>`;
    return;
  }

  els.productGrid.innerHTML = state.products
    .map(
      (p) => {
        const outOfStock = p.inStock === false;
        return `
      <article class="product-card" style="${outOfStock ? "opacity: 0.78;" : ""}">
        <div class="product-media">
          <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)} - Online Flower Delivery Rewa" loading="lazy" />
          <span class="product-badge">${outOfStock ? "Out of Stock" : escapeHtml(p.badge)}</span>
        </div>
        <div class="product-body">
          <div class="product-meta">
            <span>★ ${escapeHtml(p.rating)} (${escapeHtml(p.reviews)})</span>
            <span>⚡ ${escapeHtml(p.deliveryTag)}</span>
          </div>
          <h3>${escapeHtml(p.name)}</h3>
          <p class="product-desc">${escapeHtml(p.description)}</p>
          <div class="product-footer">
            <div>
              <span class="price-now">${formatINR(p.price)}</span>
              <span class="price-old">${formatINR(p.originalPrice)}</span>
            </div>
            <button type="button" class="btn-primary add-to-cart-btn" data-id="${escapeHtml(p.id)}" ${outOfStock ? "disabled style='background:#9ca3af;cursor:not-allowed;'" : ""}>
              ${outOfStock ? "Out of Stock" : "Add to Cart"}
            </button>
          </div>
        </div>
      </article>
    `;
      }
    )
    .join("");

  els.productGrid.querySelectorAll(".add-to-cart-btn").forEach((btn) => {
    btn.addEventListener("click", () => addToCart(btn.dataset.id));
  });
}

function renderAddons() {
  els.addonsList.innerHTML = state.addons
    .map(
      (a) => `
      <label class="addon-row">
        <span>
          <input type="checkbox" class="addon-checkbox" value="${a.id}" ${
            state.selectedAddons.has(a.id) ? "checked" : ""
          } />
          ${a.name}
        </span>
        <strong>+${formatINR(a.price)}</strong>
      </label>
    `
    )
    .join("");

  els.addonsList.querySelectorAll(".addon-checkbox").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) state.selectedAddons.add(cb.value);
      else state.selectedAddons.delete(cb.value);
      renderOrderSummary();
    });
  });
}

function addToCart(productId) {
  const catalog = state.allProducts || state.products;
  const product = catalog.find((p) => p.id === productId);
  if (!product) return;

  const existing = state.cart.find((item) => item.id === productId);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({ id: product.id, name: product.name, price: product.price, qty: 1 });
  }
  saveCart();
  els.orderConfirmation.hidden = true;
  renderCart();
  openDrawer();
}

function updateQty(productId, delta) {
  const item = state.cart.find((i) => i.id === productId);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    state.cart = state.cart.filter((i) => i.id !== productId);
  }
  saveCart();
  renderCart();
}

function computeTotals() {
  const itemsSubtotal = state.cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const addonsTotal = state.addons
    .filter((a) => state.selectedAddons.has(a.id))
    .reduce((sum, a) => sum + a.price, 0);
  const subtotal = itemsSubtotal + addonsTotal;
  const total = subtotal + state.deliveryFee;
  return { subtotal, deliveryFee: state.deliveryFee, total };
}

function renderOrderSummary() {
  const { subtotal, deliveryFee, total } = computeTotals();
  els.orderSummary.innerHTML = `
    <div class="summary-line"><span>Bouquets &amp; Add-ons</span><span>${formatINR(subtotal)}</span></div>
    <div class="summary-line"><span>Rewa Delivery</span><span>${deliveryFee === 0 ? "FREE" : formatINR(deliveryFee)}</span></div>
    <div class="summary-line summary-total"><span>Total Payable</span><span>${formatINR(total)}</span></div>
  `;
}

function renderCart() {
  const totalQty = state.cart.reduce((sum, item) => sum + item.qty, 0);
  els.cartCount.textContent = totalQty;

  if (state.cart.length === 0) {
    els.cartItemsContainer.innerHTML = `<p>Your cart is empty. Pick a fresh bouquet for Rewa delivery!</p>`;
    els.addonsSection.hidden = true;
    els.checkoutForm.hidden = true;
    return;
  }

  els.addonsSection.hidden = false;
  els.checkoutForm.hidden = false;

  els.cartItemsContainer.innerHTML = state.cart
    .map(
      (item) => `
      <div class="cart-item">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          <div>${formatINR(item.price)} each</div>
        </div>
        <div class="qty-controls">
          <button type="button" data-id="${escapeHtml(item.id)}" data-delta="-1">−</button>
          <span>${item.qty}</span>
          <button type="button" data-id="${escapeHtml(item.id)}" data-delta="1">+</button>
        </div>
      </div>
    `
    )
    .join("");

  els.cartItemsContainer.querySelectorAll(".qty-controls button").forEach((btn) => {
    btn.addEventListener("click", () => updateQty(btn.dataset.id, Number(btn.dataset.delta)));
  });

  renderOrderSummary();
}

async function checkPincode(pin, syncCheckout = true) {
  const res = await fetch(`/api/check-pincode?pincode=${encodeURIComponent(pin)}`);
  const data = await res.json();
  els.pincodeStatus.textContent = data.deliverable ? `✓ ${data.message}` : `✕ ${data.message}`;
  els.pincodeStatus.className = `pincode-status ${data.deliverable ? "success" : "error"}`;
  state.deliveryFee = data.deliverable ? data.deliveryFee : 0;
  state.pincodeDeliverable = Boolean(data.deliverable);

  if (data.deliverable) {
    els.checkoutPincodeError.hidden = true;
    els.checkoutPincodeError.textContent = "";
    if (syncCheckout) els.checkoutPincode.value = pin;
  } else {
    els.checkoutPincodeError.hidden = false;
    els.checkoutPincodeError.textContent = data.message;
  }

  renderOrderSummary();
  return data;
}

function openDrawer() {
  els.drawerBackdrop.hidden = false;
  els.cartDrawer.classList.add("open");
  els.cartDrawer.setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  els.drawerBackdrop.hidden = true;
  els.cartDrawer.classList.remove("open");
  els.cartDrawer.setAttribute("aria-hidden", "true");
}

async function finalizeOrder(verificationPayload) {
  const res = await fetch("/api/orders/verify-payment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(verificationPayload)
  });
  const result = await res.json();
  if (!res.ok || !result.success) {
    alert(result.error || "Payment verification failed.");
    return;
  }

  state.cart = [];
  state.selectedAddons.clear();
  saveCart();
  renderCart();

  const o = result.order;
  localStorage.setItem("fp_rewa_last_order", JSON.stringify({ orderId: o.orderId, phone: o.customer?.senderPhone || "" }));
  els.orderConfirmation.hidden = false;
  els.orderConfirmation.innerHTML = `
    <h3>🎉 Order Confirmed for Rewa!</h3>
    <p><strong>Order ID:</strong> ${escapeHtml(o.orderId)} <small>(save this to track your order)</small></p>
    <p><strong>Status:</strong> ${escapeHtml(o.orderStatus || "Confirmed")}</p>
    <p><strong>Payment Status:</strong> ${escapeHtml(o.paymentStatus)} (${formatINR(o.total)})</p>
    <p><strong>Delivering to:</strong> ${escapeHtml(o.customer.recipientName)}, ${escapeHtml(o.customer.address)} (${escapeHtml(o.customer.pincode)})</p>
    <p><strong>Slot:</strong> ${escapeHtml(o.customer.deliveryDate)} • ${escapeHtml(o.customer.deliverySlot)}</p>
  `;
}

els.checkoutForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pinCheck = await checkPincode(els.checkoutPincode.value, false);
  if (!pinCheck.deliverable) {
    els.checkoutPincode.focus();
    return;
  }
  const formData = new FormData(els.checkoutForm);
  const customer = Object.fromEntries(formData.entries());
  const payload = {
    items: state.cart.map((i) => ({ id: i.id, qty: i.qty })),
    addons: Array.from(state.selectedAddons),
    customer
  };

  const res = await fetch("/api/orders/create-payment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Could not initiate payment.");
    return;
  }

  if (data.demoMode) {
    state.pendingPaymentPayload = {
      demoMode: true,
      localOrderId: data.localOrderId,
      razorpayOrderId: data.razorpayOrderId,
      ...payload
    };
    els.demoPayAmountText.textContent = `Order ${data.localOrderId} — Total: ${formatINR(data.totals.total)}`;
    els.demoPayModal.hidden = false;
    return;
  }

  const options = {
    key: data.keyId,
    amount: data.amount,
    currency: data.currency,
    name: "FlowerPoint Rewa",
    description: `Order ${data.localOrderId}`,
    order_id: data.razorpayOrderId,
    prefill: {
      name: customer.senderName,
      contact: customer.senderPhone
    },
    handler: async function (response) {
      await finalizeOrder({
        demoMode: false,
        localOrderId: data.localOrderId,
        razorpayOrderId: response.razorpay_order_id,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySignature: response.razorpay_signature,
        ...payload
      });
    }
  };

  const rzp = new window.Razorpay(options);
  rzp.open();
});

els.confirmDemoPayBtn.addEventListener("click", async () => {
  els.demoPayModal.hidden = true;
  if (state.pendingPaymentPayload) {
    await finalizeOrder(state.pendingPaymentPayload);
    state.pendingPaymentPayload = null;
  }
});

els.cancelDemoPayBtn.addEventListener("click", () => {
  els.demoPayModal.hidden = true;
  state.pendingPaymentPayload = null;
});

els.occasionFilters.addEventListener("click", (e) => {
  const btn = e.target.closest(".pill");
  if (!btn) return;
  els.occasionFilters.querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  if (btn.dataset.category) {
    state.activeCategory = btn.dataset.category;
    state.activeOccasion = "All";
  } else {
    state.activeCategory = "All";
    state.activeOccasion = btn.dataset.occasion || "All";
  }
  loadCatalog();
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  loadCatalog();
});

els.checkPincodeBtn.addEventListener("click", () => checkPincode(els.pincodeInput.value));
els.checkoutPincode.addEventListener("input", () => {
  if (els.checkoutPincode.value.trim().length === 6) {
    checkPincode(els.checkoutPincode.value, false);
  }
});
els.checkoutPincode.addEventListener("change", () => checkPincode(els.checkoutPincode.value, false));
els.openCartBtn.addEventListener("click", openDrawer);
els.closeCartBtn.addEventListener("click", closeDrawer);
els.drawerBackdrop.addEventListener("click", closeDrawer);

els.openTrackBtn.addEventListener("click", () => {
  const last = JSON.parse(localStorage.getItem("fp_rewa_last_order") || "null");
  if (last) {
    if (!els.trackOrderId.value) els.trackOrderId.value = last.orderId || "";
    if (!els.trackOrderPhone.value) els.trackOrderPhone.value = last.phone || "";
  }
  els.trackOrderModal.hidden = false;
});

els.closeTrackBtn.addEventListener("click", () => {
  els.trackOrderModal.hidden = true;
});

els.trackOrderForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.trackOrderResult.hidden = false;
  els.trackOrderResult.innerHTML = `<p>Checking order status...</p>`;

  const orderId = els.trackOrderId.value.trim();
  const phone = els.trackOrderPhone.value.trim();
  const res = await fetch(
    `/api/orders/track?orderId=${encodeURIComponent(orderId)}&phone=${encodeURIComponent(phone)}`
  );
  const data = await res.json();
  if (!res.ok) {
    els.trackOrderResult.innerHTML = `<p class="pincode-status error">✕ ${data.error || "Order not found."}</p>`;
    return;
  }

  const o = data.order;
  const itemsText = (o.items || []).map((i) => `${escapeHtml(i.name)} × ${i.qty}`).join(", ");
  els.trackOrderResult.innerHTML = `
    <div class="order-confirmation">
      <p style="margin:0 0 0.4rem;"><strong>Order ${escapeHtml(o.orderId)}</strong></p>
      <p style="margin:0 0 0.4rem; font-size:1.05rem;"><strong>Status:</strong> ${escapeHtml(o.orderStatus)}</p>
      <p style="margin:0 0 0.3rem;"><strong>Items:</strong> ${itemsText}</p>
      <p style="margin:0 0 0.3rem;"><strong>Total Paid:</strong> ${formatINR(o.total)} (${escapeHtml(o.paymentStatus)})</p>
      <p style="margin:0;"><strong>Delivery:</strong> ${escapeHtml(o.deliveryDate)} • ${escapeHtml(o.deliverySlot)} (${escapeHtml(o.pincode)})</p>
    </div>
  `;
});

async function initGoogleAuth() {
  try {
    const [meRes, cfgRes] = await Promise.all([
      fetch("/api/auth/me"),
      fetch("/api/auth/config")
    ]);
    const meData = await meRes.json();
    const cfgData = await cfgRes.json();

    if (meData.user) {
      applySignedInUser(meData.user);
      return;
    }

    if (cfgData.googleClientId) {
      const tryRenderGoogleBtn = () => {
        if (!window.google || !window.google.accounts || !window.google.accounts.id) {
          setTimeout(tryRenderGoogleBtn, 250);
          return;
        }
        window.google.accounts.id.initialize({
          client_id: cfgData.googleClientId,
          callback: handleGoogleCredentialResponse
        });
        els.googleSignInWrap.innerHTML = "";
        window.google.accounts.id.renderButton(els.googleSignInWrap, {
          theme: "outline",
          size: "medium",
          shape: "pill",
          text: "signin_with"
        });
      };
      tryRenderGoogleBtn();
    }
  } catch (err) {
    console.warn("Google auth init skipped:", err);
  }
}

async function handleGoogleCredentialResponse(response) {
  const res = await fetch("/api/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: response.credential })
  });
  const data = await res.json();
  if (res.ok && data.user) {
    applySignedInUser(data.user);
  }
}

function applySignedInUser(user) {
  state.currentUser = user;
  els.googleSignInWrap.hidden = true;
  els.userAccountWrap.hidden = false;
  const firstName = (user.name || "Account").split(" ")[0];
  els.openMyOrdersBtn.textContent = `👤 ${firstName} (My Orders)`;
  const senderInput = els.checkoutForm.querySelector('input[name="senderName"]');
  if (senderInput && !senderInput.value) {
    senderInput.value = user.name || "";
  }
}

els.userLogoutBtn.addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST" });
  if (window.google && window.google.accounts && window.google.accounts.id) {
    window.google.accounts.id.disableAutoSelect();
  }
  state.currentUser = null;
  els.userAccountWrap.hidden = true;
  els.googleSignInWrap.hidden = false;
  initGoogleAuth();
});

els.openMyOrdersBtn.addEventListener("click", async () => {
  els.myOrdersModal.hidden = false;
  els.myOrdersList.innerHTML = "<p>Loading your orders...</p>";
  const res = await fetch("/api/orders/my-orders");
  const data = await res.json();
  if (!res.ok) {
    els.myOrdersList.innerHTML = `<p class="pincode-status error">${data.error || "Could not load orders."}</p>`;
    return;
  }
  const orders = data.orders || [];
  if (orders.length === 0) {
    els.myOrdersList.innerHTML = "<p>You haven't placed any orders while signed in yet.</p>";
    return;
  }
  els.myOrdersList.innerHTML = orders
    .map((o) => {
      const itemsText = (o.items || []).map((i) => `${escapeHtml(i.name)} × ${i.qty}`).join(", ");
      return `
        <div class="order-confirmation" style="margin-bottom:0.75rem;">
          <p style="margin:0 0 0.3rem;"><strong>${escapeHtml(o.orderId)}</strong> • <strong>${escapeHtml(o.orderStatus || "Confirmed")}</strong></p>
          <p style="margin:0 0 0.25rem;">${itemsText}</p>
          <p style="margin:0; font-size:0.88rem;">${formatINR(o.total)} (${escapeHtml(o.paymentStatus)}) • ${escapeHtml(o.customer?.deliveryDate || "")} ${escapeHtml(o.customer?.deliverySlot || "")}</p>
        </div>
      `;
    })
    .join("");
});

els.closeMyOrdersBtn.addEventListener("click", () => {
  els.myOrdersModal.hidden = true;
});

function initInstaPopup() {
  if (!els.instaPopupModal) return;
  if (sessionStorage.getItem("fp_insta_popup_seen")) return;

  setTimeout(() => {
    if (!sessionStorage.getItem("fp_insta_popup_seen")) {
      els.instaPopupModal.hidden = false;
    }
  }, 3000);

  const dismiss = () => {
    sessionStorage.setItem("fp_insta_popup_seen", "1");
    els.instaPopupModal.hidden = true;
  };

  els.closeInstaPopupBtn.addEventListener("click", dismiss);
  els.laterInstaBtn.addEventListener("click", dismiss);
  els.visitInstaBtn.addEventListener("click", dismiss);
  if (els.visitInstaDecorBtn) els.visitInstaDecorBtn.addEventListener("click", dismiss);
}

setDefaultDeliveryDate();
loadCatalog();
initGoogleAuth();
initInstaPopup();
