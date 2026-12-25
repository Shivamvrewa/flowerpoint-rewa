require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { REWA_PINCODES, PRODUCTS, ADDONS } = require("./data/products");

const app = express();
const PORT = process.env.PORT || 3000;
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ORDERS_FILE = path.join(__dirname, "data", "orders.json");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function readOrders() {
  try {
    if (!fs.existsSync(ORDERS_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(ORDERS_FILE, "utf8");
    return raw ? JSON.parse(raw) : [];
  } catch (err) {
    console.error("Failed to read orders:", err);
    return [];
  }
}

function saveOrder(order) {
  const orders = readOrders();
  orders.unshift(order);
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), "utf8");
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
  const deliveryFee = pinInfo ? pinInfo.deliveryFee : 49;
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
      message: `We currently deliver across Rewa (486001, 486002, 486003, 486005, 486006). Call us for special nearby deliveries!`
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
    return res.json({
      demoMode: true,
      razorpayOrderId: `order_demo_${Date.now()}`,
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
app.post("/api/orders/verify-payment", (req, res) => {
  try {
    const {
      demoMode,
      localOrderId,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      items,
      addons,
      customer
    } = req.body;

    const totals = calculateOrderTotals(items, addons, customer.pincode);

    if (!demoMode) {
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keySecret || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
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

    const orderRecord = {
      orderId: localOrderId,
      paymentId: razorpayPaymentId || `pay_demo_${Date.now()}`,
      paymentStatus: demoMode ? "PAID (DEMO)" : "PAID",
      createdAt: new Date().toISOString(),
      customer,
      items: totals.resolvedItems,
      addons: totals.resolvedAddons,
      subtotal: totals.subtotal,
      deliveryFee: totals.deliveryFee,
      total: totals.total
    };

    saveOrder(orderRecord);
    res.json({ success: true, order: orderRecord });
  } catch (err) {
    res.status(400).json({ error: err.message || "Failed to verify order." });
  }
});

app.listen(PORT, () => {
  console.log(`FlowerPoint Rewa running at ${SITE_URL}`);
  if (!process.env.RAZORPAY_KEY_ID) {
    console.log("Running in Demo Payment Mode. Add RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in .env for live UPI/Card payments.");
  }
});
