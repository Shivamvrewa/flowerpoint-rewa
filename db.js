const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");
const { PRODUCTS: SEED_PRODUCTS } = require("./data/products");

const ORDERS_FILE = path.join(__dirname, "data", "orders.json");
const PENDING_FILE = path.join(__dirname, "data", "pending_orders.json");
const PRODUCTS_FILE = path.join(__dirname, "data", "products.json");
const ADMINS_FILE = path.join(__dirname, "data", "admins.json");
const PUSH_SUBS_FILE = path.join(__dirname, "data", "push_subscriptions.json");
const VAPID_FILE = path.join(__dirname, "data", "vapid.json");
const PRIMARY_ADMIN_EMAIL = "shivamvr1998@gmail.com";
let pool = null;

function usePostgres() {
  return Boolean(process.env.DATABASE_URL);
}

function getPool() {
  if (!pool && usePostgres()) {
    const isLocal = process.env.DATABASE_URL.includes("localhost") || process.env.DATABASE_URL.includes("127.0.0.1");
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: isLocal ? false : { rejectUnauthorized: false }
    });
  }
  return pool;
}

async function initDb() {
  if (!usePostgres()) {
    console.log("DATABASE_URL not set — using local data/orders.json fallback.");
    return;
  }

  const db = getPool();
  await db.query(`
    CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      order_status TEXT NOT NULL DEFAULT 'Confirmed',
      user_email TEXT NOT NULL DEFAULT '',
      customer JSONB NOT NULL,
      items JSONB NOT NULL,
      addons JSONB NOT NULL DEFAULT '[]'::jsonb,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS user_email TEXT NOT NULL DEFAULT '';`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS pending_orders (
      razorpay_order_id TEXT PRIMARY KEY,
      local_order_id TEXT NOT NULL,
      user_email TEXT NOT NULL DEFAULT '',
      customer JSONB NOT NULL,
      items JSONB NOT NULL,
      addons JSONB NOT NULL DEFAULT '[]'::jsonb,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db.query(`ALTER TABLE pending_orders ADD COLUMN IF NOT EXISTS user_email TEXT NOT NULL DEFAULT '';`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Bouquets',
      occasions JSONB NOT NULL DEFAULT '[]'::jsonb,
      price INTEGER NOT NULL,
      original_price INTEGER NOT NULL,
      badge TEXT NOT NULL DEFAULT 'Fresh',
      delivery_tag TEXT NOT NULL DEFAULT 'Same-Day',
      rating NUMERIC(2,1) NOT NULL DEFAULT 4.9,
      reviews INTEGER NOT NULL DEFAULT 1,
      image TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      in_stock BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const countRes = await db.query("SELECT COUNT(*)::int AS cnt FROM products");
  if (countRes.rows[0].cnt === 0) {
    for (const p of SEED_PRODUCTS) {
      await db.query(
        `INSERT INTO products (id, name, category, occasions, price, original_price, badge, delivery_tag, rating, reviews, image, description, in_stock)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO NOTHING`,
        [
          p.id,
          p.name,
          p.category,
          JSON.stringify(p.occasions || []),
          p.price,
          p.originalPrice || p.price,
          p.badge || "Fresh",
          p.deliveryTag || "Same-Day",
          p.rating || 4.9,
          p.reviews || 1,
          p.image,
          p.description || "",
          p.inStock !== false
        ]
      );
    }
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS admins (
      email TEXT PRIMARY KEY,
      added_by TEXT NOT NULL DEFAULT 'system',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const seedAdmins = new Set([PRIMARY_ADMIN_EMAIL]);
  for (const e of String(process.env.ADMIN_EMAILS || "").split(",")) {
    const clean = e.trim().toLowerCase();
    if (clean) seedAdmins.add(clean);
  }
  for (const email of seedAdmins) {
    await db.query(
      "INSERT INTO admins (email, added_by) VALUES ($1, 'system') ON CONFLICT (email) DO NOTHING",
      [email]
    );
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      subscription JSONB NOT NULL,
      admin_email TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL
    );
  `);

  const cakeSeeded = await db.query("SELECT 1 FROM app_settings WHERE key = 'cake_products_seeded'");
  if (cakeSeeded.rowCount === 0) {
    const cakeIds = ["roses-chocolate-cake", "mixed-bouquet-butterscotch", "chocolate-truffle-cake"];
    for (const p of SEED_PRODUCTS.filter((item) => cakeIds.includes(item.id))) {
      await db.query(
        `INSERT INTO products (id, name, category, occasions, price, original_price, badge, delivery_tag, rating, reviews, image, description, in_stock)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO NOTHING`,
        [
          p.id,
          p.name,
          p.category,
          JSON.stringify(p.occasions || []),
          p.price,
          p.originalPrice || p.price,
          p.badge || "Fresh",
          p.deliveryTag || "Same-Day",
          p.rating || 4.9,
          p.reviews || 1,
          p.image,
          p.description || "",
          p.inStock !== false
        ]
      );
    }
    await db.query(
      "INSERT INTO app_settings (key, value) VALUES ('cake_products_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING"
    );
  }

  console.log("Connected to PostgreSQL and verified orders, pending_orders, products, admins & push tables.");
}

function readLocalOrders() {
  try {
    if (!fs.existsSync(ORDERS_FILE)) return [];
    const raw = fs.readFileSync(ORDERS_FILE, "utf8");
    return raw ? JSON.parse(raw) : [];
  } catch (err) {
    console.error("Failed to read local orders:", err);
    return [];
  }
}

function writeLocalOrders(orders) {
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), "utf8");
}

function mapRowToOrder(row) {
  return {
    orderId: row.order_id,
    paymentId: row.payment_id,
    paymentStatus: row.payment_status,
    orderStatus: row.order_status,
    userEmail: row.user_email || "",
    customer: row.customer,
    items: row.items,
    addons: row.addons,
    subtotal: row.subtotal,
    deliveryFee: row.delivery_fee,
    total: row.total,
    createdAt: row.created_at
  };
}

async function saveOrder(order) {
  const orderWithStatus = {
    ...order,
    userEmail: order.userEmail || "",
    orderStatus: order.orderStatus || "Confirmed"
  };

  if (usePostgres()) {
    const db = getPool();
    await db.query(
      `INSERT INTO orders (order_id, payment_id, payment_status, order_status, user_email, customer, items, addons, subtotal, delivery_fee, total, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10, $11, $12)`,
      [
        orderWithStatus.orderId,
        orderWithStatus.paymentId,
        orderWithStatus.paymentStatus,
        orderWithStatus.orderStatus,
        orderWithStatus.userEmail,
        JSON.stringify(orderWithStatus.customer),
        JSON.stringify(orderWithStatus.items),
        JSON.stringify(orderWithStatus.addons || []),
        orderWithStatus.subtotal,
        orderWithStatus.deliveryFee,
        orderWithStatus.total,
        orderWithStatus.createdAt || new Date().toISOString()
      ]
    );
    return orderWithStatus;
  }

  const orders = readLocalOrders();
  orders.unshift(orderWithStatus);
  writeLocalOrders(orders);
  return orderWithStatus;
}

async function listOrders() {
  if (usePostgres()) {
    const db = getPool();
    const result = await db.query("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200");
    return result.rows.map(mapRowToOrder);
  }
  return readLocalOrders();
}

async function updateOrderStatus(orderId, orderStatus) {
  if (usePostgres()) {
    const db = getPool();
    const result = await db.query(
      "UPDATE orders SET order_status = $1 WHERE order_id = $2 RETURNING *",
      [orderStatus, orderId]
    );
    return result.rows[0] ? mapRowToOrder(result.rows[0]) : null;
  }

  const orders = readLocalOrders();
  const target = orders.find((o) => o.orderId === orderId);
  if (!target) return null;
  target.orderStatus = orderStatus;
  writeLocalOrders(orders);
  return target;
}

function normalizePhone10(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.slice(-10);
}

async function findOrderForCustomer(orderId, phone) {
  const cleanId = String(orderId || "").trim().toUpperCase();
  const cleanPhone = normalizePhone10(phone);
  if (!cleanId || cleanPhone.length !== 10) return null;

  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT * FROM orders WHERE UPPER(order_id) = $1", [cleanId]);
    const row = res.rows[0];
    if (!row) return null;
    const order = mapRowToOrder(row);
    const sender10 = normalizePhone10(order.customer?.senderPhone);
    const recipient10 = normalizePhone10(order.customer?.recipientPhone);
    if (sender10 !== cleanPhone && recipient10 !== cleanPhone) return null;
    return order;
  }

  const orders = readLocalOrders();
  const found = orders.find((o) => String(o.orderId || "").toUpperCase() === cleanId);
  if (!found) return null;
  const sender10 = normalizePhone10(found.customer?.senderPhone);
  const recipient10 = normalizePhone10(found.customer?.recipientPhone);
  if (sender10 !== cleanPhone && recipient10 !== cleanPhone) return null;
  return found;
}

async function savePendingOrder(pending) {
  if (usePostgres()) {
    const db = getPool();
    await db.query(
      `INSERT INTO pending_orders (razorpay_order_id, local_order_id, user_email, customer, items, addons, subtotal, delivery_fee, total)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8, $9)
       ON CONFLICT (razorpay_order_id) DO NOTHING`,
      [
        pending.razorpayOrderId,
        pending.localOrderId,
        pending.userEmail || "",
        JSON.stringify(pending.customer),
        JSON.stringify(pending.items),
        JSON.stringify(pending.addons || []),
        pending.subtotal,
        pending.deliveryFee,
        pending.total
      ]
    );
    return;
  }

  let map = {};
  try {
    if (fs.existsSync(PENDING_FILE)) {
      map = JSON.parse(fs.readFileSync(PENDING_FILE, "utf8") || "{}");
    }
  } catch {
    map = {};
  }
  map[pending.razorpayOrderId] = pending;
  fs.writeFileSync(PENDING_FILE, JSON.stringify(map, null, 2), "utf8");
}

async function consumePendingOrder(razorpayOrderId) {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query(
      "DELETE FROM pending_orders WHERE razorpay_order_id = $1 RETURNING *",
      [razorpayOrderId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      razorpayOrderId: row.razorpay_order_id,
      localOrderId: row.local_order_id,
      userEmail: row.user_email || "",
      customer: row.customer,
      items: row.items,
      addons: row.addons,
      subtotal: row.subtotal,
      deliveryFee: row.delivery_fee,
      total: row.total
    };
  }

  let map = {};
  try {
    if (fs.existsSync(PENDING_FILE)) {
      map = JSON.parse(fs.readFileSync(PENDING_FILE, "utf8") || "{}");
    }
  } catch {
    return null;
  }
  const found = map[razorpayOrderId] || null;
  if (found) {
    delete map[razorpayOrderId];
    fs.writeFileSync(PENDING_FILE, JSON.stringify(map, null, 2), "utf8");
  }
  return found;
}

function readLocalProducts() {
  try {
    if (!fs.existsSync(PRODUCTS_FILE)) {
      const seeded = SEED_PRODUCTS.map((p) => ({ ...p, inStock: true }));
      fs.writeFileSync(PRODUCTS_FILE, JSON.stringify(seeded, null, 2), "utf8");
      return seeded;
    }
    const raw = fs.readFileSync(PRODUCTS_FILE, "utf8");
    return raw ? JSON.parse(raw) : [];
  } catch (err) {
    console.error("Failed to read local products:", err);
    return SEED_PRODUCTS.map((p) => ({ ...p, inStock: true }));
  }
}

function writeLocalProducts(products) {
  fs.writeFileSync(PRODUCTS_FILE, JSON.stringify(products, null, 2), "utf8");
}

function mapRowToProduct(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    occasions: row.occasions || [],
    price: Number(row.price),
    originalPrice: Number(row.original_price),
    badge: row.badge,
    deliveryTag: row.delivery_tag,
    rating: Number(row.rating),
    reviews: Number(row.reviews),
    image: row.image,
    description: row.description,
    inStock: Boolean(row.in_stock)
  };
}

async function listProducts() {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT * FROM products ORDER BY created_at DESC");
    return res.rows.map(mapRowToProduct);
  }
  return readLocalProducts();
}

async function getProductById(id) {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT * FROM products WHERE id = $1", [id]);
    return res.rows[0] ? mapRowToProduct(res.rows[0]) : null;
  }
  return readLocalProducts().find((p) => p.id === id) || null;
}

async function createProduct(product) {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query(
      `INSERT INTO products (id, name, category, occasions, price, original_price, badge, delivery_tag, rating, reviews, image, description, in_stock)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        product.id,
        product.name,
        product.category,
        JSON.stringify(product.occasions || []),
        product.price,
        product.originalPrice,
        product.badge,
        product.deliveryTag,
        product.rating || 5.0,
        product.reviews || 1,
        product.image,
        product.description,
        product.inStock !== false
      ]
    );
    return mapRowToProduct(res.rows[0]);
  }

  const products = readLocalProducts();
  products.unshift(product);
  writeLocalProducts(products);
  return product;
}

async function updateProduct(id, updates) {
  if (usePostgres()) {
    const existing = await getProductById(id);
    if (!existing) return null;
    const merged = { ...existing, ...updates };
    const db = getPool();
    const res = await db.query(
      `UPDATE products
       SET name = $1, category = $2, occasions = $3::jsonb, price = $4, original_price = $5,
           badge = $6, delivery_tag = $7, image = $8, description = $9, in_stock = $10
       WHERE id = $11 RETURNING *`,
      [
        merged.name,
        merged.category,
        JSON.stringify(merged.occasions || []),
        merged.price,
        merged.originalPrice,
        merged.badge,
        merged.deliveryTag,
        merged.image,
        merged.description,
        Boolean(merged.inStock),
        id
      ]
    );
    return res.rows[0] ? mapRowToProduct(res.rows[0]) : null;
  }

  const products = readLocalProducts();
  const idx = products.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  products[idx] = { ...products[idx], ...updates };
  writeLocalProducts(products);
  return products[idx];
}

async function deleteProduct(id) {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("DELETE FROM products WHERE id = $1 RETURNING id", [id]);
    return res.rowCount > 0;
  }

  const products = readLocalProducts();
  const next = products.filter((p) => p.id !== id);
  if (next.length === products.length) return false;
  writeLocalProducts(next);
  return true;
}

