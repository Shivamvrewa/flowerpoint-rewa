require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const path = require("path");
const webpush = require("web-push");
const { REWA_PINCODES, ADDONS } = require("./data/products");
const {
  initDb,
  saveOrder,
  listOrders,
  updateOrderStatus,
  findOrderForCustomer,
  listOrdersByUserEmail,
  savePendingOrder,
  consumePendingOrder,
  listProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  isAdminEmail,
  listAdmins,
  addAdmin,
  removeAdmin,
  PRIMARY_ADMIN_EMAIL,
  getOrCreateVapidKeys,
  savePushSubscription,
  listPushSubscriptions,
  deletePushSubscription
} = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ALLOWED_STATUSES = ["Confirmed", "Preparing", "Out for Delivery", "Delivered", "Cancelled"];
const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

app.set("trust proxy", 1);
app.disable("x-powered-by");

// Basic security headers
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

app.use(express.json({ limit: "3mb" }));
app.use(express.static(path.join(__dirname, "public")));

function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    const entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ error: "Too many requests. Please try again in a few minutes." });
    }
    next();
  };
}

const adminLoginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const trackOrderLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 25 });

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.RAZORPAY_KEY_SECRET || RUNTIME_FALLBACK_SECRET;
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies.fp_admin_session);
  return Boolean(payload && payload.role === "admin");
}

function requireAdmin(req, res, next) {
  if (!isAdminAuthenticated(req)) {
    return res.status(401).json({ error: "Unauthorized. Please log in as admin." });
  }
  next();
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies.fp_user_session);
  if (!payload || payload.role !== "customer" || !payload.email) return null;
  return { email: payload.email, name: payload.name || "", picture: payload.picture || "" };
}

async function calculateOrderTotals(items = [], addonIds = [], pincode = "") {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Cart is empty.");
  }

  const catalog = await listProducts();
  let subtotal = 0;
  const resolvedItems = items.map((entry) => {
    const product = catalog.find((p) => p.id === entry.id);
    if (!product) {
      throw new Error(`Invalid product: ${entry.id}`);
    }
    if (product.inStock === false) {
      throw new Error(`"${product.name}" is currently out of stock.`);
    }
    const qty = Math.max(1, Math.min(20, parseInt(entry.qty, 10) || 1));
    subtotal += product.price * qty;
    return {
      id: product.id,
      name: product.name,
      price: product.price,
      qty
    };
  });

  const resolvedAddons = (Array.isArray(addonIds) ? addonIds : [])
    .map((id) => ADDONS.find((a) => a.id === id))
    .filter(Boolean);

  for (const addon of resolvedAddons) {
    subtotal += addon.price;
  }

  const pinInfo = REWA_PINCODES[String(pincode).trim()];
  if (!pinInfo) {
    throw new Error("Sorry, we only deliver within Rewa city and within 20 km (valid pincodes: 486001, 486002, 486003, 486005, 486006).");
  }
  const deliveryFee = pinInfo.deliveryFee;
  const total = subtotal + deliveryFee;

  return {
    resolvedItems,
    resolvedAddons,
    subtotal,
    deliveryFee,
    total
  };
}

function getSiteUrl(req) {
  if (process.env.SITE_URL) {
    return process.env.SITE_URL.replace(/\/$/, "");
  }
  const proto = (req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
  const host = req.get("host");
  return host ? `${proto}://${host}` : SITE_URL;
}

// Health check endpoint (for Render & UptimeRobot keep-alive)
app.get("/health", (req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()) });
});

// SEO: Dynamic robots.txt
app.get("/robots.txt", (req, res) => {
  const baseUrl = getSiteUrl(req);
  res.type("text/plain");
  res.send(
    `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n\nSitemap: ${baseUrl}/sitemap.xml\n`
  );
});

