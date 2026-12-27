export function createPayables(db, { requireInput, text, amount, calendarDate }) {
  const findPurchase = db.prepare("SELECT id, supplier_id AS supplierId, total, currency FROM purchase_orders WHERE id = ? AND status = 'approved'");
  const findDuplicateInvoice = db.prepare("SELECT id FROM supplier_invoices WHERE supplier_id = ? AND reference = ? COLLATE NOCASE");
  const purchaseTotal = db.prepare("SELECT COALESCE(SUM(total), 0) AS invoiced FROM supplier_invoices WHERE purchase_id = ?");
  const availableReceipts = db.prepare(`SELECT r.id FROM purchase_receipts r
    LEFT JOIN supplier_invoice_receipts i ON i.receipt_id = r.id WHERE r.purchase_id = ? AND i.receipt_id IS NULL`);
  const insertInvoice = db.prepare(`INSERT INTO supplier_invoices (
    id, purchase_id, supplier_id, reference, invoice_date, total, created_at, created_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM supplier_invoices), ?, ?, ?, ?, ?, ?, ?)`);
  const insertInvoiceReceipt = db.prepare("INSERT INTO supplier_invoice_receipts (receipt_id, invoice_id, purchase_id) VALUES (?, ?, ?)");
  const invoiceProjection = `SELECT i.id, i.purchase_id AS purchaseId, i.supplier_id AS supplierId, s.name AS supplier,
    i.reference, i.invoice_date AS invoiceDate, i.total, p.currency,
    COALESCE((SELECT SUM(d.amount) FROM supplier_payments d WHERE d.invoice_id = i.id), 0) AS paid
    FROM supplier_invoices i JOIN purchase_orders p ON p.id = i.purchase_id
    JOIN suppliers s ON s.id = i.supplier_id`;
  const selectInvoices = db.prepare(`${invoiceProjection} ORDER BY i.id DESC`);
  const findInvoice = db.prepare(`${invoiceProjection} WHERE i.id = ?`);
  const selectInvoiceReceipts = db.prepare("SELECT invoice_id AS invoiceId, receipt_id AS receiptId FROM supplier_invoice_receipts ORDER BY receipt_id");
  const selectPayments = db.prepare(`SELECT id, invoice_id AS invoiceId, amount, method, reference, paid_date AS paidDate
    FROM supplier_payments ORDER BY id DESC`);
  const findPaymentReference = db.prepare("SELECT id FROM supplier_payments WHERE invoice_id = ? AND method = ? AND reference = ? COLLATE NOCASE");
  const insertPayment = db.prepare(`INSERT INTO supplier_payments (
    invoice_id, amount, method, reference, paid_date, recorded_at, recorded_by
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`);

  const actions = {
    "supplier-invoice-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.purchaseId));
      const purchase = findPurchase.get(payload.purchaseId);
      requireInput(purchase, "invoice-purchase", 409);
      const reference = text(payload.reference, 80);
      requireInput(!findDuplicateInvoice.get(purchase.supplierId, reference), "invoice-duplicate", 409);
      const { receiptIds } = payload;
      requireInput(Array.isArray(receiptIds) && receiptIds.length > 0 && new Set(receiptIds).size === receiptIds.length);
      const unbilled = new Set(availableReceipts.all(purchase.id).map(({ id }) => id));
      requireInput(receiptIds.every((id) => unbilled.has(id)), "invoice-receipt", 409);
      const total = amount(payload.total, purchase.currency);
      requireInput(total <= purchase.total - purchaseTotal.get(purchase.id).invoiced, "invoice-over-total", 409);
      const id = Number(insertInvoice.run(purchase.id, purchase.supplierId, reference,
        calendarDate(payload.invoiceDate), total, now, actor).lastInsertRowid);
      for (const receiptId of receiptIds) insertInvoiceReceipt.run(receiptId, id, purchase.id);
      return id;
    },
    "supplier-payment-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.invoiceId));
      const invoice = findInvoice.get(payload.invoiceId);
      requireInput(invoice, "payment-invoice", 409);
      requireInput(payload.expectedPaid === invoice.paid, "payment-changed", 409);
      const value = amount(payload.amount, invoice.currency);
      requireInput(value <= invoice.total - invoice.paid, "payment-over-balance", 409);
      const { method } = payload;
      requireInput(["cash", "transfer", "check"].includes(method));
      const rawReference = typeof payload.reference === "string" ? payload.reference.trim() : "";
      const reference = method === "cash" && !rawReference ? null : text(rawReference, 80);
      requireInput(!reference || !findPaymentReference.get(invoice.id, method, reference), "payment-duplicate", 409);
      insertPayment.run(invoice.id, value, method, reference, calendarDate(payload.paidDate), now, actor);
      return invoice.id;
    }
  };

  function snapshot() {
    const receiptIds = Map.groupBy(selectInvoiceReceipts.all(), (row) => row.invoiceId);
    const payments = Map.groupBy(selectPayments.all(), (row) => row.invoiceId);
    return selectInvoices.all().map((invoice) => ({
      ...invoice,
      receiptIds: (receiptIds.get(invoice.id) ?? []).map((row) => row.receiptId),
      payments: payments.get(invoice.id) ?? []
    }));
  }

  return { actions, snapshot };
}
