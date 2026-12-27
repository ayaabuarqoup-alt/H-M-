"use strict";

const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  receipt: '<path d="M5 3l2 1.5L9 3l3 1.5L15 3l2 1.5L19 3v18l-2-1.5-2 1.5-3-1.5L9 21l-2-1.5L5 21zM8 9h8M8 13h8M8 17h4"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',
  flask: '<path d="M9 3h6m-5 0v6l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3M8 14h8"/>',
  moon: '<path d="M20.5 14A8.7 8.7 0 0 1 10 3.5 9 9 0 1 0 20.5 14z"/>',
  factory: '<path d="M3 21V10l6 3V9l6 3V5h4l2 16zM7 17h1m3 0h1m3 0h1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clipboard: '<path d="M9 4H6a2 2 0 0 0-2 2v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a16 16 0 0 1 0 18 16 16 0 0 1 0-18z"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  login: '<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8m-3-3 2-2m-5 0 2-2"/>',
  logout: '<path d="M4 21h16M6 21V4h11v17M10 4v17m4-8h.01"/>',
  partners: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M16 4a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5v2"/>'
};
const { products, seedSales } = window.hmDemoData;
const statuses = { supervisor: "بانتظار المشرف", accounting: "بانتظار المحاسبة", reviewed: "تمت المراجعة" };
const payments = { cash: "نقد", check: "شيك", unpaid: "بدون دفعة" };
const saleShifts = { morning: "الصباحي", evening: "المسائي", night: "الليلي" };
const views = { overview: "نظرة عامة", partners: "بوابة الشركاء", production: "الإنتاج", orders: "طلبات العملاء", sales: "سجل المبيعات", receivables: "حسابات العملاء", purchases: "المشتريات والموردون", payables: "حسابات الموردين", stock: "المخزون" };
const legacyStorageKey = "hm-operations-demo-v1";
const storageKey = "hm-operations-demo-v2";
const viewKey = "hm-workspace-view";
const t = window.hmText;
let number, dateFormat, calendarFormat;
const $ = (selector) => document.querySelector(selector);
const saleDialog = $("#sale-dialog");
const detailDialog = $("#detail-dialog");
const form = $("#sale-form");
const fields = form.elements;
let { sales, orders } = sharedOperations ? { sales: [], orders: [] } : loadOperations();
let activeSale = null;
let linkedOrderId = null;
let currentView = "overview";
let toastTimer;
let operationPending = false;

function formatLocale() {
  const locale = window.hmLocale();
  number = new Intl.NumberFormat(locale);
  dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  calendarFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
}

function loadOperations() {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(state?.sales) && Array.isArray(state?.orders)) return state;
    const previousSales = JSON.parse(localStorage.getItem(legacyStorageKey));
    return { sales: Array.isArray(previousSales) ? previousSales : seedSales, orders: [] };
  } catch {
    return { sales: seedSales, orders: [] };
  }
}

function reloadOperations() {
  if (!sharedOperations) ({ sales, orders } = loadOperations());
}

function persist(nextSales, nextOrders = orders) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ sales: nextSales, orders: nextOrders }));
  } catch {
    return false;
  }
  sales = nextSales;
  orders = nextOrders;
  render();
  return true;
}

function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function stockBalance(product) {
  if (sharedOperations && sharedStock[product.id]) return sharedStock[product.id];
  const sold = sales.filter((sale) => sale.product === product.id).reduce((sum, sale) => sum + sale.quantity, 0);
  const matching = orders.filter((order) => order.product === product.id);
  const received = matching.reduce((sum, order) => sum + order.produced, 0);
  const reserved = matching.filter(isOpenOrder).reduce((sum, order) => sum + order.reserved + order.produced, 0);
  const onHand = product.opening + received - sold;
  return { onHand, reserved, available: onHand - reserved };
}

function available(product) {
  return stockBalance(product).available;
}

function productFor(id) {
  return products.find((product) => product.id === id);
}

function finishedProducts() {
  return products.filter((product) => !product.kind || product.kind === "finished");
}

function productUnit(product) {
  return product.unit === "bag" ? "كيس" : "قطعة";
}

function stockUnit(product, balance) {
  return balance.unit === "kg" ? "كيلوغرام" : productUnit(product);
}

function productKind(product) {
  return { material: "مواد خام", packaging: "تغليف" }[product.kind] ?? "منتج جاهز";
}

function status(sale) {
  return `<span class="badge ${sale.status}">${t(statuses[sale.status])}</span>`;
}