// SEO: Dynamic sitemap.xml for Google Search Console
app.get("/sitemap.xml", (req, res) => {
  const baseUrl = getSiteUrl(req);
  const today = new Date().toISOString().split("T")[0];
  res.type("application/xml");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${baseUrl}/send-flowers-rewa.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/send-cakes-rewa.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/same-day-delivery-rewa.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/contact.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${baseUrl}/privacy-policy.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>${baseUrl}/terms.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>${baseUrl}/refund-policy.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
</urlset>`);
});

// API: Products & Addons
app.get("/api/products", async (req, res) => {
  try {
    const { occasion, category, search } = req.query;
    let filtered = await listProducts();

    if (occasion && occasion !== "All") {
      filtered = filtered.filter((p) =>
        p.occasions.some((o) => o.toLowerCase() === occasion.toLowerCase())
      );
    }
    if (category && category !== "All") {
      filtered = filtered.filter(
        (p) => p.category.toLowerCase() === category.toLowerCase()
      );
    }
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.occasions.some((o) => o.toLowerCase().includes(q))
      );
    }

    res.json({ products: filtered, addons: ADDONS });
  } catch (err) {
    console.error("Failed to fetch products:", err);
    res.status(500).json({ error: "Failed to load products." });
  }
});

// API: Rewa Pincode Check
app.get("/api/check-pincode", (req, res) => {
  const pincode = String(req.query.pincode || "").trim();
  const info = REWA_PINCODES[pincode];

  if (!pincode) {
    return res.status(400).json({ deliverable: false, message: "Please enter a 6-digit Rewa pincode." });
  }

  if (!info) {
    return res.json({
      deliverable: false,
      pincode,
      message: "Sorry, we only deliver within Rewa city and within 20 km (pincodes: 486001, 486002, 486003, 486005, 486006)."
    });
  }

  return res.json({
    deliverable: true,
    pincode,
    area: info.area,
    sameDayCutoff: info.sameDayCutoff,
    deliveryFee: info.deliveryFee,
    message:
      info.deliveryFee === 0
        ? `Free Same-Day Delivery available in ${info.area}! Order before ${info.sameDayCutoff}.`
        : `Same-Day Delivery available in ${info.area} (₹${info.deliveryFee} delivery).`
  });
});

// API: Create Payment Order (Razorpay Live or Demo Mode)
app.post("/api/orders/create-payment", async (req, res) => {
  try {
    const { items, addons, customer } = req.body;
    if (!customer || !customer.senderName || !customer.senderPhone || !customer.recipientName || !customer.address || !customer.pincode) {
      return res.status(400).json({ error: "Please fill in all required delivery details." });
    }

    const sanitizedCustomer = {
      senderName: String(customer.senderName).trim().slice(0, 80),
      senderPhone: String(customer.senderPhone).replace(/\D/g, "").slice(-10),
      recipientName: String(customer.recipientName).trim().slice(0, 80),
      recipientPhone: String(customer.recipientPhone || customer.senderPhone).replace(/\D/g, "").slice(-10),
      address: String(customer.address).trim().slice(0, 250),
      pincode: String(customer.pincode).trim().slice(0, 6),
      deliveryDate: String(customer.deliveryDate || "").trim().slice(0, 20),
      deliverySlot: String(customer.deliverySlot || "").trim().slice(0, 80),
      cardMessage: String(customer.cardMessage || "").trim().slice(0, 140)
    };

    if (sanitizedCustomer.senderPhone.length !== 10 || sanitizedCustomer.recipientPhone.length !== 10) {
      return res.status(400).json({ error: "Please enter valid 10-digit mobile numbers." });
    }

    const totals = await calculateOrderTotals(items, addons, sanitizedCustomer.pincode);
    const localOrderId = `FP-REWA-${Date.now().toString().slice(-6)}`;
    const currentUser = getAuthenticatedUser(req);
    const userEmail = currentUser ? currentUser.email : "";
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    // Live Razorpay Mode if keys are configured
    if (keyId && keySecret) {
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
      const rzpResponse = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${auth}`
        },
        body: JSON.stringify({
          amount: totals.total * 100, // paise
          currency: "INR",
          receipt: localOrderId,
          notes: {
            city: "Rewa",
            pincode: customer.pincode
          }
        })
      });

      if (!rzpResponse.ok) {
        const errText = await rzpResponse.text();
        console.error("Razorpay order creation failed:", errText);
        return res.status(502).json({ error: "Payment gateway error. Please try again." });
      }

      const rzpOrder = await rzpResponse.json();
      await savePendingOrder({
        razorpayOrderId: rzpOrder.id,
        localOrderId,
        userEmail,
        customer: sanitizedCustomer,
        items: totals.resolvedItems,
        addons: totals.resolvedAddons,
        subtotal: totals.subtotal,
        deliveryFee: totals.deliveryFee,
        total: totals.total
      });

      return res.json({
        demoMode: false,
        keyId,
        razorpayOrderId: rzpOrder.id,
        localOrderId,
        amount: rzpOrder.amount,
        currency: "INR",
        totals
      });
    }

    // Demo Payment Mode (works out of the box without Razorpay keys)
    const demoOrderId = `order_demo_${Date.now()}`;
    await savePendingOrder({
      razorpayOrderId: demoOrderId,
      localOrderId,
      userEmail,
      customer: sanitizedCustomer,
      items: totals.resolvedItems,
      addons: totals.resolvedAddons,
      subtotal: totals.subtotal,
      deliveryFee: totals.deliveryFee,
      total: totals.total
    });

    return res.json({
      demoMode: true,
      razorpayOrderId: demoOrderId,
      localOrderId,
      amount: totals.total * 100,
      currency: "INR",
      totals
    });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not create order." });
  }
});

