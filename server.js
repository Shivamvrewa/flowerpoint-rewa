require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const path = require("path");
const { REWA_PINCODES, PRODUCTS, ADDONS } = require("./data/products");
const { initDb, saveOrder, listOrders, updateOrderStatus, savePendingOrder, consumePendingOrder } = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ALLOWED_STATUSES = ["Confirmed", "Preparing", "Out for Delivery", "Delivered", "Cancelled"];

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.RAZORPAY_KEY_SECRET || "fp-rewa-dev-secret";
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

function calculateOrderTotals(items = [], addonIds = [], pincode = "") {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Cart is empty.");
  }

  let subtotal = 0;
  const resolvedItems = items.map((entry) => {
    const product = PRODUCTS.find((p) => p.id === entry.id);
    if (!product) {
      throw new Error(`Invalid product: ${entry.id}`);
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

// SEO: Dynamic robots.txt
app.get("/robots.txt", (req, res) => {
  const baseUrl = getSiteUrl(req);
  res.type("text/plain");
  res.send(
    `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${baseUrl}/sitemap.xml\n`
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
app.get("/api/products", (req, res) => {
  const { occasion, category, search } = req.query;
  let filtered = PRODUCTS;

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

    const totals = calculateOrderTotals(items, addons, customer.pincode);
    const localOrderId = `FP-REWA-${Date.now().toString().slice(-6)}`;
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
        customer,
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
      customer,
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
      createdAt: new Date().toISOString(),
      customer: pending.customer,
      items: pending.items,
      addons: pending.addons,
      subtotal: pending.subtotal,
      deliveryFee: pending.deliveryFee,
      total: pending.total
    };

    await saveOrder(orderRecord);
    res.json({ success: true, order: orderRecord });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to verify order." });
  }
});

// Admin Page
app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

// Admin Auth & Orders APIs
app.get("/api/admin/session", (req, res) => {
  res.json({ authenticated: isAdminAuthenticated(req) });
});

app.post("/api/admin/login", (req, res) => {
  const configuredPassword = process.env.ADMIN_PASSWORD || "flowerpoint123";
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

app.post("/api/admin/logout", (req, res) => {
  res.setHeader("Set-Cookie", "fp_admin_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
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

async function startServer() {
  await initDb();
  app.listen(PORT, () => {
    console.log(`FlowerPoint Rewa running at ${SITE_URL}`);
    if (!process.env.RAZORPAY_KEY_ID) {
      console.log("Running in Demo Payment Mode. Add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env for live UPI/Card payments.");
    }
  });
}

startServer().catch((err) => {
  console.error("Startup failed:", err);
  process.exit(1);
});