function saleNumber(id) {
  return `NS-${id}`;
}

function saleShift(sale) {
  return sale.shift ?? "night";
}

function saleCollected(sale) {
  const deliveryPaid = sale.payment === "cash" || sale.checkStatus === "cleared" ? sale.received : 0;
  return deliveryPaid + (sale.customerPaid ?? 0);
}

function customerName(sale) {
  return sale.id <= 1043 ? t(sale.customer) : sale.customer;
}

function table(headers, rows, emptyMessage) {
  if (!rows.length) return `<p class="empty">${t(emptyMessage)}</p>`;
  const labels = headers.map((header) => t(header));
  const head = labels.map((label) => `<th scope="col" role="columnheader">${label}</th>`).join("");
  const body = rows.map((row) => `<tr role="row">${row.map((value, index) =>
    `<td role="cell"><span class="compact-cell-label" aria-hidden="true">${labels[index]}</span><div class="table-cell-value">${value}</div></td>`
  ).join("")}</tr>`).join("");
  return `<table role="table"><thead role="rowgroup"><tr role="row">${head}</tr></thead><tbody role="rowgroup">${body}</tbody></table>`;
}
window.hmTable = table;

function saleTable(list, expanded = false) {
  const headers = ["سند التسليم", "العميل", "الشفت", ...(expanded ? ["الصنف", "الكمية"] : []), "قيمة البيع", "حالة المراجعة"];
  const rows = list.map((sale) => [
    `<button class="text-button" data-sale="${sale.id}" dir="ltr" aria-label="${t("تفاصيل سند {id}", { id: saleNumber(sale.id) })}">${saleNumber(sale.id)}</button>`,
    `<bdi>${escapeText(customerName(sale))}</bdi>`,
    t(saleShifts[saleShift(sale)]),
    ...(expanded ? [t(productFor(sale.product).name), number.format(sale.quantity)] : []),
    money(sale.total, recordCurrency(sale)),
    status(sale)
  ]);
  return table(headers, rows, "لا توجد عمليات تطابق البحث.");
}

function renderSales() {
  const query = $("#search").value.trim().toLocaleLowerCase("ar");
  const filter = $("#review-filter").value;
  const shift = $("#sales-shift").value;
  const matchingSales = sales.filter((sale) => {
    const matchesState = filter === "all" || sale.status === filter;
    return matchesState && `${saleNumber(sale.id)} ${sale.customer} ${customerName(sale)} ${sale.orderId ? orderNumber(sale.orderId) : ""}`.toLocaleLowerCase("ar").includes(query);
  });
  const visibleSales = matchingSales.filter((sale) => shift === "all" || saleShift(sale) === shift);
  $("#all-sales").innerHTML = saleTable(visibleSales, true);
  renderSalesChart(matchingSales, shift);
}

function renderOverview() {
  const shift = $("#overview-shift").value;
  const visible = sales.filter((sale) => shift === "all" || saleShift(sale) === shift);
  const count = (state) => visible.filter((sale) => sale.status === state).length;
  const cash = visible.filter((sale) => sale.payment === "cash");
  const metrics = [
    { label: "التسليمات المسجّلة", value: number.format(visible.length), description: "سندات التسليم", image: "receipt", tone: "" },
    { label: "بانتظار المشرف", value: number.format(count("supervisor")), description: "تسليمات تحتاج مطابقة", image: "clock", tone: "amber" },
    { label: "بانتظار المحاسبة", value: number.format(count("accounting")), description: "عمليات طابقها المشرف", image: "clipboard", tone: "" },
    { label: "المقبوض نقداً", value: moneyBreakdown(cash, (sale) => sale.received), description: "مجموع الدفعات النقدية", image: "cash", tone: "green" }
  ];
  $("#metrics").innerHTML = metrics.map((metric) => `<article class="metric"><div class="metric-head"><span>${t(metric.label)}</span><span class="metric-icon ${metric.tone}">${icon(metric.image)}</span></div><strong>${metric.value}</strong><small>${t(metric.description)}</small></article>`).join("");
  $("#recent-sales").innerHTML = saleTable(visible.slice(0, 4));
}

