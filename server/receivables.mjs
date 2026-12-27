export function createReceivables(db, { requireInput, text, amount, calendarDate, currencyIncrement, invoiceCostConversions }) {
  const findSale = db.prepare("SELECT customer, order_id AS orderId, quantity, currency FROM sales WHERE id = ?");
  const findInvoiceBySale = db.prepare("SELECT id FROM customer_invoices WHERE sale_id = ?");
  const findCustomer = db.prepare("SELECT id FROM customers WHERE name_key = ?");
  const insertCustomer = db.prepare("INSERT INTO customers (name, name_key) VALUES (?, ?) ON CONFLICT(name_key) DO NOTHING");
  const insertInvoice = db.prepare(`INSERT INTO customer_invoices (
    id, sale_id, customer_id, invoice_date, created_at, created_by
  ) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM customer_invoices), ?, ?, ?, ?, ?)`);
  const fulfillmentCost = db.prepare(`SELECT SUM(r.quantity) AS received,
    SUM(CASE WHEN cost.currency = ? THEN r.quantity ELSE 0 END) AS costed, SUM(cost.total) AS total
    FROM production_receipts r LEFT JOIN production_receipt_costs cost ON cost.receipt_id = r.id
    WHERE r.order_id = ?`);
  const saveInvoiceCost = db.prepare('INSERT INTO customer_invoice_costs (invoice_id, total) VALUES (?, ?)');
  const saveInvoiceCostConversion = db.prepare(`INSERT INTO customer_invoice_cost_conversions
    (invoice_id, source_currency, source_total, rate_millionths) VALUES (?, ?, ?, ?)`);
  const invoiceProjection = `SELECT i.id, i.sale_id AS saleId, i.customer_id AS customerId, c.name AS customer,
    i.invoice_date AS invoiceDate, s.currency, s.total, s.quantity, p.name AS productName,
    frozen.total AS costTotal, s.total - frozen.total AS grossProfit, s.check_number AS deliveryChequeReference,
    CASE WHEN s.payment = 'cash' OR s.check_status = 'cleared' THEN s.received ELSE 0 END AS deliveryPaid,
    CASE WHEN s.check_status = 'received' THEN s.received ELSE 0 END AS pendingCheque,
    COALESCE((SELECT SUM(p.amount) FROM customer_payments p WHERE p.invoice_id = i.id), 0) AS laterPaid
    FROM customer_invoices i JOIN sales s ON s.id = i.sale_id JOIN customers c ON c.id = i.customer_id
    JOIN products p ON p.id = s.product LEFT JOIN customer_invoice_costs frozen ON frozen.invoice_id = i.id`;
  const selectInvoices = db.prepare(`${invoiceProjection} ORDER BY i.id DESC`);
  const findInvoice = db.prepare(`${invoiceProjection} WHERE i.id = ?`);
  const selectPayments = db.prepare(`SELECT id, invoice_id AS invoiceId, amount, method, reference, paid_date AS paidDate
    FROM customer_payments ORDER BY id DESC`);
  const findPaymentReference = db.prepare("SELECT id FROM customer_payments WHERE invoice_id = ? AND method = ? AND reference = ? COLLATE NOCASE");
  const insertPayment = db.prepare(`INSERT INTO customer_payments (
    invoice_id, amount, method, reference, paid_date, recorded_at, recorded_by
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const selectReturns = db.prepare(`SELECT id, invoice_id AS invoiceId, quantity, refund_amount AS refund,
    cost_reversed AS cost, returned_date AS returnedDate FROM customer_sales_returns ORDER BY id`);
  const returnedQuantity = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS quantity FROM customer_sales_returns WHERE invoice_id = ?');
  const insertReturn = db.prepare(`INSERT INTO customer_sales_returns
    (invoice_id, quantity, refund_amount, cost_reversed, returned_date, recorded_at, recorded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const returnedStock = db.prepare(`SELECT COALESCE(SUM(r.quantity), 0) AS quantity FROM customer_sales_returns r
    JOIN customer_invoices i ON i.id = r.invoice_id JOIN sales s ON s.id = i.sale_id WHERE s.product = ?`);

  function isReturnable(invoice) {
    return invoice.deliveryPaid + invoice.laterPaid === invoice.total && !invoice.pendingCheque;
  }

  // Allocate rounding cumulatively so returning every piece reverses the exact original total.
  function allocated(total, quantity, soldQuantity, increment = 1) {
    const denominator = BigInt(soldQuantity) * BigInt(increment);
    const numerator = BigInt(total) * BigInt(quantity);
    return Number((numerator + denominator / 2n) / denominator) * increment;
  }

  const actions = {
    "customer-invoice-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.saleId));
      const sale = findSale.get(payload.saleId);
      requireInput(sale, "customer-invoice-delivery", 409);
      requireInput(!findInvoiceBySale.get(payload.saleId), "customer-invoice-duplicate", 409);
      const name = sale.customer.trim().replace(/\s+/gu, " ").normalize('NFC');
      const key = name.normalize("NFC").toLowerCase();
      insertCustomer.run(name, key);
      const { id: customerId } = findCustomer.get(key);
      const id = Number(insertInvoice.run(payload.saleId, customerId, calendarDate(payload.invoiceDate), now, actor).lastInsertRowid);
      if (sale.orderId != null) {
        const conversion = invoiceCostConversions.get(payload.saleId);
        if (conversion) {
          const { sourceCurrency, targetCurrency, rateMillionths } = conversion;
          requireInput(targetCurrency === sale.currency && sourceCurrency !== targetCurrency &&
            Object.hasOwn(currencyIncrement, sourceCurrency) && Number.isSafeInteger(rateMillionths) && rateMillionths > 0,
            'customer-invoice-cost-conversion');
          const { received, costed, total } = fulfillmentCost.get(sourceCurrency, sale.orderId);
          requireInput(received === sale.quantity && costed === sale.quantity && Number.isSafeInteger(total), 'customer-invoice-cost-conversion', 409);
          const converted = allocated(total, rateMillionths, 1_000_000, currencyIncrement[sale.currency]);
          requireInput(Number.isSafeInteger(converted), 'customer-invoice-cost-conversion');
          saveInvoiceCost.run(id, converted);
          saveInvoiceCostConversion.run(id, sourceCurrency, total, rateMillionths);
          return id;
        }
        const { received, costed, total } = fulfillmentCost.get(sale.currency, sale.orderId);
        if (received === sale.quantity && costed === sale.quantity && Number.isSafeInteger(total)) {
          saveInvoiceCost.run(id, total);
        }
      }
      return id;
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
    },
    "customer-return-create"(payload, now, actor) {
      requireInput(Number.isSafeInteger(payload.invoiceId) && Number.isSafeInteger(payload.quantity) && payload.quantity > 0);
      const invoice = findInvoice.get(payload.invoiceId);
      requireInput(invoice && isReturnable(invoice), "customer-return-ineligible", 409);
      const prior = returnedQuantity.get(invoice.id).quantity;
      requireInput(payload.expectedReturned === prior, "customer-return-changed", 409);
      const next = prior + payload.quantity;
      requireInput(next <= invoice.quantity, "customer-return-quantity", 409);
      const date = calendarDate(payload.returnedDate);
      requireInput(date >= invoice.invoiceDate, "customer-return-date");
      const increment = currencyIncrement[invoice.currency];
      const refund = allocated(invoice.total, next, invoice.quantity, increment) -
        allocated(invoice.total, prior, invoice.quantity, increment);
      // Record no cost reversal when the original sale has no recorded cost.
      const cost = invoice.costTotal == null ? 0 :
        allocated(invoice.costTotal, next, invoice.quantity) - allocated(invoice.costTotal, prior, invoice.quantity);
      return Number(insertReturn.run(invoice.id, payload.quantity, refund, cost, date, now, actor).lastInsertRowid);
    }
  };

  function snapshot() {
    const payments = Map.groupBy(selectPayments.all(), (payment) => payment.invoiceId);
    const returns = Map.groupBy(selectReturns.all(), (entry) => entry.invoiceId);
    return selectInvoices.all().map((invoice) => {
      const entries = returns.get(invoice.id) ?? [];
      const summary = entries.reduce((totals, entry) => ({
        quantity: totals.quantity + entry.quantity,
        refund: totals.refund + entry.refund,
        cost: totals.cost + entry.cost
      }), { quantity: 0, refund: 0, cost: 0 });
      return {
        ...invoice,
        paid: invoice.deliveryPaid + invoice.laterPaid,
        payments: payments.get(invoice.id) ?? [],
        returns: entries,
        returnedQuantity: summary.quantity,
        returnableQuantity: isReturnable(invoice) ? invoice.quantity - summary.quantity : 0,
        refundTotal: summary.refund,
        netRevenue: invoice.total - summary.refund,
        netCost: invoice.costTotal == null ? null : invoice.costTotal - summary.cost,
        netGrossProfit: invoice.grossProfit == null ? null : invoice.grossProfit - summary.refund + summary.cost
      };
    });
  }

  return { actions, snapshot, returnedToStock: (product) => returnedStock.get(product).quantity };
}