async function listOrdersByUserEmail(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return [];
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query(
      "SELECT * FROM orders WHERE LOWER(user_email) = $1 ORDER BY created_at DESC LIMIT 50",
      [cleanEmail]
    );
    return res.rows.map(mapRowToOrder);
  }
  return readLocalOrders().filter((o) => String(o.userEmail || "").toLowerCase() === cleanEmail);
}

function readLocalAdmins() {
  try {
    if (!fs.existsSync(ADMINS_FILE)) {
      const seeded = [{ email: PRIMARY_ADMIN_EMAIL, addedBy: "system", createdAt: new Date().toISOString() }];
      fs.writeFileSync(ADMINS_FILE, JSON.stringify(seeded, null, 2), "utf8");
      return seeded;
    }
    const raw = fs.readFileSync(ADMINS_FILE, "utf8");
    const list = raw ? JSON.parse(raw) : [];
    if (!list.some((a) => a.email === PRIMARY_ADMIN_EMAIL)) {
      list.unshift({ email: PRIMARY_ADMIN_EMAIL, addedBy: "system", createdAt: new Date().toISOString() });
    }
    return list;
  } catch {
    return [{ email: PRIMARY_ADMIN_EMAIL, addedBy: "system", createdAt: new Date().toISOString() }];
  }
}

