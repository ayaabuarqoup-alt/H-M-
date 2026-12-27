"use strict";

let customerInvoices = [];
let activeCustomerInvoiceId = null;
const customerInvoiceDialog = document.querySelector("#customer-invoice-dialog");
const customerInvoiceDetail = document.querySelector("#customer-invoice-detail");
const customerInvoiceForm = document.querySelector("#customer-invoice-form");
const customerFilter = document.querySelector("#receivables-customer");

function customerInvoiceNumber(id) {
  return `SI-${id}`;
}

function customerInvoiceForSale(saleId) {
  return customerInvoices.find((invoice) => invoice.saleId === saleId);
}

function customerInvoiceLink(invoice) {
  return `<button type="button" class="text-button" data-customer-invoice="${invoice.id}" dir="ltr">${customerInvoiceNumber(invoice.id)}</button>`;
}

function renderReceivables() {
  if (!canView("receivables")) return;
  const customers = new Map(customerInvoices.map((invoice) => [String(invoice.customerId), invoice.customer]));
  const selected = customerFilter.value;
  customerFilter.innerHTML = `<option value="all">${t("كل العملاء")}</option>` + [...customers].map(([id, name]) =>
    `<option value="${id}">${escapeText(name)}</option>`).join("");
  customerFilter.value = customers.has(selected) ? selected : "all";
  const visible = customerInvoices.filter((invoice) => customerFilter.value === "all" || String(invoice.customerId) === customerFilter.value);
  $("#customer-balances").innerHTML = table(["العميل", "العملة", "إجمالي الفواتير", "إجمالي الدفعات", "المبلغ المتبقي"],
    invoiceBalances(visible, "customer").map(({ name, currency, total, paid }) =>
      [escapeText(name), t(currencies[currency].label), money(total, currency), money(paid, currency), money(total - paid, currency)]),
    "لا توجد أرصدة مسجّلة للعملاء بعد.");
  $("#customer-invoices").innerHTML = table(["رقم فاتورة البيع", "العميل", "سند التسليم", "تاريخ الفاتورة", "قيمة فاتورة البيع", "المبلغ المتبقي"],
    visible.map((invoice) => [
      customerInvoiceLink(invoice), escapeText(invoice.customer), `<bdi>${saleNumber(invoice.saleId)}</bdi>`,
      invoiceDateLabel(invoice.invoiceDate), money(invoice.total, invoice.currency), money(invoice.total - invoice.paid, invoice.currency)
    ]), "لا توجد فواتير بيع بعد.");
}

function updateCustomerInvoiceSummary() {
  const sale = sales.find((entry) => entry.id === Number(customerInvoiceForm.elements.sale.value));
  if (!sale) return;
  $("#customer-invoice-summary").textContent = t("قيمة الفاتورة من السند: {amount}", {
    amount: money(sale.total, recordCurrency(sale))
  });
}

function openCustomerInvoice(saleId) {
  if (!canView("receivables") || !canPerform("customer-invoice-create")) return;
  const available = sales.filter((sale) => !customerInvoiceForSale(sale.id));
  if (!available.length || (saleId && !available.some((sale) => sale.id === saleId))) {
    return announce("لا توجد سندات تسليم متاحة للفوترة.");
  }
  customerInvoiceForm.reset();
  const fields = customerInvoiceForm.elements;
  fields.sale.innerHTML = available.map((sale) =>
    `<option value="${sale.id}">${saleNumber(sale.id)} / ${escapeText(customerName(sale))}</option>`).join("");
  if (saleId) fields.sale.value = String(saleId);
  fields.invoiceDate.value = localCalendarDate();
  $("#customer-invoice-error").hidden = true;
  updateCustomerInvoiceSummary();
  if (detailDialog.open) detailDialog.close();
  customerInvoiceDialog.showModal();
}

async function saveCustomerInvoice() {
  const fields = customerInvoiceForm.elements;
  const id = await sendSharedCommand("customer-invoice-create", {
    saleId: Number(fields.sale.value),
    invoiceDate: fields.invoiceDate.value
  });
  customerInvoiceDialog.close();
  showCustomerInvoice(id);
}