function render() {
  renderOverview();
  const stockItems = products.map((product) => {
    const balance = stockBalance(product);
    const threshold = balance.threshold ?? product.threshold;
    return { product, balance, threshold, low: balance.available <= threshold };
  });
  $("#stock-table").innerHTML = table(["رمز الصنف", "الصنف", "الوحدة", "الرصيد الفعلي", "الكمية المحجوزة", "الرصيد المتاح", "حد التنبيه", "الحالة"], stockItems.map(({ product, balance, threshold, low }) => [
      `<bdi>${product.id}</bdi>`,
      `${t(product.name)}<small class="partner-table-note">${t(productKind(product))}</small>`,
      t(stockUnit(product, balance)),
      number.format(balance.onHand),
      number.format(balance.reserved),
      number.format(balance.available),
      number.format(threshold),
      `<span class="badge ${low ? "supervisor" : "reviewed"}">${t(low ? "مخزون منخفض" : "متوفر")}</span>`
  ]), "لا توجد أصناف.");
  renderStockChart(stockItems);
  renderSales();
  renderOrders();
  const lowStockCount = stockItems.filter((item) => item.low).length;
  $("#overview-ready-orders").textContent = number.format(orders.filter(isReadyOrder).length);
  $("#overview-production-orders").textContent = number.format(orders.filter((order) => isOpenOrder(order) && orderShortage(order) > 0).length);
  $("#overview-low-stock").textContent = number.format(lowStockCount);
  window.hmRenderPartners(sales, lowStockCount);
  renderPurchasing();
  renderPayables();
  renderReceivables();
}

function showView(view, focusHeading = false) {
  if (!canView(view)) return;
  currentView = view;
  clearTimeout(toastTimer);
  $("#feedback").hidden = true;
  try {
    sessionStorage.setItem(viewKey, view);
  } catch {
    // Navigation remains available when session storage is unavailable.
  }
  document.querySelectorAll(".view").forEach((section) => { section.hidden = section.id !== view; });
  document.querySelectorAll(".nav-link").forEach((link) => {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  $("#breadcrumb").textContent = t(views[view]);
  if (focusHeading) {
    const heading = $(`#${view} h1`);
    heading.tabIndex = -1;
    heading.focus();
  }
}

function updateQuantity() {
  const order = orders.find((entry) => entry.id === linkedOrderId);
  const balance = linkedOrderId
    ? (order && isReadyOrder(order) ? order.quantity : 0)
    : available(productFor(fields.product.value));
  fields.quantity.max = balance;
  $("#available").textContent = t(linkedOrderId ? "محجوز لهذا الطلب {count} قطعة" : "متاح {count} قطعة", { count: number.format(balance) });
  form.querySelector("[type=submit]").disabled = balance === 0;
}

function updatePayment() {
  const check = fields.payment.value === "check";
  const paid = fields.payment.value !== "unpaid";
  $("#received-field").hidden = !paid;
  fields.received.disabled = !paid;
  fields.received.max = fields.total.value;
  const checkFields = $("#check-fields");
  checkFields.hidden = !check;
  checkFields.disabled = !check;
  for (const input of checkFields.querySelectorAll("input")) input.required = check;
}

function updateSaleCurrency() {
  const currency = fields.currency.value;
  setMoneyPrecision(currency, fields.total, fields.received);
  $("#sale-payment-currency").textContent = t("الدفعة بعملة البيع: {currency}", { currency: t(currencies[currency].label) });
}

function openSale(orderId = null) {
  if (!canPerform("sale-record")) return;
  reloadOperations();
  const order = orders.find((entry) => entry.id === orderId);
  if (orderId && (!order || !isReadyOrder(order))) {
    render();
    announce("الطلب لم يعد جاهزًا للتسليم.");
    return;
  }
  linkedOrderId = orderId;
  form.reset();
  fields.product.innerHTML = finishedProducts().map((product) => `<option value="${product.id}">${t(product.name)}</option>`).join("");
  fields.product.disabled = Boolean(order);
  fields.currency.disabled = Boolean(order);
  for (const field of [fields.customer, fields.quantity, fields.total]) field.readOnly = Boolean(order);
  const filteredShift = currentView === "overview" ? $("#overview-shift").value : currentView === "sales" ? $("#sales-shift").value : "";
  fields.shift.value = Object.hasOwn(saleShifts, filteredShift) ? filteredShift : "";
  const orderNote = $("#sale-linked-order");
  orderNote.hidden = !order;
  if (order) {
    fields.customer.value = order.customer;
    fields.product.value = order.product;
    fields.currency.value = recordCurrency(order);
    fields.quantity.value = order.quantity;
    fields.total.value = order.total / 1000;
    orderNote.textContent = t("تسليم الطلب {id}", { id: orderNumber(order.id) });
  }
  $("#sale-error").hidden = true;
  updateQuantity();
  updateSaleCurrency();
  updatePayment();
  saleDialog.showModal();
  (order ? fields.shift : fields.customer).focus();
}

function announce(message, values) {
  const feedback = $("#feedback");
  feedback.textContent = t(message, values);
  feedback.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { feedback.hidden = true; }, 5000);
}

function showError(message) {
  const error = $("#sale-error");
  error.textContent = t(message);
  error.hidden = false;
}

async function saveSale() {
  if (!canPerform("sale-record")) return;
  reloadOperations();
  updateQuantity();
  const order = orders.find((entry) => entry.id === linkedOrderId);
  if (linkedOrderId && (!order || !isReadyOrder(order))) return showError("الطلب لم يعد جاهزًا للتسليم.");
  const customer = order?.customer ?? fields.customer.value.trim();
  const product = productFor(order?.product ?? fields.product.value);
  const quantity = order?.quantity ?? fields.quantity.valueAsNumber;
  const payment = fields.payment.value;
  const shift = fields.shift.value;
  const currency = order ? recordCurrency(order) : fields.currency.value;
  if (!customer) return showError("أدخل اسم العميل.");
  if (!Object.hasOwn(currencies, currency)) return showError("اختر عملة البيع.");
  const total = order?.total ?? readMoney(fields.total, currency);
  const received = payment === "unpaid" ? 0 : readMoney(fields.received, currency);
  const limit = order ? stockBalance(product).onHand : available(product);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > limit) return showError("أدخل كمية ضمن الرصيد المتاح.");
  if (!Object.hasOwn(saleShifts, shift)) return showError("اختر الشفت.");
  if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(received) || received > total || (payment !== "unpaid" && received <= 0)) return showError("تحقق من قيمة البيع والدفعة المستلمة.");
  let id = Math.max(1040, ...sales.map((sale) => sale.id)) + 1;
  const record = { id, customer, product: product.id, quantity, total, received, currency, payment, shift, status: "supervisor", recordedAt: new Date().toISOString() };
  if (payment === "check") {
    const checkNumber = fields.checkNumber.value.trim();
    const bank = fields.bank.value.trim();
    if (!checkNumber || !bank) return showError("أدخل رقم الشيك واسم البنك.");
    if (sales.some((sale) => sale.payment === "check" && sale.checkNumber === checkNumber && sale.bank === bank)) return showError("رقم الشيك مسجّل لهذا البنك.");
    Object.assign(record, { checkNumber, bank, dueDate: fields.dueDate.value, checkStatus: "received" });
  }
  if (order) record.orderId = order.id;
  if (sharedOperations) {
    id = await sendSharedCommand("sale-record", record);
  } else {
    const nextOrders = order ? orders.map((entry) => entry.id === order.id ? { ...entry, saleId: record.id } : entry) : orders;
    if (!persist([record, ...sales], nextOrders)) return showError("تعذّر حفظ العملية في هذا المتصفح.");
  }
  saleDialog.close();
  announce("تم تسجيل سند {id} وتحديث رصيد المخزون.", { id: saleNumber(id) });
}