function writeLocalAdmins(admins) {
  fs.writeFileSync(ADMINS_FILE, JSON.stringify(admins, null, 2), "utf8");
}

async function isAdminEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean) return false;
  if (clean === PRIMARY_ADMIN_EMAIL) return true;
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT 1 FROM admins WHERE LOWER(email) = $1", [clean]);
    return res.rowCount > 0;
  }
  return readLocalAdmins().some((a) => String(a.email).toLowerCase() === clean);
}

async function listAdmins() {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT email, added_by, created_at FROM admins ORDER BY created_at ASC");
    return res.rows.map((r) => ({ email: r.email, addedBy: r.added_by, createdAt: r.created_at }));
  }
  return readLocalAdmins();
}

async function addAdmin(email, addedBy = "admin") {
  const clean = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new Error("Please enter a valid Gmail/email address.");
  }
  if (usePostgres()) {
    const db = getPool();
    await db.query(
      "INSERT INTO admins (email, added_by) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING",
      [clean, addedBy]
    );
    return { email: clean, addedBy };
  }
  const admins = readLocalAdmins();
  if (!admins.some((a) => a.email === clean)) {
    admins.push({ email: clean, addedBy, createdAt: new Date().toISOString() });
    writeLocalAdmins(admins);
  }
  return { email: clean, addedBy };
}