function showCustomerInvoice(id) {
  if (!canView("receivables")) return;
  const invoice = customerInvoices.find((entry) => entry.id === id);
  if (!invoice) return;
  activeCustomerInvoiceId = id;
  const { currency, pendingCheque } = invoice;
  const remaining = invoice.total - invoice.paid;
  const limit = remaining - pendingCheque;
  const details = [
    ["رقم فاتورة البيع", `<bdi>${customerInvoiceNumber(invoice.id)}</bdi>`],
    ["العميل", escapeText(invoice.customer)],
    ["سند التسليم", `<button type="button" class="text-button" data-invoiced-sale="${invoice.saleId}" dir="ltr">${saleNumber(invoice.saleId)}</button>`],
    ["تاريخ الفاتورة", invoiceDateLabel(invoice.invoiceDate)],
    ["قيمة فاتورة البيع", money(invoice.total, currency)],
    ["المحصّل من دفعة التسليم", money(invoice.deliveryPaid, currency)],
    ["الدفعات اللاحقة", money(invoice.laterPaid, currency)],
    ["المبلغ المتبقي", money(remaining, currency)]
  ];
  if (pendingCheque > 0) details.push(["شيك تسليم بانتظار التحصيل", money(pendingCheque, currency)]);
  const note = pendingCheque > 0
    ? `<p class="order-availability">${t("المتاح لتسجيل دفعة الآن {amount} لحين تأكيد تحصيل الشيك.", { amount: money(limit, currency) })}</p>` : "";
  const form = limit > 0 && canPerform("customer-payment-create")
    ? confirmedPaymentForm("customer-payment-form", invoice, limit) : "";
  $("#customer-invoice-content").innerHTML = `<dl class="details">${details.map(([label, value]) =>
    `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>${note}${renderPaymentHistory(invoice.payments, currency)}${form}`;
  if (form) setMoneyPrecision(currency, $("#customer-payment-form [name=amount]"));
  $("#customer-payment-error").hidden = true;
  if (!customerInvoiceDetail.open) customerInvoiceDetail.showModal();
}

customerFilter.addEventListener("change", renderReceivables);
customerInvoiceForm.elements.sale.addEventListener("change", updateCustomerInvoiceSummary);
customerInvoiceForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => customerInvoiceDialog.open && canPerform("customer-invoice-create") && saveCustomerInvoice(),
    (error) => orderError("#customer-invoice-error", operationError(error, "تعذّر حفظ الفاتورة.")));
});

customerInvoiceDetail.addEventListener("change", (event) => {
  if (event.target.name === "method") event.target.form.elements.reference.required = event.target.value !== "cash";
});

customerInvoiceDetail.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id !== "customer-payment-form") return;
  event.preventDefault();
  const id = activeCustomerInvoiceId;
  withOperationLock(async () => {
    if (!customerInvoiceDetail.open || activeCustomerInvoiceId !== id || !form.isConnected || !canPerform("customer-payment-create")) return;
    const invoice = customerInvoices.find((entry) => entry.id === id);
    if (!invoice) return;
    const fields = form.elements;
    const amount = readMoney(fields.amount, invoice.currency);
    if (!Number.isSafeInteger(amount) || amount < 1) return orderError("#customer-payment-error", "تحقق من بيانات العملية وأعد المحاولة.");
    await sendSharedCommand("customer-payment-create", {
      invoiceId: id, amount, paidDate: fields.paidDate.value, method: fields.method.value,
      reference: fields.reference.value.trim(), expectedPaid: Number(form.dataset.paid),
      expectedPendingCheque: Number(form.dataset.pending)
    });
    if (customerInvoiceDetail.open && activeCustomerInvoiceId === id) {
      showCustomerInvoice(id);
      ($("#customer-payment-form [name=amount]") ?? $("#customer-invoice-actions button"))?.focus();
    }
  }, (error) => orderError("#customer-payment-error", operationError(error, "تعذّر حفظ الدفعة.")));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "new-customer-invoice") openCustomerInvoice();
  if (button.dataset.invoiceSale) openCustomerInvoice(Number(button.dataset.invoiceSale));
  if (button.dataset.customerInvoice && canView("receivables")) {
    if (detailDialog.open) detailDialog.close();
    showCustomerInvoice(Number(button.dataset.customerInvoice));
  }
  if (button.dataset.invoicedSale) {
    customerInvoiceDetail.close();
    showDetail(Number(button.dataset.invoicedSale));
  }
});

customerInvoiceDetail.addEventListener("close", () => {
  if (!detailDialog.open) $(`.view:not([hidden]) [data-customer-invoice="${activeCustomerInvoiceId}"]`)?.focus();
});
