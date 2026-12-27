export function productionMaterialCosts(db, orders) {
  const pricedReceipt = db.prepare(`SELECT p.total + COALESCE(shipping.amount, 0) AS total, p.quantity, p.currency,
    COALESCE(m.grams_per_stored_unit, u.grams_per_purchase_unit) AS unitGrams
    FROM purchase_receipts r JOIN purchase_orders p ON p.id = r.purchase_id
    JOIN material_units u ON u.material_id = p.product
    LEFT JOIN purchase_material_quantities m ON m.purchase_id = p.id
    LEFT JOIN purchase_shipping shipping ON shipping.purchase_id = p.id
    WHERE p.product = ? AND r.received_at <= ?
    ORDER BY r.received_at DESC, r.id DESC LIMIT 1`);
  const latest = new Map();
  for (const order of orders) {
    if (order.closedAt && order.good > 0 && (!latest.has(order.product) || latest.get(order.product).closedAt < order.closedAt)) {
      latest.set(order.product, order);
    }
  }
  const result = {};
  for (const [product, order] of latest) {
    const consumption = order.materials.flatMap((material) => material.history.filter(({ kind }) => kind === 'consume')
      .map((movement) => ({ ...movement, material: material.material })));
    const prices = consumption.map((movement) => pricedReceipt.get(movement.material, movement.recordedAt));
    const currency = prices[0]?.currency;
    if (!currency || prices.some((price) => price?.currency !== currency)) continue;
    const total = consumption.reduce((sum, movement, index) =>
      sum + movement.grams * prices[index].total / (prices[index].quantity * prices[index].unitGrams), 0);
    result[product] = { orderId: order.id, currency, perPiece: Math.round(total / order.good) };
  }
  return result;
}

function componentPriceQuery(db) {
  return db.prepare(`SELECT p.id AS purchaseId, p.total + COALESCE(s.amount, 0) AS total, p.quantity, p.currency
    FROM purchase_orders p JOIN purchase_receipts r ON r.purchase_id = p.id
    LEFT JOIN purchase_shipping s ON s.purchase_id = p.id
    WHERE p.product = ? AND (? IS NULL OR r.received_at <= ?)
    ORDER BY r.received_at DESC, r.id DESC LIMIT 1`);
}

export function productionReceiptCostCalculator(db) {
  const baseCost = db.prepare(`SELECT production_cost AS perPiece, cost_currency AS currency
    FROM angular_product_metadata WHERE product_id = ?`);
  const latestReceipt = componentPriceQuery(db);
  return (product, quantity, issues, receivedAt) => {
    const base = baseCost.get(product);
    if (base?.perPiece == null || !base.currency) return null;

    let total = base.perPiece * quantity;
    for (const { componentId, needed } of issues) {
      const price = latestReceipt.get(componentId, receivedAt, receivedAt);
      if (price?.currency !== base.currency) return null;
      total += (needed / 1_000_000) * (price.total / price.quantity);
    }
    const increment = base.currency === 'JOD' ? 1 : 10;
    const roundedTotal = Math.round(total / increment) * increment;
    return Number.isSafeInteger(roundedTotal) ? { total: roundedTotal, currency: base.currency } : null;
  };
}

export function productAssemblyCosts(db) {
  const links = db.prepare(`SELECT a.product_id AS product, a.component_id AS componentId, a.quantity_micros AS quantityMicros,
    m.production_cost AS base, m.cost_currency AS baseCurrency
    FROM product_assembly_components a
    JOIN products product ON product.id = a.product_id
    LEFT JOIN angular_product_metadata m ON m.product_id = a.product_id
    WHERE product.archived = 0 ORDER BY a.product_id, a.component_id`).all();
  const latestReceipt = componentPriceQuery(db);
  const prices = new Map();
  const result = Object.create(null);
  for (const [product, rows] of Map.groupBy(links, ({ product }) => product)) {
    const { base, baseCurrency } = rows[0];
    const components = rows.map(({ componentId, quantityMicros }) => {
      if (!prices.has(componentId)) prices.set(componentId, latestReceipt.get(componentId, null, null));
      const price = prices.get(componentId);
      return { componentId, quantityMicros, purchaseId: price?.purchaseId ?? null, currency: price?.currency ?? null,
        perProduct: price ? (price.total / price.quantity) * (quantityMicros / 1_000_000) : null };
    });
    const missing = base === null || components.some(({ perProduct }) => perProduct === null);
    const mixed = new Set([baseCurrency, ...components.map(({ currency }) => currency)].filter(Boolean)).size > 1;
    const perPiece = missing || mixed ? null : components.reduce((total, { perProduct }) => total + perProduct, base);
    result[product] = { base, baseCurrency, components, perPiece, missing, mixed };
  }
  return result;
}
