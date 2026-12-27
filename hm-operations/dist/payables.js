"use strict";

let supplierInvoices = [];
let activeSupplierInvoiceId = null;
const supplierInvoiceDialog = document.querySelector("#supplier-invoice-dialog");
const supplierInvoiceDetail = document.querySelector("#supplier-invoice-detail");
const supplierInvoiceForm = document.querySelector("#supplier-invoice-form");
const supplierFilter = document.querySelector("#payables-supplier");
const confirmedPaymentMethods = { cash: "نقد", transfer: "حوالة بنكية", check: "شيك محصّل" };

function invoiceChoices(purchase) {
  const invoices = supplierInvoices.filter((invoice) => invoice.purchaseId === purchase.id);
  const billed = new Set(invoices.flatMap((invoice) => invoice.receiptIds));
  const limit = purchase.total - invoices.reduce((sum, invoice) => sum + invoice.total, 0);
  return { receipts: purchase.receipts.filter((receipt) => !billed.has(receipt.id)), limit };
}

function canInvoicePurchase(purchase) {
  if (!canPerform("supplier-invoice-create") || purchase.status !== "approved") return false;
  const { receipts, limit } = invoiceChoices(purchase);
  return receipts.length > 0 && limit > 0;
}

function invoiceLink(invoice) {
  return `<button type="button" class="text-button" data-payable="${invoice.id}"><bdi>${escapeText(invoice.reference)}</bdi></button>`;
}

function invoiceDateLabel(value) {
  return calendarFormat.format(new Date(value + "T12:00:00"));
}

function localCalendarDate() {
  const today = new Date();
  return [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) =>
    String(part).padStart(2, "0")).join("-");
}

function invoiceBalances(invoices, party) {
  const balances = new Map();
  for (const invoice of invoices) {
    const key = `${invoice[`${party}Id`]}/${invoice.currency}`;
    const balance = balances.get(key) ?? { total: 0, paid: 0, name: invoice[party], currency: invoice.currency };
    balance.total += invoice.total;
    balance.paid += invoice.paid;
    balances.set(key, balance);
  }
  return [...balances.values()].sort((a, b) => a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency));
}

function renderPaymentHistory(payments, currency) {
  if (!payments.length) return "";
  return `<section class="purchase-receipt-log">
    <h3>${t("سجل الدفعات")}</h3><ul>${payments.map((payment) =>
    `<li><span>${invoiceDateLabel(payment.paidDate)} · ${t(confirmedPaymentMethods[payment.method])}</span><strong>${money(payment.amount, currency)}</strong>${payment.reference ? `<bdi>${escapeText(payment.reference)}</bdi>` : ""}</li>`).join("")}</ul>
  </section>`;
}

function confirmedPaymentForm(id, invoice, limit) {
  return `<form id="${id}" class="supplier-payment" data-paid="${invoice.paid}" data-pending="${invoice.pendingCheque ?? 0}">
    <h3>${t("تسجيل دفعة مؤكدة")}</h3>
    <div class="fields">
      <label>${t("قيمة الدفعة")}<input name="amount" type="number" max="${limit / 1000}" required><small>${t(currencies[invoice.currency].label)}</small></label>
      <label>${t("تاريخ الدفعة")}<input name="paidDate" type="date" value="${localCalendarDate()}" required></label>
      <label>${t("طريقة الدفع")}<select name="method">${Object.entries(confirmedPaymentMethods).map(([key, label]) => `<option value="${key}">${t(label)}</option>`).join("")}</select></label>
      <label>${t("مرجع الدفعة")}<input name="reference" maxlength="80"></label>
    </div>
    <div class="dialog-actions"><button class="button primary" type="submit">${t("حفظ الدفعة")}</button></div>
  </form>`;
}

