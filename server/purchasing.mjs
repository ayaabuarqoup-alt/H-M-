export function createPurchasing(db, { requireInput, text, quantity, amount }) {
  const suppliers = db.prepare("SELECT id, name FROM suppliers ORDER BY id");
  const findSupplier = db.prepare("SELECT id FROM suppliers WHERE id = ?");
  const archivedSupplier = db.prepare('SELECT 1 FROM supplier_contacts WHERE party_id = ? AND archived = 1');
  const purchasable = db.prepare('SELECT 1 FROM purchasable_catalog WHERE id = ?');
  const findProduct = db.prepare("SELECT id, kind FROM products WHERE id = ?");
  const archivedProduct = db.prepare("SELECT 1 FROM products WHERE id = ? AND archived = 1");
  const originFor = db.prepare("SELECT origin FROM angular_product_identity WHERE product_id = ?");
  const factoryMaterial = db.prepare("SELECT unit FROM factory_raw_catalog WHERE product_id = ?");
  const saveShipping = db.prepare("INSERT INTO purchase_shipping (purchase_id, amount) VALUES (?, ?)");
  const saveMaterialQuantity = db.prepare('INSERT INTO purchase_material_quantities VALUES (?, ?, ?)');
  const insertSupplier = db.prepare(`INSERT INTO suppliers (id, name, created_at)
    VALUES ((SELECT COALESCE(MAX(id), 100) + 1 FROM suppliers), ?, ?)`);
  const insertPurchase = db.prepare(`INSERT INTO purchase_orders (
    id, supplier_id, product, quantity, total, currency, status, created_at, created_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM purchase_orders), ?, ?, ?, ?, ?, 'pending', ?, ?)`);
  const projection = `SELECT p.id, p.supplier_id AS supplierId, s.name AS supplier, p.product, p.quantity, p.total,
    p.currency, p.status, p.created_at AS createdAt, p.created_by AS createdBy,
    p.approved_at AS approvedAt, p.approved_by AS approvedBy, shipping.amount AS shipping,
    measure.unit AS quantityUnit, measure.grams_per_stored_unit AS unitGrams,
    EXISTS (SELECT 1 FROM purchase_order_archives a WHERE a.purchase_id = p.id) AS archived,
    COALESCE((SELECT SUM(r.quantity) FROM purchase_receipts r WHERE r.purchase_id = p.id), 0) AS received
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN purchase_shipping shipping ON shipping.purchase_id = p.id
    LEFT JOIN purchase_material_quantities measure ON measure.purchase_id = p.id`;
  const allPurchases = db.prepare(`${projection} ORDER BY p.id DESC`);
  const findPurchase = db.prepare(`${projection} WHERE p.id = ?`);
  const approve = db.prepare("UPDATE purchase_orders SET status = 'approved', approved_at = ?, approved_by = ? WHERE id = ?");
  const cancel = db.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?");
  const insertReceipt = db.prepare("INSERT INTO purchase_receipts (purchase_id, quantity, received_at, received_by) VALUES (?, ?, ?, ?)");
  const productReceipts = db.prepare(`SELECT COALESCE(SUM(r.quantity), 0) AS total
    FROM purchase_receipts r JOIN purchase_orders p ON p.id = r.purchase_id WHERE p.product = ?`);
  const materialReceiptGrams = db.prepare(`SELECT COALESCE(SUM(r.quantity * COALESCE(m.grams_per_stored_unit, u.grams_per_purchase_unit)), 0) AS total
    FROM purchase_receipts r JOIN purchase_orders p ON p.id = r.purchase_id
    JOIN material_units u ON u.material_id = p.product
    LEFT JOIN purchase_material_quantities m ON m.purchase_id = p.id WHERE p.product = ?`);
  const selectReceipts = db.prepare(`SELECT id, purchase_id AS purchaseId, quantity, received_at AS receivedAt
    FROM purchase_receipts ORDER BY id DESC`);

  function purchase(id, expectedStatus, error) {
    requireInput(Number.isSafeInteger(id));
    const record = findPurchase.get(id);
    requireInput(record?.status === expectedStatus, error, 409);
    return record;
  }

  function kilogramsToGrams(value) {
    const grams = Math.round(value * 1000);
    requireInput(Number.isSafeInteger(grams) && grams >= 0 && grams <= 1_000_000_000 && grams / 1000 === value, 'purchase-material-quantity');
    return grams;
  }

  const actions = {
    'purchase-archive'({ purchaseId, archived }) {
      requireInput(Number.isSafeInteger(purchaseId) && typeof archived === 'boolean');
      const order = findPurchase.get(purchaseId);
      requireInput(order && (!archived || order.status === 'cancelled' || order.received >= order.quantity), 'purchase-archive-open', 409);
      if (archived) db.prepare('INSERT OR IGNORE INTO purchase_order_archives VALUES (?)').run(purchaseId);
      else db.prepare('DELETE FROM purchase_order_archives WHERE purchase_id = ?').run(purchaseId);
      return purchaseId;
    },
    "purchase-create"(payload, now, actor) {
      const product = text(payload.product, 20);
      const item = findProduct.get(product);
      requireInput(Number.isSafeInteger(payload.supplierId) && findSupplier.get(payload.supplierId) && item);
      requireInput(!archivedSupplier.get(payload.supplierId), 'party-archived', 409);
      requireInput(!archivedProduct.get(product), 'product-archived', 409);
      requireInput(purchasable.get(product), 'product-not-purchasable', 409);
      requireInput(item.kind !== 'material' || factoryMaterial.get(product), 'purchase-demo-material', 409);
      const imported = item.kind === 'material' || originFor.get(product)?.origin === 'imported';
      const shipping = amount(payload.shipping ?? 0, payload.currency, 0);
      requireInput(imported || shipping === 0, 'purchase-import-required', 409);
      const { quantityUnit, bagGrams } = payload;
      if (quantityUnit !== undefined) {
        requireInput(item.kind === 'material' && factoryMaterial.get(product)?.unit === 'kg' &&
          (quantityUnit === 'kg' || (quantityUnit === 'bag' && Number.isSafeInteger(bagGrams) && bagGrams >= 1 && bagGrams <= 1_000_000)),
          'purchase-material-quantity');
      }
      const storedQuantity = quantityUnit === 'kg' ? kilogramsToGrams(payload.quantity) : quantity(payload.quantity);
      requireInput(storedQuantity > 0, 'purchase-material-quantity');
      const id = Number(insertPurchase.run(payload.supplierId, product, storedQuantity,
        amount(payload.total, payload.currency), payload.currency, now, actor).lastInsertRowid);
      if (imported) saveShipping.run(id, shipping);
      if (quantityUnit !== undefined) saveMaterialQuantity.run(id, quantityUnit, quantityUnit === 'kg' ? 1 : bagGrams);
      return id;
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
      const kilograms = order.quantityUnit === 'kg';
      requireInput(payload.expectedReceived === (kilograms ? order.received / 1000 : order.received), "purchase-receipt-changed", 409);
      const storedQuantity = kilograms ? kilogramsToGrams(payload.quantity) : payload.quantity;
      requireInput(Number.isSafeInteger(storedQuantity) && storedQuantity > 0 &&
        storedQuantity <= order.quantity - order.received, "purchase-receipt-quantity", 409);
      insertReceipt.run(order.id, storedQuantity, now, actor);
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
      suppliers: suppliers.all().filter(({ id }) => !archivedSupplier.get(id)),
      purchases: allPurchases.all().map((order) => {
        const divisor = order.quantityUnit === 'kg' ? 1000 : 1;
        return { ...order, quantity: order.quantity / divisor, received: order.received / divisor,
          receipts: (byOrder.get(order.id) ?? []).map((receipt) => ({ ...receipt, quantity: receipt.quantity / divisor })) };
      })
    };
  }

  return { actions, initialize, snapshot, receivedForProduct: (product) => productReceipts.get(product).total,
    receivedGramsForMaterial: (product) => materialReceiptGrams.get(product).total };
}
