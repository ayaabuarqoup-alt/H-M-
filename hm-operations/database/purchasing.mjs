export function createPurchasing(db, { requireInput, text, quantity, amount }) {
  const suppliers = db.prepare("SELECT id, name FROM suppliers ORDER BY id");
  const findSupplier = db.prepare("SELECT id FROM suppliers WHERE id = ?");
  const findName = db.prepare("SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE");
  const findProduct = db.prepare("SELECT id FROM products WHERE id = ?");
  const insertSupplier = db.prepare(`INSERT INTO suppliers (id, name, created_at)
    VALUES ((SELECT COALESCE(MAX(id), 100) + 1 FROM suppliers), ?, ?)`);
  const insertPurchase = db.prepare(`INSERT INTO purchase_orders (
    id, supplier_id, product, quantity, total, currency, status, created_at, created_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM purchase_orders), ?, ?, ?, ?, ?, 'pending', ?, ?)`);
  const projection = `SELECT p.id, p.supplier_id AS supplierId, s.name AS supplier, p.product, p.quantity, p.total,
    p.currency, p.status, p.created_at AS createdAt, p.created_by AS createdBy,
    p.approved_at AS approvedAt, p.approved_by AS approvedBy,
    COALESCE((SELECT SUM(r.quantity) FROM purchase_receipts r WHERE r.purchase_id = p.id), 0) AS received
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id`;
  const allPurchases = db.prepare(`${projection} ORDER BY p.id DESC`);
  const findPurchase = db.prepare(`${projection} WHERE p.id = ?`);
  const approve = db.prepare("UPDATE purchase_orders SET status = 'approved', approved_at = ?, approved_by = ? WHERE id = ?");
  const cancel = db.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?");
  const insertReceipt = db.prepare("INSERT INTO purchase_receipts (purchase_id, quantity, received_at, received_by) VALUES (?, ?, ?, ?)");
  const productReceipts = db.prepare(`SELECT COALESCE(SUM(r.quantity), 0) AS total
    FROM purchase_receipts r JOIN purchase_orders p ON p.id = r.purchase_id WHERE p.product = ?`);
  const selectReceipts = db.prepare(`SELECT id, purchase_id AS purchaseId, quantity, received_at AS receivedAt
    FROM purchase_receipts ORDER BY id DESC`);

  function purchase(id, expectedStatus, error) {
    requireInput(Number.isSafeInteger(id));
    const record = findPurchase.get(id);
    requireInput(record?.status === expectedStatus, error, 409);
    return record;
  }

  const actions = {
    "supplier-create"(payload, now) {
      const name = text(payload.name, 100);
      requireInput(!findName.get(name), "duplicate-supplier", 409);
      return Number(insertSupplier.run(name, now).lastInsertRowid);
    },
    "purchase-create"(payload, now, actor) {
      const product = text(payload.product, 20);
      requireInput(Number.isSafeInteger(payload.supplierId) && findSupplier.get(payload.supplierId) && findProduct.get(product));
      return Number(insertPurchase.run(payload.supplierId, product, quantity(payload.quantity),
        amount(payload.total, payload.currency), payload.currency, now, actor).lastInsertRowid);
    },
    "purchase-approve"(payload, now, actor) {
      const order = purchase(payload.purchaseId, "pending", "purchase-not-pending");
      approve.run(now, actor, order.id);
      return order.id;
    },
    "purchase-cancel"(payload) {
      const order = purchase(payload.purchaseId, "pending", "purchase-not-pending");
      cancel.run(order.id);
      return order.id;
    },
    "purchase-receive"(payload, now, actor) {
      const order = purchase(payload.purchaseId, "approved", "purchase-not-approved");
      requireInput(payload.expectedReceived === order.received, "purchase-receipt-changed", 409);
      requireInput(Number.isSafeInteger(payload.quantity) && payload.quantity > 0 &&
        payload.quantity <= order.quantity - order.received, "purchase-receipt-quantity", 409);
      insertReceipt.run(order.id, payload.quantity, now, actor);
      return order.id;
    }
  };

  function initialize() {
    if (suppliers.all().length) return;
    const now = new Date().toISOString();
    insertSupplier.run("مورد المواد الخام التجريبي", now);
    insertSupplier.run("مورد التغليف التجريبي", now);
  }

  function snapshot() {
    const byOrder = new Map();
    for (const { purchaseId, ...receipt } of selectReceipts.all()) {
      if (!byOrder.has(purchaseId)) byOrder.set(purchaseId, []);
      byOrder.get(purchaseId).push(receipt);
    }
    return {
      suppliers: suppliers.all(),
      purchases: allPurchases.all().map((order) => ({ ...order, receipts: byOrder.get(order.id) ?? [] }))
    };
  }

  return { actions, initialize, snapshot, receivedForProduct: (product) => productReceipts.get(product).total };
}
