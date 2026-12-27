"use strict";

const orderForm = document.querySelector("#order-form");
const orderDialog = document.querySelector("#order-dialog");
const orderDetailDialog = document.querySelector("#order-detail-dialog");
let activeOrderId = null;

function orderNumber(id) {
  return `SO-${id}`;
}

function isOpenOrder(order) {
  return !order.saleId && !order.cancelledAt;
}

function orderShortage(order) {
  return order.quantity - order.reserved - order.produced;
}

function isReadyOrder(order) {
  return isOpenOrder(order) && orderShortage(order) === 0;
}

function orderStatus(order) {
  if (order.cancelledAt) return '<span class="badge neutral">' + t("ملغى") + "</span>";
  if (order.saleId) return '<span class="badge reviewed">' + t("تم التسليم") + "</span>";
  return isReadyOrder(order)
    ? '<span class="badge accounting">' + t("جاهز للتسليم") + "</span>"
    : '<span class="badge supervisor">' + t("بانتظار الإنتاج") + "</span>";
}

function orderLink(order) {
  const reference = orderNumber(order.id);
  return `<button type="button" class="text-button" data-order="${order.id}" dir="ltr" aria-label="${t("تفاصيل الطلب {id}", { id: reference })}">${reference}</button>`;
}

function renderOrders() {
  const rows = orders.map((order) => [
    orderLink(order),
    `<bdi>${escapeText(order.customer ?? "")}</bdi>`,
    t(productFor(order.product).name),
    number.format(order.quantity),
    number.format(isOpenOrder(order) ? order.reserved + order.produced : 0),
    orderStatus(order)
  ]);
  $("#orders-table").innerHTML = table(["رقم الطلب", "العميل", "الصنف", "الكمية المطلوبة", "الكمية المحجوزة", "الحالة"], rows, "لا توجد طلبات عملاء بعد.");
  if (sharedOperations) return;
  const demand = orders.filter((order) => isOpenOrder(order) && orderShortage(order) > 0).map((order) => [
    orderLink(order),
    t(productFor(order.product).name),
    number.format(orderShortage(order))
  ]);
  $("#production-demand").innerHTML = table(["رقم الطلب", "الصنف", "المتبقي للإنتاج"], demand, "لا توجد طلبات تنتظر إنتاجًا.");
}

function updateOrderAvailability() {
  const product = productFor(orderForm.elements.product.value);
  const quantity = orderForm.elements.quantity.valueAsNumber;
  const balance = Math.max(0, available(product));
  const hint = $("#order-availability");
  if (!Number.isInteger(quantity) || quantity < 1) {
    hint.textContent = t("متاح {count} قطعة", { count: number.format(balance) });
    return;
  }
  const reserved = Math.min(quantity, balance);
  hint.textContent = t("سيُحجز {reserved} قطعة ويُحال {shortage} قطعة إلى الإنتاج.", {
    reserved: number.format(reserved),
    shortage: number.format(quantity - reserved)
  });
}

function openOrderForm() {
  if (!canPerform("order-create")) return;
  reloadOperations();
  orderForm.reset();
  orderForm.elements.product.innerHTML = finishedProducts().map((product) =>
    `<option value="${product.id}">${t(product.name)}</option>`
  ).join("");
  setMoneyPrecision(orderForm.elements.currency.value, orderForm.elements.total);
  $("#order-error").hidden = true;
  updateOrderAvailability();
  orderDialog.showModal();
  orderForm.elements.customer.focus();
}

function orderError(selector, message) {
  const error = $(selector);
  error.textContent = t(message);
  error.hidden = false;
}