let vapidPublicKey = "";

async function ensureWebPushReady() {
  if (vapidPublicKey) return vapidPublicKey;
  const keys = await getOrCreateVapidKeys(webpush);
  vapidPublicKey = keys.publicKey;
  webpush.setVapidDetails("mailto:shivamvr1998@gmail.com", keys.publicKey, keys.privateKey);
  return vapidPublicKey;
}

async function sendNewOrderPush(order) {
  const itemsText = (order.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");
  const body = [
    `Order: ${order.orderId}`,
    `Total: Rs.${order.total} (${order.paymentStatus})`,
    `Items: ${itemsText}`,
    `To: ${order.customer?.recipientName || ""} (${order.customer?.recipientPhone || ""})`,
    `Address: ${order.customer?.address || ""}, ${order.customer?.pincode || ""}`,
    `Slot: ${order.customer?.deliveryDate || ""} • ${order.customer?.deliverySlot || ""}`
  ].join("\n");

  let webPushSent = 0;
  try {
    await ensureWebPushReady();
    const subs = await listPushSubscriptions();
    const payload = JSON.stringify({
      title: `Order Received! Rs.${order.total}`,
      body: `${order.orderId} • ${itemsText} • ${order.customer?.address || "Rewa"} (${order.customer?.pincode || ""})`,
      orderId: order.orderId,
      url: `/admin?orderId=${encodeURIComponent(order.orderId)}`
    });
    for (const sub of subs) {
      try {
        await webpush.sendNotification(sub, payload);
        webPushSent += 1;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          await deletePushSubscription(sub.endpoint);
        } else {
          console.warn("WebPush send failed:", err.message);
        }
      }
    }
  } catch (err) {
    console.warn("WebPush error:", err.message);
  }

  const topic = String(process.env.NTFY_TOPIC || "").trim();
  if (!topic) {
    return {
      ok: webPushSent > 0,
      webPushSent,
      error: webPushSent > 0 ? undefined : "No Android/browser push devices subscribed yet."
    };
  }

  try {
    const pushRes = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers: {
        Title: `Order Received! Rs.${order.total} (${order.orderId})`,
        Priority: "high",
        Tags: "bouquet,moneybag"
      },
      body
    });
    if (!pushRes.ok) {
      const txt = await pushRes.text();
      console.warn("ntfy push failed:", pushRes.status, txt);
      return { ok: webPushSent > 0, webPushSent, error: txt };
    }
    return { ok: true, webPushSent, status: pushRes.status };
  } catch (err) {
    console.warn("ntfy push notification failed:", err.message);
    return { ok: webPushSent > 0, webPushSent, error: err.message };
  }
}

