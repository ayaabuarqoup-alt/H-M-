import { productionReceiptCostCalculator } from '../production-costs.mjs';

export function createProduction(db, { requireInput, quantity, text, calendarDate, openOrder, remaining, componentAvailableMicros }) {
  const findMachine = db.prepare("SELECT machine_id FROM machine_catalog WHERE machine_id = ? AND archived = 0");
  const activeMolds = `SELECT 1 FROM molds LEFT JOIN mold_archives archived ON archived.mold_id = molds.id
    WHERE archived.mold_id IS NULL`;
  const anyActiveMold = db.prepare(`${activeMolds} LIMIT 1`);
  const activeMold = db.prepare(`${activeMolds} AND molds.id = ?`);
  const saveWorkMold = db.prepare("INSERT INTO work_order_molds (work_order_id, mold_id) VALUES (?, ?)");
  const activeSlot = db.prepare("SELECT id FROM work_orders WHERE machine = ? AND work_date = ? AND shift = ? AND closed_at IS NULL");
  const insertWork = db.prepare(`INSERT INTO work_orders (
    id, order_id, machine, shift, work_date, target, planned_at, planned_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM work_orders), ?, ?, ?, ?, ?, ?, ?)`);
  const workProjection = `SELECT w.id, w.order_id AS orderId, o.product, w.machine, w.shift, w.work_date AS workDate,
    mold.id AS moldId, mold.name AS moldName,
    w.target, w.planned_at AS plannedAt, w.closed_at AS closedAt,
    (EXISTS (SELECT 1 FROM production_weighted_materials pm WHERE pm.product_id = o.product)
      OR EXISTS (SELECT 1 FROM work_material_movements movement WHERE movement.work_order_id = w.id)) AS massTracked,
    COALESCE((SELECT SUM(l.good) FROM production_logs l WHERE l.work_order_id = w.id), 0) AS good,
    COALESCE((SELECT SUM(l.scrap) FROM production_logs l WHERE l.work_order_id = w.id), 0) AS scrap,
    COALESCE((SELECT SUM(r.quantity) FROM work_order_receipts l JOIN production_receipts r
      ON r.id = l.production_receipt_id WHERE l.work_order_id = w.id), 0) AS received
    FROM work_orders w JOIN orders o ON o.id = w.order_id
    LEFT JOIN work_order_molds selected ON selected.work_order_id = w.id
    LEFT JOIN molds mold ON mold.id = selected.mold_id`;
  const allWork = db.prepare(`${workProjection} ORDER BY w.work_date DESC, w.id DESC`);
  const findWork = db.prepare(`${workProjection} WHERE w.id = ?`);
  const workForOrder = db.prepare(`${workProjection} WHERE w.order_id = ?`);
  const closeWork = db.prepare("UPDATE work_orders SET closed_at = ?, closed_by = ? WHERE id = ?");
  const insertLog = db.prepare(`INSERT INTO production_logs
    (work_order_id, good, scrap, scrap_reason, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?, ?)`);
  const insertWeight = db.prepare(`INSERT INTO production_log_weights
    (log_id, good_piece_grams, scrap_grams, loss_grams, consumed_grams, difference_grams) VALUES (?, ?, ?, ?, ?, ?)`);
  const measuredWeight = db.prepare(`SELECT COALESCE(SUM(l.good * w.good_piece_grams + w.scrap_grams + w.loss_grams), 0) AS grams
    FROM production_logs l JOIN production_log_weights w ON w.log_id = l.id WHERE l.work_order_id = ?`);
  const consumedWeight = db.prepare(`SELECT COALESCE(SUM(grams), 0) AS grams
    FROM work_material_movements WHERE work_order_id = ? AND kind = 'consume'`);
  const insertReceipt = db.prepare("INSERT INTO production_receipts (order_id, quantity, received_at) VALUES (?, ?, ?)");
  const linkReceipt = db.prepare("INSERT INTO work_order_receipts (production_receipt_id, work_order_id, order_id, received_by) VALUES (?, ?, ?, ?)");
  const allLogs = db.prepare(`SELECT l.id, l.work_order_id AS workOrderId, l.good, l.scrap, l.scrap_reason AS scrapReason,
    l.recorded_at AS recordedAt, w.good_piece_grams AS goodPieceGrams, w.scrap_grams AS scrapGrams,
    w.loss_grams AS lossGrams, w.consumed_grams AS consumedGrams, w.difference_grams AS differenceGrams
    FROM production_logs l LEFT JOIN production_log_weights w ON w.log_id = l.id ORDER BY l.id DESC`);
  const allReceipts = db.prepare(`SELECT r.id, wr.work_order_id AS workOrderId, r.quantity, r.received_at AS receivedAt
    FROM work_order_receipts wr JOIN production_receipts r ON r.id = wr.production_receipt_id ORDER BY r.id DESC`);
  const requiredComponents = db.prepare(`SELECT component_id AS componentId, quantity_micros AS quantityMicros
    FROM product_assembly_components WHERE product_id = ? ORDER BY component_id`);
  const insertComponentIssue = db.prepare(`INSERT INTO production_component_issues (receipt_id, component_id, quantity_micros)
    VALUES (?, ?, ?)`);
  const allComponentIssues = db.prepare(`SELECT receipt_id AS receiptId, component_id AS componentId, quantity_micros AS quantityMicros
    FROM production_component_issues ORDER BY receipt_id, component_id`);
  const calculateReceiptCost = productionReceiptCostCalculator(db);
  const saveReceiptCost = db.prepare('INSERT INTO production_receipt_costs (receipt_id, total, currency) VALUES (?, ?, ?)');

  function workOrder(id) {
    requireInput(Number.isSafeInteger(id));
    const work = findWork.get(id);
    requireInput(work, "production-missing", 409);
    return work;
  }

  function activeWork(payload) {
    const work = workOrder(payload.workOrderId);
    requireInput(!work.closedAt, "production-closed", 409);
    requireInput(payload.expectedGood === work.good && payload.expectedScrap === work.scrap, "production-log-changed", 409);
    return work;
  }

  function canCancelOrder(orderId) {
    return workForOrder.all(orderId).every((work) => work.closedAt && work.good === work.received);
  }

  function recordWeight(logId, work, payload) {
    const { goodPieceGrams, scrapGrams, lossGrams } = payload;
    const validWeight = (grams) => Number.isSafeInteger(grams) && grams >= 0 && grams <= 1000000000;
    requireInput([goodPieceGrams, scrapGrams, lossGrams].every(validWeight) &&
      (payload.good > 0 ? goodPieceGrams > 0 : goodPieceGrams === 0) &&
      (payload.scrap > 0 ? scrapGrams > 0 : scrapGrams === 0), "production-mass-input", 409);
    const consumed = consumedWeight.get(work.id).grams;
    requireInput(payload.expectedConsumed === consumed, "production-mass-changed", 409);
    const accounted = measuredWeight.get(work.id).grams + payload.good * goodPieceGrams + scrapGrams + lossGrams;
    requireInput(Number.isSafeInteger(accounted), "production-mass-input", 409);
    insertWeight.run(logId, goodPieceGrams, scrapGrams, lossGrams, consumed, consumed - accounted);
  }

  const actions = {
    "production-plan"(payload, now, actor) {
      const order = openOrder(payload.orderId);
      const machine = text(payload.machine, 40);
      const { shift } = payload;
      const date = calendarDate(payload.workDate);
      const target = quantity(payload.target);
      requireInput(findMachine.get(machine) && ["morning", "evening", "night"].includes(shift));
      const { moldId } = payload;
      requireInput(moldId != null || !anyActiveMold.get(), "production-mold-required", 409);
      requireInput(moldId == null || (Number.isSafeInteger(moldId) && activeMold.get(moldId)),
        "production-mold-incompatible", 409);
      const committed = workForOrder.all(order.id).reduce((sum, work) =>
        sum + (work.closedAt ? work.good : work.target) - work.received, 0);
      requireInput(target <= remaining(order) - committed, "production-target", 409);
      requireInput(!activeSlot.get(machine, date, shift), "production-slot", 409);
      const id = Number(insertWork.run(order.id, machine, shift, date, target, now, actor).lastInsertRowid);
      if (moldId != null) saveWorkMold.run(id, moldId);
      return id;
    },
    "production-log"(payload, now, actor) {
      const work = activeWork(payload);
      const { good, scrap } = payload;
      requireInput(Number.isSafeInteger(good) && Number.isSafeInteger(scrap) && good >= 0 && scrap >= 0 &&
        good + scrap > 0 && scrap <= 1000000);
      requireInput(work.good + good <= work.target, "production-output", 409);
      const reason = scrap > 0 ? text(payload.scrapReason, 160) : null;
      const log = insertLog.run(work.id, good, scrap, reason, now, actor);
      if (work.massTracked) recordWeight(log.lastInsertRowid, work, payload);
      if (work.good + good === work.target) closeWork.run(now, actor, work.id);
      return work.id;
    },
    "production-close"(payload, now, actor) {
      const work = activeWork(payload);
      closeWork.run(now, actor, work.id);
      return work.id;
    },
    "production-receive"(payload, now, actor) {
      const work = workOrder(payload.workOrderId);
      const order = openOrder(work.orderId);
      requireInput(payload.expectedReceived === work.received, "production-receipt-changed", 409);
      requireInput(Number.isSafeInteger(payload.quantity) && payload.quantity > 0 &&
        payload.quantity <= work.good - work.received && payload.quantity <= remaining(order), "production-receipt-quantity", 409);
      const issues = requiredComponents.all(order.product).map(({ componentId, quantityMicros }) => {
        const needed = quantityMicros * payload.quantity;
        requireInput(Number.isSafeInteger(needed) && needed <= componentAvailableMicros(componentId),
          "production-component-stock", 409);
        return { componentId, needed };
      });
      const receipt = insertReceipt.run(order.id, payload.quantity, now);
      linkReceipt.run(receipt.lastInsertRowid, work.id, order.id, actor);
      for (const { componentId, needed } of issues) insertComponentIssue.run(receipt.lastInsertRowid, componentId, needed);
      const cost = calculateReceiptCost(order.product, payload.quantity, issues, now);
      if (cost) saveReceiptCost.run(receipt.lastInsertRowid, cost.total, cost.currency);
      return work.id;
    }
  };

  function snapshot() {
    const logs = Map.groupBy(allLogs.all(), (entry) => entry.workOrderId);
    const componentIssues = Map.groupBy(allComponentIssues.all(), ({ receiptId }) => receiptId);
    const receipts = Map.groupBy(allReceipts.all().map((entry) => ({
      ...entry,
      componentIssues: (componentIssues.get(entry.id) ?? []).map(({ componentId, quantityMicros }) => ({ componentId, quantityMicros })),
    })), (entry) => entry.workOrderId);
    return {
      workOrders: allWork.all().map((work) => ({ ...work, logs: logs.get(work.id) ?? [], receipts: receipts.get(work.id) ?? [] }))
    };
  }

  return { actions, canCancelOrder, snapshot };
}