function renderPayables() {
  if (!canView("payables")) return;
  const selected = supplierFilter.value;
  supplierFilter.innerHTML = `<option value="all">${t("كل الموردين")}</option>` + suppliers.map((supplier) =>
    `<option value="${supplier.id}">${escapeText(supplier.name)}</option>`).join("");
  supplierFilter.value = suppliers.some((supplier) => String(supplier.id) === selected) ? selected : "all";
  const visible = supplierInvoices.filter((invoice) => supplierFilter.value === "all" || String(invoice.supplierId) === supplierFilter.value);
  $("#supplier-balances").innerHTML = table(["المورد", "العملة", "إجمالي الفواتير", "إجمالي الدفعات", "المبلغ المتبقي"],
    invoiceBalances(visible, "supplier").map(({ name, currency, total, paid }) =>
      [escapeText(name), t(currencies[currency].label), money(total, currency), money(paid, currency), money(total - paid, currency)]),
    "لا توجد أرصدة مسجّلة للموردين بعد.");
  $("#supplier-invoices").innerHTML = table(["رقم فاتورة المورد", "المورد", "أمر الشراء", "تاريخ الفاتورة", "قيمة فاتورة المورد", "المبلغ المتبقي"],
    visible.map((invoice) => [
      invoiceLink(invoice), escapeText(invoice.supplier), `<bdi>${purchaseNumber(invoice.purchaseId)}</bdi>`,
      invoiceDateLabel(invoice.invoiceDate), money(invoice.total, invoice.currency), money(invoice.total - invoice.paid, invoice.currency)
    ]), "لا توجد فواتير موردين بعد.");
}

function updateInvoiceReceipts() {
  const purchase = purchases.find((order) => order.id === Number(supplierInvoiceForm.elements.purchase.value));
  const { receipts, limit } = purchase ? invoiceChoices(purchase) : { receipts: [], limit: 0 };
  const total = supplierInvoiceForm.elements.total;
  if (purchase) setMoneyPrecision(recordCurrency(purchase), total);
  total.max = limit / 1000;
  $("#invoice-limit").textContent = purchase
    ? t("المتاح للفوترة {amount}", { amount: money(limit, recordCurrency(purchase)) }) : "";
  const product = purchase ? productFor(purchase.product) : null;
  $("#invoice-receipt-options").innerHTML = receipts.length ? receipts.map((receipt) => `
    <label class="invoice-receipt-option"><input type="checkbox" name="receipt" value="${receipt.id}" ${receipts.length === 1 ? "checked" : ""}>
      <bdi>GR-${receipt.id}</bdi><span>${purchaseQuantity(product, receipt.quantity)}</span><small>${dateFormat.format(new Date(receipt.receivedAt))}</small></label>`).join("")
    : `<p>${t("لا توجد وصولات استلام متاحة للفوترة.")}</p>`;
  supplierInvoiceForm.querySelector('[type="submit"]').disabled = !receipts.length || limit <= 0;
}

function openSupplierInvoice(purchaseId) {
  if (!canView("payables") || !canPerform("supplier-invoice-create")) return;
  const available = purchases.filter(canInvoicePurchase);
  if (!available.length || (purchaseId && !available.some((purchase) => purchase.id === purchaseId))) {
    return announce("لا توجد وصولات استلام متاحة للفوترة.");
  }
  supplierInvoiceForm.reset();
  const fields = supplierInvoiceForm.elements;
  fields.purchase.innerHTML = available.map((purchase) =>
    `<option value="${purchase.id}">${purchaseNumber(purchase.id)} / ${escapeText(purchase.supplier)}</option>`).join("");
  if (purchaseId) fields.purchase.value = String(purchaseId);
  fields.invoiceDate.value = localCalendarDate();
  $("#supplier-invoice-error").hidden = true;
  updateInvoiceReceipts();
  supplierInvoiceDialog.showModal();
}

async function saveSupplierInvoice() {
  const fields = supplierInvoiceForm.elements;
  const purchase = purchases.find((order) => order.id === Number(fields.purchase.value));
  if (!purchase) return orderError("#supplier-invoice-error", "لا توجد وصولات استلام متاحة للفوترة.");
  const receipts = [...supplierInvoiceForm.querySelectorAll('[name="receipt"]:checked')].map((input) => Number(input.value));
  if (!receipts.length) return orderError("#supplier-invoice-error", "اختاري وصل استلام واحدًا على الأقل.");
  const total = readMoney(fields.total, recordCurrency(purchase));
  if (!fields.reference.value.trim() || !Number.isSafeInteger(total) || total < 1) {
    return orderError("#supplier-invoice-error", "تحقق من بيانات العملية وأعد المحاولة.");
  }
  const id = await sendSharedCommand("supplier-invoice-create", {
    purchaseId: purchase.id, reference: fields.reference.value.trim(),
    invoiceDate: fields.invoiceDate.value, total, receiptIds: receipts
  });
  supplierInvoiceDialog.close();
  showSupplierInvoice(id);
}

