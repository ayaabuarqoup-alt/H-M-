export function createReceivables(db, { requireInput, text, amount, calendarDate }) {
  const findSale = db.prepare("SELECT customer FROM sales WHERE id = ?");
  const findInvoiceBySale = db.prepare("SELECT id FROM customer_invoices WHERE sale_id = ?");
  const findCustomer = db.prepare("SELECT id FROM customers WHERE name_key = ?");
  const insertCustomer = db.prepare("INSERT INTO customers (name, name_key) VALUES (?, ?) ON CONFLICT(name_key) DO NOTHING");
  const insertInvoice = db.prepare(`INSERT INTO customer_invoices (
    id, sale_id, customer_id, invoice_date, created_at, created_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM customer_invoices), ?, ?, ?, ?, ?)`);
  const invoiceProjection = `SELECT i.id, i.sale_id AS saleId, i.customer_id AS customerId, c.name AS customer,
    i.invoice_date AS invoiceDate, s.currency, s.total, s.check_number AS deliveryChequeReference,
    CASE WHEN s.payment = 'cash' OR s.check_status = 'cleared' THEN s.received ELSE 0 END AS deliveryPaid,
    CASE WHEN s.check_status = 'received' THEN s.received ELSE 0 END AS pendingCheque,
    COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.invoice_id = i.id), 0) AS laterPaid
    FROM customer_invoices i JOIN sales s ON s.id = i.sale_id JOIN customers c ON c.id = i.customer_id`;
  const selectInvoices = db.prepare(`${invoiceProjection} ORDER BY i.id DESC`);
  const findInvoice = db.prepare(`${invoiceProjection} WHERE i.id = ?`);
  const selectPayments = db.prepare(`SELECT id, invoice_id AS invoiceId, amount, method, reference, paid_date AS paidDate
    FROM customer_payments ORDER BY id DESC`);
  const findPaymentReference = db.prepare("SELECT id FROM customer_payments WHERE invoice_id = ? AND method = ? AND reference = ? COLLATE NOCASE");
  const insertPayment = db.prepare(`INSERT INTO customer_payments (
    invoice_id, amount, method, reference, paid_date, recorded_at, recorded_by
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`);

  const actions = {
    "customer-invoice-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.saleId));
      const sale = findSale.get(payload.saleId);
      requireInput(sale, "customer-invoice-delivery", 409);
      requireInput(!findInvoiceBySale.get(payload.saleId), "customer-invoice-duplicate", 409);
      const name = sale.customer.trim().replace(/\s+/gu, " ");
      const key = name.normalize("NFC").toLowerCase();
      insertCustomer.run(name, key);
      const { id: customerId } = findCustomer.get(key);
      return Number(insertInvoice.run(payload.saleId, customerId, calendarDate(payload.invoiceDate), now, actor).lastInsertRowid);
    },
    "customer-payment-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.invoiceId));
      const invoice = findInvoice.get(payload.invoiceId);
      requireInput(invoice, "payment-invoice", 409);
      const paid = invoice.deliveryPaid + invoice.laterPaid;
      requireInput(payload.expectedPaid === paid && payload.expectedPendingCheque === invoice.pendingCheque, "payment-changed", 409);
      const value = amount(payload.amount, invoice.currency);
      const remaining = invoice.total - paid;
      requireInput(value <= remaining, "payment-over-balance", 409);
      requireInput(value <= remaining - invoice.pendingCheque, "customer-pending-cheque", 409);
      const { method } = payload;
      requireInput(["cash", "transfer", "check"].includes(method));
      const rawReference = typeof payload.reference === "string" ? payload.reference.trim() : "";
      const reference = method === "cash" && !rawReference ? null : text(rawReference, 80);
      requireInput(method !== "check" || reference.toLowerCase() !== invoice.deliveryChequeReference?.trim().toLowerCase(),
        "customer-duplicate-delivery-cheque", 409);
      requireInput(!reference || !findPaymentReference.get(invoice.id, method, reference), "payment-duplicate", 409);
      insertPayment.run(invoice.id, value, method, reference, calendarDate(payload.paidDate), now, actor);
      return invoice.id;
    }
  };

  function snapshot() {
    const payments = Map.groupBy(selectPayments.all(), (payment) => payment.invoiceId);
    return selectInvoices.all().map((invoice) => ({
      ...invoice,
      paid: invoice.deliveryPaid + invoice.laterPaid,
      payments: payments.get(invoice.id) ?? []
    }));
  }

  return { actions, snapshot };
}