async function saveOrder() {
  if (!canPerform("order-create")) return;
  reloadOperations();
  const { customer, product, quantity, total, currency } = orderForm.elements;
  if (!customer.value.trim()) return orderError("#order-error", "أدخل اسم العميل.");
  if (!Object.hasOwn(currencies, currency.value)) return orderError("#order-error", "اختر عملة الطلب.");
  const productRecord = productFor(product.value);
  const requested = quantity.valueAsNumber;
  const value = readMoney(total, currency.value);
  if (!productRecord || !Number.isSafeInteger(requested) || requested < 1 || requested > 1000000 ||
      !Number.isSafeInteger(value) || value < 1 || value > 1000000000) {
    return orderError("#order-error", "تحقق من الصنف والكمية وقيمة الطلب.");
  }
  let id = orders.reduce((latest, order) => Math.max(latest, order.id), 1000) + 1;
  const reserved = Math.min(requested, Math.max(0, available(productRecord)));
  const order = {
    id, customer: customer.value.trim(), product: productRecord.id, quantity: requested,
    total: value, currency: currency.value, reserved, produced: 0, createdAt: new Date().toISOString()
  };
  if (sharedOperations) {
    id = await sendSharedCommand("order-create", order);
  } else if (!persist(sales, [order, ...orders])) {
    return orderError("#order-error", "تعذّر حفظ الطلب في هذا المتصفح.");
  }
  orderDialog.close();
  showOrderDetail(id);
}

function showOrderDetail(id) {
  const order = orders.find((entry) => entry.id === id);
  if (!order) return;
  activeOrderId = id;
  const shortage = orderShortage(order);
  const details = [
    ["رقم الطلب", `<bdi>${orderNumber(id)}</bdi>`],
    ["الحالة", orderStatus(order)],
    ...(typeof order.customer === "string" ? [["العميل", `<bdi>${escapeText(order.customer)}</bdi>`]] : []),
    ["الصنف", t(productFor(order.product).name)],
    ["الكمية المطلوبة", number.format(order.quantity)],
    ...(Number.isSafeInteger(order.total) ? [["قيمة الطلب", money(order.total, recordCurrency(order))]] : []),
    ["الكمية المحجوزة", number.format(isOpenOrder(order) ? order.reserved + order.produced : 0)],
    ["تم استلامه من الإنتاج", number.format(order.produced)]
  ];
  if (isOpenOrder(order)) details.push(["المتبقي للإنتاج", number.format(shortage)]);
  const work = linkedWorkOrders(order);
  if (work.length && (canView("production") || canView("partners"))) {
    details.push(["أوامر التشغيل", work.map(workOrderLink).join("، ")]);
  }
  if (order.saleId && canView("sales")) details.push(["سند التسليم", `<button type="button" class="text-button" data-order-sale="${order.saleId}" dir="ltr">${saleNumber(order.saleId)}</button>`]);
  const receipt = !sharedOperations && isOpenOrder(order) && shortage > 0 && canPerform("order-receive") ? `
    <form class="production-receipt" id="production-receipt" data-produced="${order.produced}">
      <label>${t("الكمية المستلمة من الإنتاج")}<input name="quantity" type="number" min="1" max="${shortage}" step="1" required></label>
      <button class="button primary" type="submit">${t("تسجيل استلام إنتاج")}</button>
    </form>` : "";
  $("#order-detail-content").innerHTML = `<dl class="details">${details.map(([label, value]) =>
    `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`
  ).join("")}</dl>${receipt}`;
  const actions = [];
  if (sharedOperations && canPerform("production-plan") && unplannedNeed(order) > 0) {
    actions.push(`<button type="button" class="button primary" data-plan-sale-order="${id}">${t("تخطيط أمر تشغيل")}</button>`);
  }
  if (isReadyOrder(order) && canPerform("sale-record")) actions.push(`<button type="button" class="button primary" data-deliver-order="${id}">${t("تسليم وتسجيل دفعة")}</button>`);
  if (isOpenOrder(order) && canPerform("order-cancel")) actions.push(`<button type="button" class="button outline" data-cancel-order="${id}">${t("إلغاء الطلب")}</button>`);
  actions.push(`<button type="button" class="button outline" data-close>${t("إغلاق")}</button>`);
  $("#order-detail-actions").innerHTML = actions.join("");
  $("#order-detail-error").hidden = true;
  if (!orderDetailDialog.open) orderDetailDialog.showModal();
}