function showDetail(id) {
  const sale = sales.find((record) => record.id === id);
  if (!sale) return;
  activeSale = id;
  const currency = recordCurrency(sale);
  const details = [
    ["سند التسليم", `<bdi>${saleNumber(id)}</bdi>`],
    ["وقت التسجيل", dateFormat.format(new Date(sale.recordedAt))],
    ["الشفت", t(saleShifts[saleShift(sale)])],
    ["العميل", `<bdi>${escapeText(customerName(sale))}</bdi>`],
    ["الصنف والكمية", t("{name}، {count} قطعة", { name: t(productFor(sale.product).name), count: number.format(sale.quantity) })],
    ["قيمة البيع", money(sale.total, currency)],
    ["حالة المراجعة", status(sale)],
    ["الدفعة المسجّلة", sale.payment === "unpaid" ? t(payments.unpaid) : `${money(sale.received, currency)} (${t(payments[sale.payment])})`],
    ["المتبقي للتحصيل", money(sale.total - saleCollected(sale), currency)]
  ];
  if (sale.customerPaid > 0) details.push(["الدفعات اللاحقة", money(sale.customerPaid, currency)]);
  const invoice = canView("receivables") ? customerInvoiceForSale(id) : null;
  if (invoice) details.splice(1, 0, ["رقم فاتورة البيع", customerInvoiceLink(invoice)]);
  if (sale.orderId) details.splice(1, 0, ["طلب العميل", `<bdi>${orderNumber(sale.orderId)}</bdi>`]);
  if (sale.payment === "check") details.push(
    ["الشيك", `<bdi>${escapeText(sale.checkNumber)}</bdi> / ${escapeText(sale.id <= 1043 ? t(sale.bank) : sale.bank)}`],
    ["تاريخ الاستحقاق", calendarFormat.format(new Date(sale.dueDate + "T12:00:00"))],
    ["حالة الشيك", t(sale.checkStatus === "cleared" ? "تم تأكيد التحصيل" : "مستلم بانتظار التحصيل")]
  );
  if (sale.supervisorAt) details.push(["مطابقة المشرف", dateFormat.format(new Date(sale.supervisorAt))]);
  if (sale.accountingAt) details.push(["مراجعة المحاسبة", dateFormat.format(new Date(sale.accountingAt))]);
  if (sale.clearedAt) details.push(["وقت تحصيل الشيك", dateFormat.format(new Date(sale.clearedAt))]);
  $("#detail-content").innerHTML = `<dl class="details">${details.map(([label, value]) => `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`).join("")}</dl><p id="detail-feedback" class="form-error" role="alert" hidden></p>`;
  const actions = {
    supervisor: ["match", "تسجيل مطابقة المشرف"],
    accounting: ["review", "تسجيل مراجعة المحاسبة"],
    reviewed: sale.payment === "check" && sale.checkStatus === "received" ? ["clear", "تأكيد تحصيل الشيك"] : null
  };
  const action = actions[sale.status];
  const buttons = [];
  if (action && canPerform(`sale-${action[0]}`)) buttons.push(`<button class="button primary" data-advance="${action[0]}">${t(action[1])}</button>`);
  if (canView("receivables") && canPerform("customer-invoice-create") && !invoice) {
    buttons.push(`<button class="button outline" data-invoice-sale="${id}">${t("إصدار فاتورة بيع")}</button>`);
  }
  buttons.push(`<button class="button outline" data-close>${t("إغلاق")}</button>`);
  $("#detail-actions").innerHTML = buttons.join("");
  if (!detailDialog.open) detailDialog.showModal();
  else $("#detail-actions button").focus();
}

