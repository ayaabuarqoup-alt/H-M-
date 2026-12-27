"use strict";

let purchases = [];
let suppliers = [];
let activePurchaseId = null;
const purchaseDialog = document.querySelector("#purchase-dialog");
const purchaseDetailDialog = document.querySelector("#purchase-detail-dialog");
const supplierDialog = document.querySelector("#supplier-dialog");
const purchaseForm = document.querySelector("#purchase-form");
const supplierForm = document.querySelector("#supplier-form");

function purchaseNumber(id) {
  return `PO-${id}`;
}

function purchaseStatus(purchase) {
  if (purchase.status === "cancelled") return '<span class="badge neutral">' + t("ملغى") + "</span>";
  if (purchase.status === "pending") return '<span class="badge supervisor">' + t("بانتظار الاعتماد") + "</span>";
  if (purchase.received === purchase.quantity) return '<span class="badge reviewed">' + t("تم الاستلام") + "</span>";
  const label = purchase.received ? "استلام جزئي" : "بانتظار الاستلام";
  return '<span class="badge accounting">' + t(label) + "</span>";
}

function purchaseLink(purchase) {
  const reference = purchaseNumber(purchase.id);
  return `<button type="button" class="text-button" data-purchase="${purchase.id}" dir="ltr" aria-label="${t("تفاصيل أمر الشراء {id}", { id: reference })}">${reference}</button>`;
}

function purchaseQuantity(product, value) {
  return t("{count} {unit}", { count: number.format(value), unit: t(productUnit(product)) });
}

function renderPurchasing() {
  if (!canView("purchases")) return;
  const columns = ["أمر الشراء", "المورد", "الصنف", "الكمية المطلوبة", "الكمية المستلمة", "الحالة"];
  const showCost = sharedViewer?.finance;
  if (showCost) columns.splice(5, 0, "قيمة أمر الشراء");
  const rows = purchases.map((purchase) => {
    const product = productFor(purchase.product);
    const cells = [
      purchaseLink(purchase), escapeText(purchase.supplier), t(product.name),
      purchaseQuantity(product, purchase.quantity), purchaseQuantity(product, purchase.received), purchaseStatus(purchase)
    ];
    if (showCost) cells.splice(5, 0, money(purchase.total, recordCurrency(purchase)));
    return cells;
  });
  $("#purchase-orders").innerHTML = table(columns, rows, "لا توجد أوامر شراء بعد.");
  $("#suppliers-table").innerHTML = table(["رمز المورد", "اسم المورد"], suppliers.map((supplier) => [
    `<bdi>SUP-${supplier.id}</bdi>`, escapeText(supplier.name)
  ]), "لا يوجد موردون بعد.");
  $("#partner-purchase-orders").innerHTML = table(["أمر الشراء", "الصنف", "الحالة"], purchases.slice(0, 4).map((purchase) => [
    purchaseLink(purchase), t(productFor(purchase.product).name), purchaseStatus(purchase)
  ]), "لا توجد أوامر شراء بعد.");
}

function updatePurchaseUnit() {
  const product = productFor(purchaseForm.elements.product.value);
  if (product) $("#purchase-unit").textContent = t("الوحدة: {unit}", { unit: t(productUnit(product)) });
}

function openPurchaseForm() {
  if (!canPerform("purchase-create")) return;
  purchaseForm.reset();
  purchaseForm.elements.supplier.innerHTML = suppliers.map((supplier) =>
    `<option value="${supplier.id}">${escapeText(supplier.name)}</option>`).join("");
  purchaseForm.elements.product.innerHTML = products.map((product) =>
    `<option value="${product.id}">${t(product.name)}</option>`).join("");
  setMoneyPrecision(purchaseForm.elements.currency.value, purchaseForm.elements.total);
  updatePurchaseUnit();
  $("#purchase-error").hidden = true;
  purchaseDialog.showModal();
}

