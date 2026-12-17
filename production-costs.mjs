export function productionMaterialCosts(db, orders) {
  const pricedReceipt = db.prepare(`SELECT p.total + COALESCE(shipping.amount, 0) AS total, p.quantity, p.currency, u.grams_per_purchase_unit AS unitGrams
    FROM purchase_receipts r JOIN purchase_orders p ON p.id = r.purchase_id
    JOIN material_units u ON u.material_id = p.product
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