async function amendOrder(id, action, fields = {}) {
  if (!canPerform(action)) return;
  reloadOperations();
  const order = orders.find((entry) => entry.id === id);
  if (!order || !isOpenOrder(order)) {
    render();
    if (order) showOrderDetail(id);
    return;
  }
  if (action === "order-receive" && (!Number.isSafeInteger(fields.quantity) ||
      fields.quantity < 1 || fields.quantity > orderShortage(order))) {
    return orderError("#order-detail-error", "أدخل كمية لا تتجاوز المتبقي للإنتاج.");
  }
  if (sharedOperations) {
    await sendSharedCommand(action, { orderId: id, ...fields });
  } else {
    const change = action === "order-receive"
      ? { produced: order.produced + fields.quantity }
      : { cancelledAt: new Date().toISOString() };
    const nextOrders = orders.map((entry) => entry.id === id ? { ...entry, ...change } : entry);
    if (!persist(sales, nextOrders)) return orderError("#order-detail-error", "تعذّر حفظ الطلب في هذا المتصفح.");
  }
  if (!orderDetailDialog.open || activeOrderId !== id) return;
  showOrderDetail(id);
  const focus = $("#production-receipt input") || $("#order-detail-actions button");
  focus?.focus();
}

function refreshOrderDialogs() {
  if (orderDialog.open) updateOrderAvailability();
  if (!orderDetailDialog.open) return;
  if (orders.some((order) => order.id === activeOrderId)) showOrderDetail(activeOrderId);
  else orderDetailDialog.close();
}

orderForm.addEventListener("input", updateOrderAvailability);
orderForm.elements.currency.addEventListener("change", () => {
  setMoneyPrecision(orderForm.elements.currency.value, orderForm.elements.total);
});
orderForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => {
    if (orderDialog.open) return saveOrder();
  }, (error) => orderError("#order-error", operationError(error, "تعذّر حفظ الطلب في هذا المتصفح.")));
});

orderDetailDialog.addEventListener("submit", (event) => {
  event.preventDefault();
  const receipt = event.target;
  if (receipt.id !== "production-receipt") return;
  const id = activeOrderId;
  withOperationLock(() => {
    if (!orderDetailDialog.open || !receipt.isConnected || activeOrderId !== id) return;
    return amendOrder(id, "order-receive", {
      quantity: receipt.elements.quantity.valueAsNumber,
      expectedProduced: Number(receipt.dataset.produced)
    });
  }, (error) => orderError("#order-detail-error", operationError(error, "تعذّر حفظ الطلب في هذا المتصفح.")));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "new-order") openOrderForm();
  if (button.dataset.order) {
    reloadOperations();
    showOrderDetail(Number(button.dataset.order));
  }
  if (button.dataset.deliverOrder) {
    orderDetailDialog.close();
    openSale(Number(button.dataset.deliverOrder));
  }
  if (button.dataset.orderSale) {
    orderDetailDialog.close();
    showDetail(Number(button.dataset.orderSale));
  }
  if (button.dataset.cancelOrder && window.confirm(t("إلغاء الطلب يحرّر الكمية المحجوزة. هل تريد المتابعة؟"))) {
    const id = Number(button.dataset.cancelOrder);
    withOperationLock(() => {
      if (orderDetailDialog.open && activeOrderId === id) return amendOrder(id, "order-cancel");
    }, (error) => orderError("#order-detail-error", operationError(error, "تعذّر حفظ الطلب في هذا المتصفح.")));
  }
});

orderDetailDialog.addEventListener("close", () => {
  if (orderDetailDialog.open || saleDialog.open || detailDialog.open || workOrderDialog.open || workOrderDetail.open) return;
  $(`.view:not([hidden]) [data-order="${activeOrderId}"]`)?.focus();
});
