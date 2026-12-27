import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPurchasing } from "./purchasing.mjs";
import { createPayables } from "./payables.mjs";
import { createReceivables } from "./receivables.mjs";
import { createProduction } from "./production.mjs";
import { createProductionMaterials } from "./production-materials.mjs";
import "../dist/demo-data.js";

const { products, seedSales } = globalThis.hmDemoData;
const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const currencyIncrement = { JOD: 1, USD: 10, ILS: 10 };

export class OperationError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function requireInput(condition, code = "invalid", status = 400) {
  if (!condition) throw new OperationError(code, status);
}

function text(value, max) {
  const result = typeof value === "string" ? value.trim() : "";
  requireInput(result.length > 0 && result.length <= max);
  return result;
}

function quantity(value, max = 1000000) {
  requireInput(Number.isSafeInteger(value) && value > 0 && value <= max);
  return value;
}

function amount(value, currency, minimum = 1) {
  requireInput(Object.hasOwn(currencyIncrement, currency) && Number.isSafeInteger(value) &&
    value >= minimum && value <= 1000000000 && value % currencyIncrement[currency] === 0);
  return value;
}

function calendarDate(value) {
  requireInput(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));
  const date = new Date(`${value}T00:00:00Z`);
  requireInput(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value);
  return value;
}