// API: Verify Payment & Save Order
app.post("/api/orders/verify-payment", async (req, res) => {
  try {
    const {
      demoMode,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature
    } = req.body;

    const isLiveConfigured = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
    if (isLiveConfigured && demoMode) {
      return res.status(403).json({ error: "Demo payment mode is disabled when live Razorpay is active." });
    }

    if (!razorpayOrderId) {
      return res.status(400).json({ error: "Missing order reference." });
    }

    if (!demoMode) {
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keySecret || !razorpayPaymentId || !razorpaySignature) {
        return res.status(400).json({ error: "Missing payment verification details." });
      }
      const expectedSignature = crypto
        .createHmac("sha256", keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest("hex");

      if (expectedSignature !== razorpaySignature) {
        return res.status(400).json({ error: "Payment signature verification failed." });
      }
    }

    // Consume server-stored pending order so client cannot tamper with items, delivery fee, or price
    const pending = await consumePendingOrder(razorpayOrderId);
    if (!pending) {
      return res.status(400).json({ error: "Order session expired or already processed." });
    }

    const orderRecord = {
      orderId: pending.localOrderId,
      paymentId: razorpayPaymentId || `pay_demo_${Date.now()}`,
      paymentStatus: demoMode ? "PAID (DEMO)" : "PAID",
      orderStatus: "Confirmed",
      userEmail: pending.userEmail || "",
      createdAt: new Date().toISOString(),
      customer: pending.customer,
      items: pending.items,
      addons: pending.addons,
      subtotal: pending.subtotal,
      deliveryFee: pending.deliveryFee,
      total: pending.total
    };

    await saveOrder(orderRecord);
    sendNewOrderPush(orderRecord);
    res.json({ success: true, order: orderRecord });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to verify order." });
  }
});

function getGoogleClientId() {
  return process.env.GOOGLE_CLIENT_ID || "517797546921-7ddpd07pnktls4j8kq7792fgns790cmo.apps.googleusercontent.com";
}

async function verifyGoogleIdToken(credential) {
  if (!credential) {
    throw new Error("Missing Google credential.");
  }
  const clientId = getGoogleClientId();
  const verifyRes = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
  );
  if (!verifyRes.ok) {
    throw new Error("Invalid Google token.");
  }
  const info = await verifyRes.json();
  if (info.aud !== clientId || info.email_verified !== "true" || !info.email) {
    throw new Error("Google account verification failed.");
  }
  return {
    email: info.email.toLowerCase(),
    name: info.name || info.email.split("@")[0],
    picture: info.picture || ""
  };
}

// Customer Google Auth & My Orders APIs
app.get("/api/auth/config", (req, res) => {
  res.json({ googleClientId: getGoogleClientId() });
});

app.get("/api/auth/me", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ user: getAuthenticatedUser(req) });
});

app.post("/api/auth/google", async (req, res) => {
  try {
    const info = await verifyGoogleIdToken(req.body?.credential);
    const user = {
      role: "customer",
      email: info.email,
      name: info.name,
      picture: info.picture,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 14
    };
    const token = signToken(user);
    const isProd = process.env.NODE_ENV === "production";
    res.setHeader(
      "Set-Cookie",
      `fp_user_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}${isProd ? "; Secure" : ""}`
    );
    res.json({ user: { email: user.email, name: user.name, picture: user.picture } });
  } catch (err) {
    res.status(401).json({ error: err.message || "Could not sign in with Google." });
  }
});

