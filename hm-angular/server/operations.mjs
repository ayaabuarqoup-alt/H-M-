import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPurchasing } from "./purchasing.mjs";
import { createPayables } from "./payables.mjs";
import { createReceivables } from "./receivables.mjs";
import { createProduction } from "./production.mjs";
import { createMachineCatalog } from "./machine-catalog.mjs";
import { createParties } from "./parties.mjs";
import { createProductionMaterials } from "./production-materials.mjs";
import { registerFactoryRawMaterials } from "./factory-raw-materials.mjs";
import { registerFactoryAssemblyCatalog, removeImportedFinishedCatalog } from "./factory-product-catalogs.mjs";
import "./demo-data.cjs";

const { products, seedSales } = globalThis.hmDemoData;
export const demoCatalogProducts = new Set(products.map(({ id }) => id));
const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const currencyIncrement = { JOD: 1, USD: 10, ILS: 10 };
const microsPerPiece = 1_000_000;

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

export function createOperationsDatabase(path, { invoiceCostConversions = new Map() } = {}) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(schema);
  db.exec("PRAGMA busy_timeout = 5000");
  transaction(() => {
    const columns = db.prepare("PRAGMA table_info(products)").all();
    if (!columns.some(({ name }) => name === "archived")) {
      db.exec("ALTER TABLE products ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))");
      const finishedColumns = db.prepare("PRAGMA table_info(factory_finished_catalog)").all();
      const condition = finishedColumns.some(({ name }) => name === "archived") ? " WHERE archived = 1" : "";
      db.exec(`UPDATE products SET archived = 1 WHERE id IN (SELECT product_id FROM factory_finished_catalog${condition})`);
    }
    const metadataColumns = db.prepare("PRAGMA table_info(angular_product_metadata)").all();
    if (!metadataColumns.some(({ name }) => name === "colour_name")) {
      db.exec("ALTER TABLE angular_product_metadata ADD COLUMN colour_name TEXT");
    }
    const identityColumns = db.prepare("PRAGMA table_info(angular_product_identity)").all();
    if (!identityColumns.some(({ name }) => name === "photo_style")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN photo_style TEXT NOT NULL DEFAULT 'catalog' CHECK (photo_style IN ('catalog', 'brand-navy', 'brand-gold'))");
    }
    if (!identityColumns.some(({ name }) => name === "photo_name")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN photo_name TEXT");
    }
    if (!identityColumns.some(({ name }) => name === "capacity_unit")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN capacity_unit TEXT CHECK (capacity_unit IN ('ml', 'l', 'fl-oz', 'na'))");
    }
    if (!identityColumns.some(({ name }) => name === "capacity_value")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN capacity_value REAL");
    }
    if (!identityColumns.some(({ name }) => name === "net_weight_centigrams")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN net_weight_centigrams INTEGER CHECK (net_weight_centigrams BETWEEN 1 AND 100000000)");
    }
    if (!identityColumns.some(({ name }) => name === "content_weight_centigrams")) {
      db.exec("ALTER TABLE angular_product_identity ADD COLUMN content_weight_centigrams INTEGER CHECK (content_weight_centigrams BETWEEN 1 AND 100000000)");
    }
    const rawColumns = db.prepare("PRAGMA table_info(factory_raw_catalog)").all();
    if (!rawColumns.some(({ name }) => name === "material_number")) {
      db.exec("ALTER TABLE factory_raw_catalog ADD COLUMN material_number INTEGER CHECK (material_number > 0)");
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS factory_raw_material_number ON factory_raw_catalog (material_number)");
  });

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
  const receivables = createReceivables(db, { requireInput, text, amount, calendarDate, currencyIncrement, invoiceCostConversions });
  const production = createProduction(db, { requireInput, text, quantity, calendarDate, openOrder, remaining, componentAvailableMicros });
  const machineCatalog = createMachineCatalog(db, requireInput);
  const materials = createProductionMaterials(db, { requireInput, receivedGramsForMaterial: purchasing.receivedGramsForMaterial });
  const parties = createParties(db, requireInput);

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
    registerFactoryRawMaterials(db, productInsert);
    db.exec(`WITH unnumbered AS MATERIALIZED (
      SELECT r.product_id, ROW_NUMBER() OVER (ORDER BY p.rowid) +
        (SELECT COALESCE(MAX(material_number), 0) FROM factory_raw_catalog) AS next_number
      FROM factory_raw_catalog r JOIN products p ON p.id = r.product_id
      WHERE r.material_number IS NULL AND p.archived = 0
    )
    UPDATE factory_raw_catalog SET material_number = unnumbered.next_number
    FROM unnumbered WHERE factory_raw_catalog.product_id = unnumbered.product_id`);
    removeImportedFinishedCatalog(db);
    registerFactoryAssemblyCatalog(db, productInsert);
    purchasing.initialize();
    machineCatalog.initialize();
    materials.initialize();
    if (revision.get()) {
      parties.initialize();
      return;
    }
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
    parties.initialize();
  });

  const findProduct = db.prepare("SELECT opening, kind FROM products WHERE id = ?");
  const companyInvoiceDetails = db.prepare("SELECT address, phone, version FROM company_invoice_details WHERE id = 1");
  const saveCompanyInvoiceDetails = db.prepare(`INSERT INTO company_invoice_details (id, address, phone, version)
    VALUES (1, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET address = excluded.address,
      phone = excluded.phone, version = company_invoice_details.version + 1`);
  const issuedComponents = db.prepare(`SELECT COALESCE(SUM(quantity_micros), 0) AS quantity
    FROM production_component_issues WHERE component_id = ?`);
  const archivedProduct = db.prepare("SELECT 1 FROM products WHERE id = ? AND archived = 1");
  const stockProducts = db.prepare("SELECT id FROM products");

  function requireFinished(product) {
    requireInput(findProduct.get(product)?.kind === "finished");
  }

  function componentAvailableMicros(id) {
    const { opening } = findProduct.get(id);
    return (opening + purchasing.receivedForProduct(id)) * microsPerPiece - issuedComponents.get(id).quantity;
  }

  function stock(product) {
    const base = findProduct.get(product);
    requireInput(base);
    const raw = materials.warehouseStock(product);
    if (raw) {
      const kilograms = raw.onHandGrams / 1000;
      return { onHand: kilograms, reserved: 0, available: kilograms, threshold: raw.thresholdGrams / 1000, unit: "kg" };
    }
    if (base.kind === "packaging") {
      const onHand = componentAvailableMicros(product) / microsPerPiece;
      return { onHand, reserved: 0, available: onHand };
    }
    const orders = selectProductOrders.all(product);
    const onHand = base.opening + purchasing.receivedForProduct(product) + orders.reduce((sum, order) => sum + order.produced, 0) -
      sold.get(product).total + receivables.returnedToStock(product);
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
      companyInvoiceDetails: companyInvoiceDetails.get() ?? { address: "", phone: "", version: 0 },
      sales: selectSales.all().map((sale) => ({ ...sale, customerPaid: paidBySale.get(sale.id) ?? 0 })),
      orders: selectOrders.all(),
      stock: Object.fromEntries(stockProducts.all().map(({ id }) => [id, stock(id)])),
      ...purchasing.snapshot(),
      supplierInvoices: payables.snapshot(),
      customerInvoices,
      customerParties: parties.directories.customer(),
      supplierParties: parties.directories.supplier(),
      ...productionState,
      ...machineCatalog.snapshot(),
      workOrders: materials.annotate(productionState.workOrders)
    };
  }

  const actions = {
    ...purchasing.actions,
    ...parties.actions,
    ...payables.actions,
    ...receivables.actions,
    ...production.actions,
    ...machineCatalog.actions,
    ...materials.actions,
    "company-invoice-details-save"(payload) {
      requireInput(typeof payload.address === "string" && typeof payload.phone === "string", "company-invoice-details-input");
      const address = payload.address.replace(/\r\n?/g, "\n").trim();
      const phone = payload.phone.trim();
      requireInput(address.length <= 240 && !/[\u0000-\u0009\u000B-\u001F\u007F]/u.test(address) &&
        (!phone || (phone.length <= 40 && /^\+?[\p{Nd} ().-]+$/u.test(phone) &&
          /^\p{Nd}{3,20}$/u.test(phone.replace(/[^\p{Nd}]/gu, "")))), "company-invoice-details-input");
      requireInput(payload.expectedVersion === (companyInvoiceDetails.get()?.version ?? 0), "company-invoice-details-changed", 409);
      saveCompanyInvoiceDetails.run(address, phone);
      return 1;
    },
    "order-create"(payload, now) {
      const product = text(payload.product, 20);
      requireFinished(product);
      requireInput(!archivedProduct.get(product), "product-archived", 409);
      const wanted = quantity(payload.quantity);
      const reserved = Math.min(wanted, stock(product).available);
      return Number(saveOrder.run(product, parties.ensureCustomer(text(payload.customer, 80)).name, wanted, reserved,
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
      if (!order) requireInput(!archivedProduct.get(product), "product-archived", 409);
      const customer = order?.customer ?? parties.ensureCustomer(text(payload.customer, 80)).name;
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

  const drafts = db.prepare('SELECT id, kind, owner, version, payload FROM order_drafts ORDER BY id DESC');
  const insertDraft = db.prepare('INSERT INTO order_drafts (kind,owner,payload) VALUES (?,?,?)');
  const findDraft = db.prepare('SELECT * FROM order_drafts WHERE id=? AND kind=? AND owner=? AND version=?');
  const updateDraft = db.prepare('UPDATE order_drafts SET payload=?,version=version+1 WHERE id=?');
  const removeDraft = db.prepare('DELETE FROM order_drafts WHERE id=?');
  for (const kind of ['sales', 'purchase']) {
    actions[`${kind}-draft-create`] = (payload, _now, actor) => {
      requireInput(typeof payload.product === 'string' && Number.isFinite(payload.quantity) && payload.quantity > 0);
      amount(payload.total, payload.currency);
      return Number(insertDraft.run(kind, actor, JSON.stringify(payload)).lastInsertRowid);
    };
    actions[`${kind}-draft-save`] = ({ id, version, quantity: requested, total, send }, now, actor) => {
      const draft = findDraft.get(id, kind, actor, version);
      requireInput(draft, 'draft-changed', 409);
      const payload = JSON.parse(draft.payload);
      requireInput(Number.isFinite(requested) && requested > 0 && requested <= 1_000_000 &&
        (payload.quantityUnit === 'kg' ? Math.round(requested * 1000) / 1000 === requested : Number.isSafeInteger(requested)));
      payload.quantity = requested;
      payload.total = amount(total, payload.currency);
      if (send === true) {
        const createdId = actions[kind === 'sales' ? 'order-create' : 'purchase-create'](payload, now, actor);
        removeDraft.run(id);
        return createdId;
      }
      updateDraft.run(JSON.stringify(payload), id);
      return id;
    };
  }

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

  return { snapshot, execute, draftsFor: (actor) => drafts.all().filter(d => d.owner === actor)
    .map(({ id, kind, version, payload }) => ({ id, kind, version, ...JSON.parse(payload) })), close: () => db.close() };
}