async function removeAdmin(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (clean === PRIMARY_ADMIN_EMAIL) {
    throw new Error("Primary owner admin cannot be removed.");
  }
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("DELETE FROM admins WHERE LOWER(email) = $1", [clean]);
    return res.rowCount > 0;
  }
  const admins = readLocalAdmins();
  const next = admins.filter((a) => String(a.email).toLowerCase() !== clean);
  if (next.length === admins.length) return false;
  writeLocalAdmins(next);
  return true;
}

async function getOrCreateVapidKeys(webpush) {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY
    };
  }

  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT value FROM app_settings WHERE key = 'vapid_keys'");
    if (res.rows[0]?.value?.publicKey && res.rows[0]?.value?.privateKey) {
      return res.rows[0].value;
    }
    const keys = webpush.generateVAPIDKeys();
    await db.query(
      "INSERT INTO app_settings (key, value) VALUES ('vapid_keys', $1::jsonb) ON CONFLICT (key) DO NOTHING",
      [JSON.stringify(keys)]
    );
    const check = await db.query("SELECT value FROM app_settings WHERE key = 'vapid_keys'");
    return check.rows[0]?.value || keys;
  }

  try {
    if (fs.existsSync(VAPID_FILE)) {
      const saved = JSON.parse(fs.readFileSync(VAPID_FILE, "utf8") || "null");
      if (saved?.publicKey && saved?.privateKey) return saved;
    }
  } catch {}
  const keys = webpush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2), "utf8");
  return keys;
}