function showPurchaseDetail(id) {
  if (!canView("purchases")) return;
  const purchase = purchases.find((entry) => entry.id === id);
  if (!purchase) return;
  activePurchaseId = id;
  const product = productFor(purchase.product);
  const remaining = purchase.quantity - purchase.received;
  const details = [
    ["أمر الشراء", `<bdi>${purchaseNumber(id)}</bdi>`],
    ["الحالة", purchaseStatus(purchase)],
    ["المورد", escapeText(purchase.supplier)],
    ["الصنف", t(product.name)],
    ["الكمية المطلوبة", purchaseQuantity(product, purchase.quantity)],
    ["الكمية المستلمة", purchaseQuantity(product, purchase.received)],
    ["المتبقي للاستلام", purchaseQuantity(product, remaining)]
  ];
  if (Number.isSafeInteger(purchase.total)) {
    details.push(["قيمة أمر الشراء", money(purchase.total, recordCurrency(purchase))]);
  }
  const invoices = supplierInvoices.filter((invoice) => invoice.purchaseId === id);
  if (invoices.length && canView("payables")) {
    details.push(["فواتير الموردين", invoices.map(invoiceLink).join("، ")]);
  }
  const receipt = purchase.status === "approved" && remaining > 0 && canPerform("purchase-receive") ? `
    <form class="production-receipt" id="purchase-receipt-form" data-received="${purchase.received}">
      <label>${t("الكمية المستلمة الآن")}<input type="number" name="quantity" min="1" max="${remaining}" step="1" required><small>${t("الوحدة: {unit}", { unit: t(productUnit(product)) })}</small></label>
      <button type="submit" class="button primary">${t("تسجيل استلام بضاعة")}</button>
    </form>` : "";
  const history = purchase.receipts.length ? `<section class="purchase-receipt-log">
    <h3>${t("سجل الاستلام")}</h3><ul>${purchase.receipts.map((entry) =>
    `<li><bdi>GR-${entry.id}</bdi><strong>${purchaseQuantity(product, entry.quantity)}</strong><span>${dateFormat.format(new Date(entry.receivedAt))}</span></li>`).join("")}</ul>
  </section>` : "";
  $("#purchase-detail-content").innerHTML = `<dl class="details">${details.map(([label, value]) =>
    `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>${receipt}${history}`;
  const actions = [];
  if (purchase.status === "pending" && canPerform("purchase-approve")) {
    actions.push(`<button type="button" class="button primary" data-purchase-action="purchase-approve">${t("اعتماد أمر الشراء")}</button>`);
  }
  if (purchase.status === "pending" && canPerform("purchase-cancel")) {
    actions.push(`<button type="button" class="button outline" data-purchase-action="purchase-cancel">${t("إلغاء أمر الشراء")}</button>`);
  }
  if (canView("payables") && canInvoicePurchase(purchase)) {
    actions.push(`<button type="button" class="button primary" data-invoice-purchase="${id}">${t("إضافة فاتورة مورد")}</button>`);
  }
  actions.push(`<button type="button" class="button outline" data-close>${t("إغلاق")}</button>`);
  $("#purchase-detail-actions").innerHTML = actions.join("");
  $("#purchase-detail-error").hidden = true;
  if (!purchaseDetailDialog.open) purchaseDetailDialog.showModal();
}

function purchaseFailure(selector, error) {
  orderError(selector, operationError(error, "تعذّر حفظ عملية الشراء."));
}

async function savePurchase() {
  if (!canPerform("purchase-create")) return;
  const fields = purchaseForm.elements;
  const total = readMoney(fields.total, fields.currency.value);
  if (!Number.isSafeInteger(total) || total < 1) return orderError("#purchase-error", "تحقق من بيانات العملية وأعد المحاولة.");
  const id = await sendSharedCommand("purchase-create", {
    supplierId: Number(fields.supplier.value), product: fields.product.value,
    quantity: fields.quantity.valueAsNumber, currency: fields.currency.value, total
  });
  purchaseDialog.close();
  showPurchaseDetail(id);
}

async function updatePurchase(id, action, payload = {}) {
  if (!canPerform(action)) return;
  await sendSharedCommand(action, { purchaseId: id, ...payload });
  if (!purchaseDetailDialog.open || activePurchaseId !== id) return;
  showPurchaseDetail(id);
  ($("#purchase-receipt-form input") ?? $("#purchase-detail-actions button"))?.focus();
}

purchaseForm.elements.product.addEventListener("change", updatePurchaseUnit);
purchaseForm.elements.currency.addEventListener("change", () =>
  setMoneyPrecision(purchaseForm.elements.currency.value, purchaseForm.elements.total));
purchaseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => purchaseDialog.open && savePurchase(), (error) => purchaseFailure("#purchase-error", error));
});

supplierForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(async () => {
    if (!supplierDialog.open || !canPerform("supplier-create")) return;
    const name = supplierForm.elements.name.value.trim();
    if (!name) return orderError("#supplier-error", "أدخل اسم المورد.");
    await sendSharedCommand("supplier-create", { name });
    supplierDialog.close();
    announce("تم حفظ المورد.");
  }, (error) => purchaseFailure("#supplier-error", error));
});

purchaseDetailDialog.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id !== "purchase-receipt-form") return;
  event.preventDefault();
  const id = activePurchaseId;
  withOperationLock(() => {
    if (!purchaseDetailDialog.open || activePurchaseId !== id || !form.isConnected) return;
    return updatePurchase(id, "purchase-receive", {
      quantity: form.elements.quantity.valueAsNumber, expectedReceived: Number(form.dataset.received)
    });
  }, (error) => purchaseFailure("#purchase-detail-error", error));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "new-purchase") openPurchaseForm();
  if (button.id === "new-supplier" && canPerform("supplier-create")) {
    supplierForm.reset();
    $("#supplier-error").hidden = true;
    supplierDialog.showModal();
  }
  if (button.dataset.purchase) showPurchaseDetail(Number(button.dataset.purchase));
  const action = button.dataset.purchaseAction;
  if (!action || !canPerform(action)) return;
  if (action === "purchase-cancel" && !window.confirm(t("هل تريد إلغاء أمر الشراء؟"))) return;
  const id = activePurchaseId;
  withOperationLock(() => purchaseDetailDialog.open && activePurchaseId === id && updatePurchase(id, action),
    (error) => purchaseFailure("#purchase-detail-error", error));
});

purchaseDetailDialog.addEventListener("close", () => {
  $(`.view:not([hidden]) [data-purchase="${activePurchaseId}"]`)?.focus();
});