app.post("/api/auth/logout", (req, res) => {
  const isProd = process.env.NODE_ENV === "production";
  res.setHeader(
    "Set-Cookie",
    `fp_user_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isProd ? "; Secure" : ""}`
  );
  res.json({ success: true });
});

app.get("/api/orders/my-orders", async (req, res) => {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: "Please sign in with Google to view your orders." });
  }
  const orders = await listOrdersByUserEmail(user.email);
  res.json({ orders });
});

// API: Customer Order Status Tracking (requires Order ID + Phone)
app.get("/api/orders/track", trackOrderLimiter, async (req, res) => {
  try {
    const { orderId, phone } = req.query;
    if (!orderId || !phone) {
      return res.status(400).json({ error: "Please enter both your Order ID and 10-digit Phone Number." });
    }
    const order = await findOrderForCustomer(orderId, phone);
    if (!order) {
      return res.status(404).json({ error: "No order found matching that Order ID and Phone Number." });
    }
    res.json({
      order: {
        orderId: order.orderId,
        orderStatus: order.orderStatus || "Confirmed",
        paymentStatus: order.paymentStatus,
        createdAt: order.createdAt,
        deliveryDate: order.customer?.deliveryDate,
        deliverySlot: order.customer?.deliverySlot,
        pincode: order.customer?.pincode,
        recipientName: order.customer?.recipientName,
        items: order.items,
        addons: order.addons,
        total: order.total
      }
    });
  } catch (err) {
    console.error("Track order error:", err);
    res.status(500).json({ error: "Could not check order status." });
  }
});

// Admin Page
app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// Admin Auth & Orders APIs
app.get("/api/admin/session", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies.fp_admin_session);
  const authenticated = Boolean(payload && payload.role === "admin");
  res.json({
    authenticated,
    email: authenticated ? payload.email || "password-admin" : "",
    googleClientId: getGoogleClientId()
  });
});

app.post("/api/admin/google-login", adminLoginLimiter, async (req, res) => {
  try {
    const info = await verifyGoogleIdToken(req.body?.credential);
    const allowed = await isAdminEmail(info.email);
    if (!allowed) {
      return res.status(403).json({
        error: `Access denied: ${info.email} is not an authorized admin.`
      });
    }
    const token = signToken({
      role: "admin",
      email: info.email,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7
    });
    const isProd = process.env.NODE_ENV === "production";
    res.setHeader(
      "Set-Cookie",
      `fp_admin_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}${isProd ? "; Secure" : ""}`
    );
    res.json({ success: true, email: info.email });
  } catch (err) {
    res.status(401).json({ error: err.message || "Google admin login failed." });
  }
});

// Admin Users Management APIs
app.get("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const admins = await listAdmins();
    res.json({ admins, primaryAdmin: PRIMARY_ADMIN_EMAIL });
  } catch (err) {
    res.status(500).json({ error: "Failed to load admin users." });
  }
});

app.post("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const payload = verifyToken(cookies.fp_admin_session);
    const addedBy = payload?.email || "admin";
    const created = await addAdmin(req.body?.email, addedBy);
    res.json({ success: true, admin: created });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not add admin user." });
  }
});

app.delete("/api/admin/users/:email", requireAdmin, async (req, res) => {
  try {
    const removed = await removeAdmin(decodeURIComponent(req.params.email));
    if (!removed) {
      return res.status(404).json({ error: "Admin user not found." });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message || "Could not remove admin user." });
  }
});

