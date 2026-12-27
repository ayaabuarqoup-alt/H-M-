"use strict";

let machines = [];
let workOrders = [];
let activeWorkOrderId = null;
let selectedProductionMachine = null;
const workOrderDialog = document.querySelector("#work-order-dialog");
const workOrderDetail = document.querySelector("#work-order-detail");
const workOrderForm = document.querySelector("#work-order-form");

function workOrderNumber(id) {
  return `MO-${id}`;
}

function linkedWorkOrders(order) {
  return workOrders.filter((work) => work.orderId === order.id);
}

function unplannedNeed(order) {
  if (!isOpenOrder(order)) return 0;
  const committed = linkedWorkOrders(order).reduce((sum, work) =>
    sum + (work.closedAt ? work.good : work.target) - work.received, 0);
  return Math.max(0, orderShortage(order) - committed);
}

function workOrderLink(work) {
  return `<button type="button" class="text-button" data-work-order="${work.id}" dir="ltr">${workOrderNumber(work.id)}</button>`;
}

function workStatus(work) {
  if (work.good > work.received) return '<span class="badge accounting">' + t("جاهز للاستلام") + "</span>";
  if (work.closedAt) return `<span class="badge ${work.good === work.target ? "reviewed" : "neutral"}">${t(work.good === work.target ? "مكتمل" : "مغلق")}</span>`;
  return `<span class="badge accounting">${t(work.logs.length ? "قيد التشغيل" : "مجدول")}</span>`;
}

function renderProductionDemand() {
  const demand = orders.filter((order) => unplannedNeed(order) > 0);
  const plan = canPerform("production-plan");
  const rows = demand.map((order) => [
    orderLink(order),
    t(productFor(order.product).name),
    number.format(unplannedNeed(order)),
    ...(plan ? [`<button type="button" class="button outline" data-plan-sale-order="${order.id}">${t("تخطيط أمر تشغيل")}</button>`] : [])
  ]);
  $("#production-demand").innerHTML = table(["رقم الطلب", "الصنف", "النقص غير المخطّط", ...(plan ? ["الإجراء"] : [])],
    rows, "لا توجد كميات تنتظر التخطيط.");
}

function renderWorkOrders() {
  if (!canView("production") && !canView("partners")) return;
  $("#production-date-field").hidden = false;
  $("#production-status-field").hidden = false;
  $("#production-maintenance-panel").hidden = true;
  $("#production-machines-panel").hidden = false;
  $("#production-order-layout").classList.add("production-live-layout");
  $("#partner-production-metrics").classList.add("production-live-metrics");
  $("#production-title").textContent = t(canView("partners") ? "لوحة مدير الإنتاج" : "متابعة التشغيل");
  const shift = $("#partner-shift").value;
  const workDate = $("#production-date").value;
  const status = $("#production-status").value;
  const scheduled = workOrders.filter((work) => (shift === "all" || work.shift === shift) && (!workDate || work.workDate === workDate));
  let visible = scheduled;
  if (status === "open") visible = scheduled.filter((work) => !work.closedAt);
  if (status === "receipt") visible = scheduled.filter((work) => work.good > work.received);
  const sum = (value) => visible.reduce((total, work) => total + value(work), 0);
  $("#partner-production-metrics").innerHTML = [
    ["المستهدف", sum((work) => work.target)],
    ["الإنتاج السليم", sum((work) => work.good)],
    ["التالف", sum((work) => work.scrap)],
    ["جاهز للاستلام", sum((work) => work.good - work.received)]
  ].map(([label, value]) => `<article class="partner-metric"><span>${t(label)}</span><strong>${number.format(value)}</strong><small>${t("قطعة")}</small></article>`).join("");
  let empty = "ستظهر أوامر التشغيل هنا بعد أن يخطّطها أحد الشريكين.";
  if (workOrders.length) empty = "لا توجد أوامر تشغيل لهذا الاختيار.";
  if (status === "open" && workOrders.length && workOrders.every((work) => work.closedAt)) {
    empty = "كل أوامر التشغيل الحالية مغلقة. يظهر التسجيل عندما يخطّط أحد الشريكين أمر تشغيل جديد.";
  }
  const heading = $("#partner-orders-title");
  $("#clear-production-machine").hidden = !selectedProductionMachine;
  heading.innerHTML = selectedProductionMachine
    ? t("أوامر تشغيل الآلة {machine}", { machine: `<bdi>${escapeText(selectedProductionMachine)}</bdi>` })
    : t("أوامر التشغيل");
  if (selectedProductionMachine) {
    visible = visible.filter((work) => work.machine === selectedProductionMachine);
    empty = "لا توجد أوامر تشغيل لهذه الآلة حسب الفلاتر الحالية.";
  }
  $("#partner-production-orders").innerHTML = table(["أمر التشغيل", "طلب العميل", "الآلة", "الشفت والتاريخ", "الإنتاج السليم / المستهدف", "التالف", "الحالة"],
    visible.map((work) => [
      `${workOrderLink(work)}<small class="partner-table-note">${t(productFor(work.product).name)}</small>`,
      `<bdi>${orderNumber(work.orderId)}</bdi>`,
      `<bdi>${work.machine}</bdi>`,
      `${t(saleShifts[work.shift])}<small class="partner-table-note">${invoiceDateLabel(work.workDate)}</small>`,
      t("{actual} من {target}", { actual: number.format(work.good), target: number.format(work.target) }),
      number.format(work.scrap),
      workStatus(work)
    ]), empty);
  const focusedMachine = document.activeElement.dataset.productionMachine;
  const machineList = $("#production-machines");
  machineList.innerHTML = machines.map(({ id }) => {
    const count = scheduled.filter((work) => work.machine === id && !work.closedAt).length;
    return `<button type="button" class="production-machine" data-production-machine="${id}" aria-pressed="${id === selectedProductionMachine}" aria-controls="partner-production-orders"><bdi class="production-machine-code">${id}</bdi><small>${t("أوامر مفتوحة: {count}", { count: number.format(count) })}</small></button>`;
  }).join("");
  if (focusedMachine) {
    machineList.querySelector(`[data-production-machine="${CSS.escape(focusedMachine)}"]`)?.focus({ preventScroll: true });
  }
  renderProductionDemand();
}