async function advanceSale(action) {
  if (!canPerform(`sale-${action}`)) return;
  reloadOperations();
  const sale = sales.find((record) => record.id === activeSale);
  const time = new Date().toISOString();
  const changes = {
    match: { require: "supervisor", update: { status: "accounting", supervisorAt: time } },
    review: { require: "accounting", update: { status: "reviewed", accountingAt: time } },
    clear: { require: "reviewed", update: { checkStatus: "cleared", clearedAt: time } }
  };
  const change = changes[action];
  if (!sale || sale.status !== change.require || (action === "clear" && sale.checkStatus !== "received")) {
    render();
    if (sale) showDetail(sale.id);
    return;
  }
  if (sharedOperations) {
    await sendSharedCommand("sale-advance", { saleId: sale.id, action });
  } else if (!persist(sales.map((record) => record.id === sale.id ? { ...record, ...change.update } : record))) {
    const feedback = $("#detail-feedback");
    feedback.textContent = t("تعذّر حفظ التحديث في هذا المتصفح.");
    feedback.hidden = false;
    return;
  }
  if (detailDialog.open && activeSale === sale.id) showDetail(sale.id);
}

function withOperationLock(update, reportError) {
  async function run() {
    if (operationPending) return;
    operationPending = true;
    try {
      await update();
    } finally {
      operationPending = false;
    }
  }
  const work = navigator.locks ? navigator.locks.request(storageKey, run) : run();
  work.catch(reportError);
}