app.post("/api/admin/login", adminLoginLimiter, (req, res) => {
  const configuredPassword = process.env.ADMIN_PASSWORD || (process.env.NODE_ENV === "production" ? "" : "flowerpoint123");
  if (!configuredPassword) {
    return res.status(503).json({ error: "ADMIN_PASSWORD is not configured on the server." });
  }
  const provided = String(req.body.password || "");
  if (
    provided.length !== configuredPassword.length ||
    !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(configuredPassword))
  ) {
    return res.status(401).json({ error: "Incorrect admin password." });
  }

  const token = signToken({ role: "admin", exp: Date.now() + 1000 * 60 * 60 * 24 * 7 });
  const isProd = process.env.NODE_ENV === "production";
  res.setHeader(
    "Set-Cookie",
    `fp_admin_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}${isProd ? "; Secure" : ""}`
  );
  res.json({ success: true });
});

app.get("/api/admin/push/public-key", requireAdmin, async (req, res) => {
  try {
    const publicKey = await ensureWebPushReady();
    res.json({ publicKey });
  } catch (err) {
    res.status(500).json({ error: "Could not initialize Web Push." });
  }
});

app.post("/api/admin/push/subscribe", requireAdmin, async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const payload = verifyToken(cookies.fp_admin_session);
    await savePushSubscription(req.body?.subscription, payload?.email || "");
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message || "Invalid push subscription." });
  }
});

app.post("/api/admin/test-push", requireAdmin, async (req, res) => {
  const result = await sendNewOrderPush({
    orderId: "FP-REWA-TEST",
    total: 599,
    paymentStatus: "TEST",
    items: [{ name: "Test Bouquet", qty: 1 }],
    customer: {
      recipientName: "Test Customer",
      recipientPhone: "9876543210",
      address: "Civil Lines, Rewa",
      pincode: "486001",
      deliveryDate: "Today",
      deliverySlot: "Express 2-Hour Delivery"
    }
  });
  if (!result.ok) {
    return res.status(400).json({ error: result.error || "Enable notifications in the Admin App first." });
  }
  res.json({ success: true, webPushSent: result.webPushSent });
});

app.post("/api/admin/logout", (req, res) => {
  const isProd = process.env.NODE_ENV === "production";
  res.setHeader(
    "Set-Cookie",
    `fp_admin_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isProd ? "; Secure" : ""}`
  );
  res.json({ success: true });
});

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  try {
    const orders = await listOrders();
    res.json({ orders, statuses: ALLOWED_STATUSES });
  } catch (err) {
    console.error("Failed to list orders:", err);
    res.status(500).json({ error: "Failed to load orders." });
  }
});

app.patch("/api/admin/orders/:orderId", requireAdmin, async (req, res) => {
  try {
    const { orderStatus } = req.body;
    if (!ALLOWED_STATUSES.includes(orderStatus)) {
      return res.status(400).json({ error: "Invalid order status." });
    }
    const updated = await updateOrderStatus(req.params.orderId, orderStatus);
    if (!updated) {
      return res.status(404).json({ error: "Order not found." });
    }
    res.json({ success: true, order: updated });
  } catch (err) {
    console.error("Failed to update order:", err);
    res.status(500).json({ error: "Failed to update order." });
  }
});

// Admin Product Management APIs
function sanitizeImage(img) {
  const s = String(img || "").trim();
  if (!s) return "/images/red-roses.svg";
  if (
    s.startsWith("/images/") ||
    s.startsWith("https://") ||
    /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)
  ) {
    return s;
  }
  return "/images/red-roses.svg";
}

app.get("/api/admin/products", requireAdmin, async (req, res) => {
  try {
    const products = await listProducts();
    res.json({ products });
  } catch (err) {
    console.error("Failed to load admin products:", err);
    res.status(500).json({ error: "Failed to load products." });
  }
});