async function savePushSubscription(subscription, adminEmail = "") {
  if (!subscription || !subscription.endpoint) {
    throw new Error("Invalid push subscription.");
  }
  if (usePostgres()) {
    const db = getPool();
    await db.query(
      `INSERT INTO push_subscriptions (endpoint, subscription, admin_email)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (endpoint) DO UPDATE SET subscription = EXCLUDED.subscription, admin_email = EXCLUDED.admin_email`,
      [subscription.endpoint, JSON.stringify(subscription), adminEmail]
    );
    return;
  }
  let subs = [];
  try {
    if (fs.existsSync(PUSH_SUBS_FILE)) {
      subs = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, "utf8") || "[]");
    }
  } catch {
    subs = [];
  }
  const idx = subs.findIndex((s) => s.endpoint === subscription.endpoint);
  const record = { endpoint: subscription.endpoint, subscription, adminEmail };
  if (idx >= 0) subs[idx] = record;
  else subs.push(record);
  fs.writeFileSync(PUSH_SUBS_FILE, JSON.stringify(subs, null, 2), "utf8");
}

async function listPushSubscriptions() {
  if (usePostgres()) {
    const db = getPool();
    const res = await db.query("SELECT subscription FROM push_subscriptions");
    return res.rows.map((r) => r.subscription);
  }
  try {
    if (!fs.existsSync(PUSH_SUBS_FILE)) return [];
    const subs = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, "utf8") || "[]");
    return subs.map((s) => s.subscription);
  } catch {
    return [];
  }
}

async function deletePushSubscription(endpoint) {
  if (!endpoint) return;
  if (usePostgres()) {
    const db = getPool();
    await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
    return;
  }
  try {
    if (!fs.existsSync(PUSH_SUBS_FILE)) return;
    const subs = JSON.parse(fs.readFileSync(PUSH_SUBS_FILE, "utf8") || "[]");
    fs.writeFileSync(
      PUSH_SUBS_FILE,
      JSON.stringify(subs.filter((s) => s.endpoint !== endpoint), null, 2),
      "utf8"
    );
  } catch {}
}

module.exports = {
  initDb,
  saveOrder,
  listOrders,
  updateOrderStatus,
  findOrderForCustomer,
  listOrdersByUserEmail,
  savePendingOrder,
  consumePendingOrder,
  listProducts,
  getProductById,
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
};