function showSupplierInvoice(id) {
  if (!canView("payables")) return;
  const invoice = supplierInvoices.find((entry) => entry.id === id);
  if (!invoice) return;
  activeSupplierInvoiceId = id;
  const { currency } = invoice;
  const remaining = invoice.total - invoice.paid;
  const details = [
    ["رقم فاتورة المورد", `<bdi>${escapeText(invoice.reference)}</bdi>`],
    ["المورد", escapeText(invoice.supplier)],
    ["أمر الشراء", `<button type="button" class="text-button" data-payable-purchase="${invoice.purchaseId}" dir="ltr">${purchaseNumber(invoice.purchaseId)}</button>`],
    ["وصولات الاستلام", invoice.receiptIds.map((receipt) => `<bdi>GR-${receipt}</bdi>`).join("، ")],
    ["تاريخ الفاتورة", invoiceDateLabel(invoice.invoiceDate)],
    ["قيمة فاتورة المورد", money(invoice.total, currency)],
    ["إجمالي الدفعات", money(invoice.paid, currency)],
    ["المبلغ المتبقي", money(remaining, currency)]
  ];
  const log = renderPaymentHistory(invoice.payments, currency);
  const form = remaining > 0 && canPerform("supplier-payment-create")
    ? confirmedPaymentForm("supplier-payment-form", invoice, remaining) : "";
  $("#supplier-invoice-content").innerHTML = `<dl class="details">${details.map(([label, value]) =>
    `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>${log}${form}`;
  if (form) setMoneyPrecision(currency, $("#supplier-payment-form [name=amount]"));
  $("#supplier-payment-error").hidden = true;
  if (!supplierInvoiceDetail.open) supplierInvoiceDetail.showModal();
}

supplierFilter.addEventListener("change", renderPayables);
supplierInvoiceForm.elements.purchase.addEventListener("change", updateInvoiceReceipts);
supplierInvoiceForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => supplierInvoiceDialog.open && canPerform("supplier-invoice-create") && saveSupplierInvoice(),
    (error) => orderError("#supplier-invoice-error", operationError(error, "تعذّر حفظ الفاتورة.")));
});

supplierInvoiceDetail.addEventListener("change", (event) => {
  if (event.target.name === "method") event.target.form.elements.reference.required = event.target.value !== "cash";
});

supplierInvoiceDetail.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id !== "supplier-payment-form") return;
  event.preventDefault();
  const id = activeSupplierInvoiceId;
  withOperationLock(async () => {
    if (!supplierInvoiceDetail.open || activeSupplierInvoiceId !== id || !form.isConnected || !canPerform("supplier-payment-create")) return;
    const invoice = supplierInvoices.find((entry) => entry.id === id);
    if (!invoice) return;
    const fields = form.elements;
    const amount = readMoney(fields.amount, invoice.currency);
    if (!Number.isSafeInteger(amount) || amount < 1) return orderError("#supplier-payment-error", "تحقق من بيانات العملية وأعد المحاولة.");
    await sendSharedCommand("supplier-payment-create", {
      invoiceId: id, amount, paidDate: fields.paidDate.value, method: fields.method.value,
      reference: fields.reference.value.trim(), expectedPaid: Number(form.dataset.paid)
    });
    if (supplierInvoiceDetail.open && activeSupplierInvoiceId === id) {
      showSupplierInvoice(id);
      ($("#supplier-payment-form [name=amount]") ?? $("#supplier-invoice-actions button"))?.focus();
    }
  }, (error) => orderError("#supplier-payment-error", operationError(error, "تعذّر حفظ الدفعة.")));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "new-supplier-invoice") openSupplierInvoice();
  if (button.dataset.invoicePurchase) {
    purchaseDetailDialog.close();
    openSupplierInvoice(Number(button.dataset.invoicePurchase));
  }
  if (button.dataset.payable) {
    if (purchaseDetailDialog.open) purchaseDetailDialog.close();
    showSupplierInvoice(Number(button.dataset.payable));
  }
  if (button.dataset.payablePurchase) {
    supplierInvoiceDetail.close();
    showPurchaseDetail(Number(button.dataset.payablePurchase));
  }
});

supplierInvoiceDetail.addEventListener("close", () => {
  if (purchaseDetailDialog.open) return;
  $(`.view:not([hidden]) [data-payable="${activeSupplierInvoiceId}"]`)?.focus();
});