app.post("/api/admin/products", requireAdmin, async (req, res) => {
  try {
    const { name, category, occasions, price, originalPrice, badge, deliveryTag, description, image, inStock } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: "Product name is required." });
    }
    const parsedPrice = parseInt(price, 10);
    if (!parsedPrice || parsedPrice < 1) {
      return res.status(400).json({ error: "Valid price (₹) is required." });
    }
    const parsedOriginal = parseInt(originalPrice, 10) || parsedPrice;
    const slug = String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32);
    const id = `${slug || "bouquet"}-${Date.now().toString().slice(-4)}`;

    const occasionsList = Array.isArray(occasions)
      ? occasions
      : String(occasions || "Birthday, Anniversary")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    const created = await createProduct({
      id,
      name: String(name).trim(),
      category: String(category || "Bouquets").trim(),
      occasions: occasionsList,
      price: parsedPrice,
      originalPrice: parsedOriginal,
      badge: String(badge || "Fresh").trim(),
      deliveryTag: String(deliveryTag || "Same-Day").trim(),
      rating: 5.0,
      reviews: 1,
      image: sanitizeImage(image),
      description: String(description || "").trim(),
      inStock: inStock !== false
    });

    res.json({ success: true, product: created });
  } catch (err) {
    console.error("Failed to create product:", err);
    res.status(500).json({ error: "Failed to create product." });
  }
});

app.patch("/api/admin/products/:id", requireAdmin, async (req, res) => {
  try {
    const allowed = {};
    const b = req.body || {};
    if (b.name !== undefined) allowed.name = String(b.name).trim();
    if (b.category !== undefined) allowed.category = String(b.category).trim();
    if (b.occasions !== undefined) {
      allowed.occasions = Array.isArray(b.occasions)
        ? b.occasions
        : String(b.occasions).split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (b.price !== undefined) {
      const p = parseInt(b.price, 10);
      if (!p || p < 1) return res.status(400).json({ error: "Invalid price." });
      allowed.price = p;
    }
    if (b.originalPrice !== undefined) {
      const op = parseInt(b.originalPrice, 10);
      if (op > 0) allowed.originalPrice = op;
    }
    if (b.badge !== undefined) allowed.badge = String(b.badge).trim();
    if (b.deliveryTag !== undefined) allowed.deliveryTag = String(b.deliveryTag).trim();
    if (b.description !== undefined) allowed.description = String(b.description).trim();
    if (b.image !== undefined) allowed.image = sanitizeImage(b.image);
    if (b.inStock !== undefined) allowed.inStock = Boolean(b.inStock);

    const updated = await updateProduct(req.params.id, allowed);
    if (!updated) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true, product: updated });
  } catch (err) {
    console.error("Failed to update product:", err);
    res.status(500).json({ error: "Failed to update product." });
  }
});

app.delete("/api/admin/products/:id", requireAdmin, async (req, res) => {
  try {
    const deleted = await deleteProduct(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: "Product not found." });
    }
    res.json({ success: true });
  } catch (err) {
    console.error("Failed to delete product:", err);
    res.status(500).json({ error: "Failed to delete product." });
  }
});

async function startServer() {
  await initDb();
  await ensureWebPushReady();
  app.listen(PORT, () => {
    console.log(`FlowerPoint Rewa running at ${SITE_URL}`);
    if (!process.env.RAZORPAY_KEY_ID) {
      console.log("Running in Demo Payment Mode. Add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env for live UPI/Card payments.");
    }

    // Keep-alive ping every 14 minutes in production when SITE_URL is public HTTPS
    if (process.env.NODE_ENV === "production" && process.env.SITE_URL && process.env.SITE_URL.startsWith("https://")) {
      const healthUrl = `${process.env.SITE_URL.replace(/\/$/, "")}/health`;
      setInterval(() => {
        fetch(healthUrl)
          .then((r) => console.log(`Keep-alive ping ${healthUrl} -> ${r.status}`))
          .catch((err) => console.warn("Keep-alive ping failed:", err.message));
      }, 14 * 60 * 1000);
    }
  });
}

startServer().catch((err) => {
  console.error("Startup failed:", err);
  process.exit(1);
});
