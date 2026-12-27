export function createProductionMaterials(db, { requireInput, receivedGramsForMaterial }) {
  const conversions = db.prepare(`SELECT u.grams_per_purchase_unit AS gramsPerPurchaseUnit, p.opening, p.threshold
    FROM material_units u JOIN products p ON p.id = u.material_id WHERE u.material_id = ?`);
  const recipes = db.prepare("SELECT product_id AS product, material_id AS material FROM production_weighted_materials");
  const recipeForWork = db.prepare(`SELECT w.closed_at AS closedAt
    FROM work_orders w JOIN orders o ON o.id = w.order_id
    WHERE w.id = ?1 AND EXISTS (SELECT 1 FROM production_weighted_materials r WHERE r.product_id = o.product AND r.material_id = ?2)`);
  const historicalWorkMaterial = db.prepare(`SELECT w.closed_at AS closedAt FROM work_orders w
    WHERE w.id = ? AND EXISTS (SELECT 1 FROM work_material_movements m WHERE m.work_order_id = w.id AND m.material_id = ?)`);
  const warehouseMovements = db.prepare(`SELECT COALESCE(SUM(CASE kind WHEN 'issue' THEN -grams WHEN 'return' THEN grams ELSE 0 END), 0) AS grams
    FROM work_material_movements WHERE material_id = ?`);
  const orderBalance = db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'issue' THEN grams ELSE -grams END), 0) AS grams
    FROM work_material_movements WHERE work_order_id = ? AND material_id = ?`);
  const insertMovement = db.prepare(`INSERT INTO work_material_movements
    (work_order_id, material_id, kind, grams, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?, ?)`);
  const movements = db.prepare(`SELECT id, work_order_id AS workOrderId, material_id AS material, kind, grams,
    recorded_at AS recordedAt FROM work_material_movements ORDER BY id DESC`);

  function initialize() {
    db.prepare("INSERT OR IGNORE INTO material_units (material_id, grams_per_purchase_unit) VALUES (?, ?)").run("RM-025", 25000);
    const assign = db.prepare("INSERT OR IGNORE INTO product_materials (product_id, material_id) VALUES (?, ?)");
    for (const product of ["PL-020", "PL-110"]) assign.run(product, "RM-025");
  }

  function warehouseStock(material) {
    const entry = conversions.get(material);
    if (!entry) return null;
    const { opening, threshold, gramsPerPurchaseUnit } = entry;
    const onHandGrams = opening * gramsPerPurchaseUnit + receivedGramsForMaterial(material) + warehouseMovements.get(material).grams;
    return { onHandGrams, thresholdGrams: threshold * gramsPerPurchaseUnit };
  }

  function record(kind, payload, now, actor) {
    const { workOrderId, material, grams, expectedBalance } = payload;
    requireInput(Number.isSafeInteger(workOrderId) && typeof material === "string" &&
      Number.isSafeInteger(grams) && grams > 0 && Number.isSafeInteger(expectedBalance));
    const work = recipeForWork.get(workOrderId, material) ?? (kind !== 'issue' && historicalWorkMaterial.get(workOrderId, material));
    requireInput(work, "material-not-assigned", 409);
    const balance = orderBalance.get(workOrderId, material).grams;
    requireInput(expectedBalance === balance, "material-balance-changed", 409);
    if (kind === "issue") {
      requireInput(!work.closedAt, "material-work-closed", 409);
      requireInput(grams <= warehouseStock(material).onHandGrams, "material-warehouse-quantity", 409);
    } else {
      requireInput(grams <= balance, "material-order-quantity", 409);
    }
    insertMovement.run(workOrderId, material, kind, grams, now, actor);
    return workOrderId;
  }

  function annotate(workOrders) {
    const recipeByProduct = Map.groupBy(recipes.all(), (row) => row.product);
    const byOrder = Map.groupBy(movements.all(), (row) => row.workOrderId);
    return workOrders.map((work) => {
      const configured = new Set((recipeByProduct.get(work.product) ?? []).map(({ material }) => material));
      const historyByMaterial = Map.groupBy(byOrder.get(work.id) ?? [], ({ material }) => material);
      const materials = [...new Set([...configured, ...historyByMaterial.keys()])].map((material) => {
        const history = historyByMaterial.get(material) ?? [];
        const totals = { issued: 0, consumed: 0, returned: 0 };
        for (const entry of history) {
          if (entry.kind === "issue") totals.issued += entry.grams;
          else if (entry.kind === "consume") totals.consumed += entry.grams;
          else totals.returned += entry.grams;
        }
        return { material, ...totals, balance: totals.issued - totals.consumed - totals.returned, history, configured: configured.has(material) };
      });
      return { ...work, materials };
    });
  }

  return {
    initialize, warehouseStock, annotate,
    actions: {
      "material-issue": (payload, ...context) => record("issue", payload, ...context),
      "material-consume": (payload, ...context) => record("consume", payload, ...context),
      "material-return": (payload, ...context) => record("return", payload, ...context)
    }
  };
}
