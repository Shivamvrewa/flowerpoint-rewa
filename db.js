const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const ORDERS_FILE = path.join(__dirname, "data", "orders.json");
const PENDING_FILE = path.join(__dirname, "data", "pending_orders.json");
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
      customer JSONB NOT NULL,
      items JSONB NOT NULL,
      addons JSONB NOT NULL DEFAULT '[]'::jsonb,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS pending_orders (
      razorpay_order_id TEXT PRIMARY KEY,
      local_order_id TEXT NOT NULL,
      customer JSONB NOT NULL,
      items JSONB NOT NULL,
      addons JSONB NOT NULL DEFAULT '[]'::jsonb,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  console.log("Connected to PostgreSQL and verified orders & pending_orders tables.");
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
    orderStatus: order.orderStatus || "Confirmed"
  };

  if (usePostgres()) {
    const db = getPool();
    await db.query(
      `INSERT INTO orders (order_id, payment_id, payment_status, order_status, customer, items, addons, subtotal, delivery_fee, total, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10, $11)`,
      [
        orderWithStatus.orderId,
        orderWithStatus.paymentId,
        orderWithStatus.paymentStatus,
        orderWithStatus.orderStatus,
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

async function savePendingOrder(pending) {
  if (usePostgres()) {
    const db = getPool();
    await db.query(
      `INSERT INTO pending_orders (razorpay_order_id, local_order_id, customer, items, addons, subtotal, delivery_fee, total)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7, $8)
       ON CONFLICT (razorpay_order_id) DO NOTHING`,
      [
        pending.razorpayOrderId,
        pending.localOrderId,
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

module.exports = {
  initDb,
  saveOrder,
  listOrders,
  updateOrderStatus,
  savePendingOrder,
  consumePendingOrder
};