export function createOperationsDatabase(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(schema);
  db.exec("PRAGMA busy_timeout = 5000");

  const revision = db.prepare("SELECT revision FROM operation_revision WHERE id = 1");
  const insertSale = db.prepare(`INSERT INTO sales (
    order_id, product, customer, quantity, total, received, currency, payment, shift, status,
    check_number, bank, due_date, check_status, recorded_at, supervisor_at, accounting_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const selectSales = db.prepare(`SELECT id, order_id AS orderId, product, customer, quantity, total, received, currency,
    payment, shift, status, check_number AS checkNumber, bank, due_date AS dueDate, check_status AS checkStatus,
    recorded_at AS recordedAt, supervisor_at AS supervisorAt, accounting_at AS accountingAt, cleared_at AS clearedAt
    FROM sales ORDER BY id DESC`);
  const orderProjection = `SELECT o.id, o.product, o.customer, o.quantity, o.total, o.currency, o.reserved,
    o.created_at AS createdAt, o.cancelled_at AS cancelledAt, s.id AS saleId,
    COALESCE((SELECT SUM(r.quantity) FROM production_receipts r WHERE r.order_id = o.id), 0) AS produced
    FROM orders o LEFT JOIN sales s ON s.order_id = o.id`;
  const selectOrders = db.prepare(`${orderProjection} ORDER BY o.id DESC`);
  const selectProductOrders = db.prepare(`${orderProjection} WHERE o.product = ?`);
  const findOrder = db.prepare(`${orderProjection} WHERE o.id = ?`);
  const sold = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS total FROM sales WHERE product = ?");
  const requestById = db.prepare("SELECT command, result_id AS resultId FROM operation_requests WHERE id = ?");
  const saveRequest = db.prepare("INSERT INTO operation_requests (id, command, result_id) VALUES (?, ?, ?)");
  const saveOrder = db.prepare(`INSERT INTO orders (id, product, customer, quantity, reserved, total, currency, created_at)
    VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM orders), ?, ?, ?, ?, ?, ?, ?)`);
  const cancelOrder = db.prepare("UPDATE orders SET cancelled_at = ? WHERE id = ?");
  const findSale = db.prepare("SELECT id, status, payment, check_status AS checkStatus FROM sales WHERE id = ?");
  const findCheque = db.prepare("SELECT id FROM sales WHERE payment = 'check' AND bank = ? AND check_number = ?");
  const saleActions = {
    match: ["supervisor", db.prepare("UPDATE sales SET status = 'accounting', supervisor_at = ? WHERE id = ?")],
    review: ["accounting", db.prepare("UPDATE sales SET status = 'reviewed', accounting_at = ? WHERE id = ?")],
    clear: ["reviewed", db.prepare("UPDATE sales SET check_status = 'cleared', cleared_at = ? WHERE id = ?")]
  };
  const purchasing = createPurchasing(db, { requireInput, text, quantity, amount });
  const payables = createPayables(db, { requireInput, text, amount, calendarDate });
  const receivables = createReceivables(db, { requireInput, text, amount, calendarDate });
  const production = createProduction(db, { requireInput, text, quantity, calendarDate, openOrder, remaining });
  const materials = createProductionMaterials(db, { requireInput, receivedForProduct: purchasing.receivedForProduct });

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  transaction(() => {
    const columns = db.prepare("PRAGMA table_info(products)").all().map((column) => column.name);
    if (!columns.includes("kind")) db.exec("ALTER TABLE products ADD COLUMN kind TEXT NOT NULL DEFAULT 'finished' CHECK (kind IN ('finished', 'material', 'packaging'))");
    if (!columns.includes("unit")) db.exec("ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'piece' CHECK (unit IN ('piece', 'bag'))");
    const productInsert = db.prepare("INSERT OR IGNORE INTO products (id, name, opening, threshold, kind, unit) VALUES (?, ?, ?, ?, ?, ?)");
    for (const product of products) productInsert.run(product.id, product.name, product.opening, product.threshold, product.kind ?? "finished", product.unit ?? "piece");
    purchasing.initialize();
    production.initialize();
    materials.initialize();
    if (revision.get()) return;
    const seedInsert = db.prepare(`INSERT INTO sales (
      id, product, customer, quantity, total, received, currency, payment, shift, status,
      check_number, bank, due_date, check_status, recorded_at, supervisor_at, accounting_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'JOD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const sale of seedSales) {
      seedInsert.run(sale.id, sale.product, sale.customer, sale.quantity, sale.total, sale.received,
        sale.payment, sale.shift, sale.status, sale.checkNumber ?? null, sale.bank ?? null, sale.dueDate ?? null,
        sale.checkStatus ?? null, sale.recordedAt, sale.supervisorAt ?? null, sale.accountingAt ?? null);
    }
    db.exec("INSERT INTO operation_revision (id, revision) VALUES (1, 0)");
  });

  const findProduct = db.prepare("SELECT opening, kind FROM products WHERE id = ?");

  function requireFinished(product) {
    requireInput(findProduct.get(product)?.kind === "finished");
  }

  function stock(product) {
    const base = findProduct.get(product);
    requireInput(base);
    const raw = materials.warehouseStock(product);
    if (raw) {
      const kilograms = raw.onHandGrams / 1000;
      return { onHand: kilograms, reserved: 0, available: kilograms, threshold: raw.thresholdGrams / 1000, unit: "kg" };
    }
    const orders = selectProductOrders.all(product);
    const onHand = base.opening + purchasing.receivedForProduct(product) + orders.reduce((sum, order) => sum + order.produced, 0) - sold.get(product).total;
    const reserved = orders.filter(isOpen).reduce((sum, order) => sum + order.reserved + order.produced, 0);
    return { onHand, reserved, available: onHand - reserved };
  }

  function isOpen(order) {
    return !order.cancelledAt && !order.saleId;
  }

  function openOrder(id) {
    requireInput(Number.isSafeInteger(id));
    const order = findOrder.get(id);
    requireInput(order && isOpen(order), "order-closed", 409);
    return order;
  }

  function remaining(order) {
    return order.quantity - order.reserved - order.produced;
  }

  function snapshot() {
    const customerInvoices = receivables.snapshot();
    const productionState = production.snapshot();
    const paidBySale = new Map(customerInvoices.map((invoice) => [invoice.saleId, invoice.laterPaid]));
    return {
      revision: revision.get().revision,
      sales: selectSales.all().map((sale) => ({ ...sale, customerPaid: paidBySale.get(sale.id) ?? 0 })),
      orders: selectOrders.all(),
      stock: Object.fromEntries(products.map(({ id }) => [id, stock(id)])),
      ...purchasing.snapshot(),
      supplierInvoices: payables.snapshot(),
      customerInvoices,
      ...productionState,
      workOrders: materials.annotate(productionState.workOrders)
    };
  }

  const actions = {
    ...purchasing.actions,
    ...payables.actions,
    ...receivables.actions,
    ...production.actions,
    ...materials.actions,
    "order-create"(payload, now) {
      const product = text(payload.product, 20);
      requireFinished(product);
      const wanted = quantity(payload.quantity);
      const reserved = Math.min(wanted, stock(product).available);
      return Number(saveOrder.run(product, text(payload.customer, 80), wanted, reserved,
        amount(payload.total, payload.currency), payload.currency, now).lastInsertRowid);
    },
    "order-cancel"(payload, now) {
      const order = openOrder(payload.orderId);
      requireInput(production.canCancelOrder(order.id), "production-blocks-cancel", 409);
      cancelOrder.run(now, order.id);
      return order.id;
    },
    "sale-record"(payload, now) {
      const order = payload.orderId == null ? null : openOrder(payload.orderId);
      const product = order?.product ?? text(payload.product, 20);
      requireFinished(product);
      const customer = order?.customer ?? text(payload.customer, 80);
      const wanted = order?.quantity ?? quantity(payload.quantity);
      const currency = order?.currency ?? payload.currency;
      const total = order?.total ?? amount(payload.total, currency);
      const received = amount(payload.received, currency, 0);
      const { shift, payment } = payload;
      requireInput(["morning", "evening", "night"].includes(shift));
      requireInput(["cash", "check", "unpaid"].includes(payment) && received <= total &&
        (payment === "unpaid" ? received === 0 : received > 0));
      const balance = stock(product);
      if (order) requireInput(remaining(order) === 0, "order-not-ready", 409);
      requireInput(wanted <= (order ? balance.onHand : balance.available), "stock-changed", 409);
      const checkNumber = payment === "check" ? text(payload.checkNumber, 40) : null;
      const bank = payment === "check" ? text(payload.bank, 80) : null;
      const dueDate = payment === "check" ? calendarDate(payload.dueDate) : null;
      if (payment === "check") requireInput(!findCheque.get(bank, checkNumber), "duplicate-cheque", 409);
      return Number(insertSale.run(order?.id ?? null, product, customer, wanted, total, received, currency,
        payment, shift, "supervisor", checkNumber, bank, dueDate, checkNumber ? "received" : null, now, null, null).lastInsertRowid);
    },
    "sale-advance"(payload, now) {
      requireInput(Number.isSafeInteger(payload.saleId) && Object.hasOwn(saleActions, payload.action));
      const sale = findSale.get(payload.saleId);
      const [expected, update] = saleActions[payload.action];
      requireInput(sale?.status === expected && (payload.action !== "clear" ||
        (sale.payment === "check" && sale.checkStatus === "received")), "review-changed", 409);
      update.run(now, sale.id);
      return sale.id;
    }
  };

  function execute(command, actor = "demo") {
    const { requestId, action, payload } = command ?? {};
    requireInput(typeof requestId === "string" && /^[0-9a-f-]{36}$/i.test(requestId) &&
      Object.hasOwn(actions, action) && payload && typeof payload === "object" && !Array.isArray(payload));
    const hash = createHash("sha256").update(JSON.stringify([action, payload])).digest("hex");
    return transaction(() => {
      const previous = requestById.get(requestId);
      if (previous) {
        requireInput(previous.command === hash, "request-conflict", 409);
        return { id: previous.resultId, changed: false, state: snapshot() };
      }
      const id = actions[action](payload, new Date().toISOString(), actor);
      saveRequest.run(requestId, hash, id);
      db.exec("UPDATE operation_revision SET revision = revision + 1 WHERE id = 1");
      return { id, changed: true, state: snapshot() };
    });
  }

  return { snapshot, execute, close: () => db.close() };
}