function updateWorkLimit() {
  const order = orders.find((entry) => entry.id === Number(workOrderForm.elements.order.value));
  const limit = order ? unplannedNeed(order) : 0;
  workOrderForm.elements.target.max = limit;
  $("#work-order-limit").textContent = t("المتاح للتخطيط: {count} قطعة", { count: number.format(limit) });
  workOrderForm.querySelector('[type="submit"]').disabled = limit === 0;
}

function openWorkOrderForm(orderId) {
  if (!canPerform("production-plan") || !sharedOperations) return;
  const planned = orders.filter((order) => unplannedNeed(order) > 0);
  if (!planned.length || (orderId && !planned.some((order) => order.id === orderId))) {
    return announce("لا توجد كميات تنتظر التخطيط.");
  }
  workOrderForm.reset();
  const fields = workOrderForm.elements;
  fields.order.innerHTML = planned.map((order) =>
    `<option value="${order.id}">${orderNumber(order.id)} / ${t(productFor(order.product).name)}</option>`).join("");
  fields.machine.innerHTML = machines.map(({ id }) => `<option value="${id}">${id}</option>`).join("");
  if (orderId) fields.order.value = String(orderId);
  fields.workDate.value = $("#production-date").value || localCalendarDate();
  const shift = $("#partner-shift").value;
  fields.shift.value = Object.hasOwn(saleShifts, shift) ? shift : "";
  $("#work-order-error").hidden = true;
  updateWorkLimit();
  if (orderDetailDialog.open) orderDetailDialog.close();
  workOrderDialog.showModal();
}

async function saveWorkOrder() {
  const fields = workOrderForm.elements;
  const id = await sendSharedCommand("production-plan", {
    orderId: Number(fields.order.value), machine: fields.machine.value, shift: fields.shift.value,
    workDate: fields.workDate.value, target: fields.target.valueAsNumber
  });
  workOrderDialog.close();
  showWorkOrder(id);
}