document.querySelectorAll("[data-icon]").forEach((element) => { element.innerHTML = icon(element.dataset.icon); });
document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.view) showView(button.dataset.view, true);
  if (button.hasAttribute("data-new")) openSale();
  if (button.hasAttribute("data-close")) button.closest("dialog").close();
  if (button.dataset.sale) showDetail(Number(button.dataset.sale));
  if (button.dataset.advance) {
    const id = activeSale;
    const action = button.dataset.advance;
    withOperationLock(() => {
      if (detailDialog.open && activeSale === id) return advanceSale(action);
    }, (error) => {
      if (!detailDialog.open || activeSale !== id) return;
      const feedback = $("#detail-feedback");
      feedback.textContent = t(operationError(error, "تعذّر حفظ تحديث العملية."));
      feedback.hidden = false;
    });
  }
});
$("#search").addEventListener("input", renderSales);
$("#review-filter").addEventListener("change", renderSales);
$("#sales-shift").addEventListener("change", renderSales);
$("#sales-chart-currency").addEventListener("change", renderSales);
$("#overview-shift").addEventListener("change", renderOverview);
$("#overview-open-sales").addEventListener("click", () => {
  $("#sales-shift").value = $("#overview-shift").value;
  $("#review-filter").value = "all";
  $("#search").value = "";
  renderSales();
  showView("sales", true);
});
$("#sales-chart").addEventListener("click", (event) => {
  const button = event.target.closest("[data-chart-shift]");
  if (!button) return;
  const shift = button.dataset.chartShift;
  const select = $("#sales-shift");
  select.value = select.value === shift ? "all" : shift;
  renderSales();
  $(`#sales-chart [data-chart-shift="${shift}"]`).focus();
});
fields.product.addEventListener("change", updateQuantity);
fields.payment.addEventListener("change", updatePayment);
fields.currency.addEventListener("change", updateSaleCurrency);
fields.total.addEventListener("input", updatePayment);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => {
    if (saleDialog.open) return saveSale();
  }, (error) => showError(operationError(error, "تعذّر حفظ العملية.")));
});
window.addEventListener("storage", (event) => {
  if (sharedOperations || (event.key !== storageKey && event.key !== legacyStorageKey && event.key !== null)) return;
  reloadOperations();
  render();
  refreshOrderDialogs();
  if (saleDialog.open) updateQuantity();
  if (detailDialog.open) {
    if (sales.some((sale) => sale.id === activeSale)) showDetail(activeSale);
    else detailDialog.close();
  }
});
detailDialog.addEventListener("close", () => {
  if (customerInvoiceDialog.open || customerInvoiceDetail.open) return;
  const selector = `.view:not([hidden]) [data-sale="${activeSale}"]`;
  $(selector)?.focus();
});
document.addEventListener("hm:language", () => {
  formatLocale();
  showView(currentView);
  render();
  if (sharedOperations) {
    markSharedStatus(sharedConnected);
    renderViewerLabel();
  }
});
function initialView() {
  try {
    const savedView = sessionStorage.getItem(viewKey);
    if (Object.hasOwn(views, savedView) && canView(savedView)) return savedView;
  } catch {
    // Start on the overview when session storage is unavailable.
  }
  return sharedViewer?.views[0] ?? "overview";
}

function renderViewerLabel() {
  const label = $("#viewer-caption");
  label.hidden = !sharedViewer;
  label.textContent = sharedViewer ? t(sharedViewer.label) : "";
}

function configureViewer() {
  const partnerProduction = $("#partner-production");
  if (canView("production")) {
    $("#employee-production-content").append(partnerProduction);
    partnerProduction.hidden = false;
  } else {
    $("#partners").insertBefore(partnerProduction, $("#partner-administration"));
    partnerProduction.hidden = $(".partner-role[data-partner-role='administration']").getAttribute("aria-pressed") === "true";
  }
  document.querySelectorAll(".nav-link").forEach((link) => { link.hidden = !canView(link.dataset.view); });
  document.querySelectorAll(".nav-group").forEach((group) => {
    group.hidden = !group.querySelector(".nav-link:not([hidden])");
  });
  document.querySelectorAll("[data-grant]").forEach((button) => { button.hidden = !canPerform(button.dataset.grant); });
  $("#partners [data-view='purchases']").hidden = !canView("purchases");
  renderViewerLabel();
  if (sharedViewer) showView(initialView());
}

formatLocale();
if (!sharedOperations) showView(initialView());
else configureViewer();
render();
if (sharedOperations) {
  markSharedStatus(null);
  window.addEventListener("hm:viewer", () => {
    document.querySelectorAll(".platform dialog[open], body > dialog[open]").forEach((dialog) => dialog.close());
    sales = [];
    orders = [];
    purchases = [];
    suppliers = [];
    supplierInvoices = [];
    customerInvoices = [];
    machines = [];
    workOrders = [];
    configureViewer();
    render();
    if (sharedViewer) refreshSharedOperations();
  });
  window.addEventListener("hm:operations", refreshSharedOperations);
  window.addEventListener("focus", refreshSharedOperations);
  if (sharedViewer) refreshSharedOperations();
}