function showWorkOrder(id, preserveOutput = false) {
  if (!canView("production") && !canView("partners")) return;
  const work = workOrders.find((entry) => entry.id === id);
  if (!work) return;
  const previousForm = preserveOutput && activeWorkOrderId === id ? $("#work-output-form") : null;
  const outputDraft = previousForm ? Object.fromEntries([...previousForm.querySelectorAll("input[name]")].map((input) => [input.name, input.value])) : null;
  const focusedField = previousForm?.contains(document.activeElement) ? document.activeElement.name : null;
  activeWorkOrderId = id;
  const ready = work.good - work.received;
  const details = [
    ["أمر التشغيل", `<bdi>${workOrderNumber(id)}</bdi>`],
    ["الحالة", workStatus(work)],
    ["طلب العميل", `<button type="button" class="text-button" data-work-customer-order="${work.orderId}" dir="ltr">${orderNumber(work.orderId)}</button>`],
    ["الصنف", t(productFor(work.product).name)],
    ["الآلة", `<bdi>${work.machine}</bdi>`],
    ["الشفت والتاريخ", `${t(saleShifts[work.shift])}، ${invoiceDateLabel(work.workDate)}`],
    ["الكمية المستهدفة", number.format(work.target)],
    ["الإنتاج السليم", number.format(work.good)],
    ["التالف", number.format(work.scrap)],
    ["تم استلامه في المخزون", number.format(work.received)],
    ["جاهز للاستلام", number.format(ready)]
  ];
  const outputAccess = work.closedAt
    ? `<p class="order-availability">${t("أمر التشغيل مغلق. لإضافة سجل إنتاج وتالف، اختاري أمر تشغيل مفتوح.")}</p>`
    : canPerform("production-log")
      ? `<div class="dialog-actions"><button type="button" class="button outline" data-go-to-output>${t("تسجيل الإنتاج والتالف")}</button></div>`
      : `<p class="order-availability">${t("تسجيل الإنتاج والتالف متاح لموظف الإنتاج والشريكين.")}</p>`;
  const outputForm = !work.closedAt && canPerform("production-log") ? `
    <form class="production-step" id="work-output-form" data-good="${work.good}" data-scrap="${work.scrap}">
      <h3>${t("تسجيل الإنتاج والتالف")}</h3>
      <div class="fields">
        <label>${t("الكمية السليمة الآن")}<input name="good" type="number" min="0" max="${work.target - work.good}" step="1" value="0" required></label>
        <label>${t("الكمية التالفة الآن")}<input name="scrap" type="number" min="0" max="1000000" step="1" value="0" required></label>
        <label>${t("سبب التالف")}<input name="scrapReason" maxlength="160"></label>
      </div>
      ${massFields(work)}
      <div class="dialog-actions"><button type="submit" class="button primary">${t("حفظ سجل الإنتاج")}</button></div>
    </form>` : "";
  const receiptForm = ready > 0 && canPerform("production-receive") ? `
    <section class="production-step"><h3>${t("استلام المنتج الجاهز")}</h3>
      <form class="production-receipt" id="work-stock-receipt" data-received="${work.received}">
        <label>${t("الكمية المستلمة الآن")}<input name="quantity" type="number" min="1" max="${ready}" step="1" required></label>
        <button type="submit" class="button primary">${t("استلام إلى المخزون")}</button>
      </form>
    </section>` : "";
  const logs = work.logs.length ? `<section class="purchase-receipt-log"><h3>${t("سجل الإنتاج والتالف")}</h3><ul>${work.logs.map((entry) =>
    `<li><span>${dateFormat.format(new Date(entry.recordedAt))}</span><strong>
      ${t("{good} سليمة، {scrap} تالفة", { good: number.format(entry.good), scrap: number.format(entry.scrap) })}
    </strong>${entry.scrapReason ? `<span>${escapeText(entry.scrapReason)}</span>` : ""}${storedMassDetails(entry)}</li>`).join("")}</ul></section>` : "";
  const receipts = work.receipts.length ? `<section class="purchase-receipt-log"><h3>${t("سجل استلام المنتج الجاهز")}</h3><ul>${work.receipts.map((entry) =>
    `<li><bdi>PR-${entry.id}</bdi><strong>${t("{count} قطعة", { count: number.format(entry.quantity) })}</strong><span>${dateFormat.format(new Date(entry.receivedAt))}</span></li>`).join("")}</ul></section>` : "";
  $("#work-order-detail-content").innerHTML = `<dl class="details">${details.map(([label, value]) =>
    `<div><dt>${t(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>${outputAccess}${renderWorkMaterials(work)}${outputForm}${receiptForm}${logs}${receipts}`;
  updateMaterialLimits();
  const output = $("#work-output-form");
  if (outputDraft && output) {
    for (const [name, value] of Object.entries(outputDraft)) {
      if (output.elements[name]) output.elements[name].value = value;
    }
  }
  if (output) output.elements.scrapReason.required = output.elements.scrap.valueAsNumber > 0;
  updateOutputMassPreview(work, output);
  if (output && focusedField && !output.elements[focusedField]?.disabled) output.elements[focusedField]?.focus({ preventScroll: true });
  const closeWork = !work.closedAt && canPerform("production-close")
    ? `<button type="button" class="button outline" data-close-work="${id}">${t("إغلاق أمر التشغيل")}</button>` : "";
  $("#work-order-detail-actions").innerHTML = `${closeWork}<button type="button" class="button outline" data-close>${t("إغلاق")}</button>`;
  $("#work-order-detail-error").hidden = true;
  if (!workOrderDetail.open) workOrderDetail.showModal();
}

async function updateWorkOrder(id, command, payload = {}) {
  if (!canPerform(command)) return;
  await sendSharedCommand(command, { workOrderId: id, ...payload });
  if (workOrderDetail.open && activeWorkOrderId === id) showWorkOrder(id);
}

workOrderForm.elements.order.addEventListener("change", updateWorkLimit);
for (const selector of ["#production-date", "#production-status"]) {
  document.querySelector(selector).addEventListener("change", renderWorkOrders);
}
workOrderForm.addEventListener("submit", (event) => {
  event.preventDefault();
  withOperationLock(() => workOrderDialog.open && canPerform("production-plan") && saveWorkOrder(),
    (error) => orderError("#work-order-error", operationError(error, "تعذّر حفظ أمر التشغيل.")));
});

workOrderDetail.addEventListener("input", (event) => {
  const form = event.target.form;
  if (form?.id !== "work-output-form") return;
  if (event.target.name === "scrap") form.elements.scrapReason.required = event.target.valueAsNumber > 0;
  const work = workOrders.find((entry) => entry.id === activeWorkOrderId);
  if (work) updateOutputMassPreview(work, form);
});

workOrderDetail.addEventListener("change", (event) => {
  if (event.target.name === "kind") updateMaterialLimits();
});

workOrderDetail.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id !== "work-output-form" && form.id !== "work-stock-receipt" && !form.dataset.workMaterial) return;
  event.preventDefault();
  const id = activeWorkOrderId;
  withOperationLock(() => {
    if (!workOrderDetail.open || activeWorkOrderId !== id || !form.isConnected) return;
    if (form.dataset.workMaterial) return saveMaterialMovement(id, form);
    if (form.id === "work-stock-receipt") {
      return updateWorkOrder(id, "production-receive", {
        quantity: form.elements.quantity.valueAsNumber, expectedReceived: Number(form.dataset.received)
      });
    }
    const { good, scrap, scrapReason } = form.elements;
    if (good.valueAsNumber + scrap.valueAsNumber <= 0) {
      return orderError("#work-order-detail-error", "أدخل كمية سليمة أو تالفة.");
    }
    const work = workOrders.find((entry) => entry.id === id);
    const weights = work?.massTracked ? readOutputMass(form) : null;
    if (work?.massTracked && !weights) return orderError("#work-order-detail-error", "أدخلي أوزان السليم والتالف والفاقد قبل الحفظ.");
    return updateWorkOrder(id, "production-log", {
      good: good.valueAsNumber, scrap: scrap.valueAsNumber, scrapReason: scrapReason.value.trim(),
      expectedGood: Number(form.dataset.good), expectedScrap: Number(form.dataset.scrap),
      ...(weights && {
        goodPieceGrams: weights.goodPieceGrams, scrapGrams: weights.scrapGrams, lossGrams: weights.lossGrams,
        expectedConsumed: consumedMaterialGrams(work)
      })
    });
  }, (error) => orderError("#work-order-detail-error", operationError(error, "تعذّر حفظ أمر التشغيل.")));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "new-work-order") openWorkOrderForm();
  const machine = button.dataset.productionMachine;
  if (machine || button.id === "clear-production-machine") {
    selectedProductionMachine = machine && machine !== selectedProductionMachine ? machine : null;
    renderWorkOrders();
    $("#partner-orders-title").focus();
  }
  if (button.hasAttribute("data-go-to-output")) $("#work-output-form")?.elements.good.focus();
  if (button.dataset.planSaleOrder) openWorkOrderForm(Number(button.dataset.planSaleOrder));
  if (button.dataset.workOrder) {
    if (orderDetailDialog.open) orderDetailDialog.close();
    showWorkOrder(Number(button.dataset.workOrder));
  }
  if (button.dataset.workCustomerOrder) {
    workOrderDetail.close();
    showOrderDetail(Number(button.dataset.workCustomerOrder));
  }
  if (button.dataset.closeWork && canPerform("production-close")) {
    const id = Number(button.dataset.closeWork);
    const work = workOrders.find((entry) => entry.id === id);
    if (!work || !window.confirm(t("إغلاق أمر التشغيل يعيد الكمية غير المنتجة إلى قائمة التخطيط."))) return;
    withOperationLock(() => workOrderDetail.open && activeWorkOrderId === id &&
      updateWorkOrder(id, "production-close", { expectedGood: work.good, expectedScrap: work.scrap }),
    (error) => orderError("#work-order-detail-error", operationError(error, "تعذّر حفظ أمر التشغيل.")));
  }
});

workOrderDetail.addEventListener("close", () => {
  if (!orderDetailDialog.open) $(`.view:not([hidden]) [data-work-order="${activeWorkOrderId}"]`)?.focus();
});
