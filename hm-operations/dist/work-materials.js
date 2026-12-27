"use strict";

const materialActions = {
  issue: { command: "material-issue", label: "صرف من المستودع" },
  consume: { command: "material-consume", label: "تسجيل الاستهلاك" },
  return: { command: "material-return", label: "استلام المرتجع" }
};

function materialWeight(grams) {
  return t("{quantity} كغ", { quantity: number.format(grams / 1000) });
}

function renderWorkMaterials(work) {
  if (!work.materials?.length) return "";
  return `<section class="production-step work-materials">
    <h3>${t("المواد الخام لأمر التشغيل")}</h3>
    ${work.materials.map((entry) => {
      const availableActions = Object.entries(materialActions).filter(([kind, action]) =>
        canPerform(action.command) && (kind !== "issue" || !work.closedAt));
      const totals = [["المصروف", entry.issued], ["المستهلك", entry.consumed], ["المرتجع", entry.returned], ["المتبقي على الأمر", entry.balance]];
      const form = availableActions.length ? `
        <form class="production-receipt material-movement-form" data-work-material="${entry.material}" data-balance="${entry.balance}">
          <label>${t("نوع الحركة")}<select name="kind">${availableActions.map(([kind, action]) => `<option value="${kind}">${t(action.label)}</option>`).join("")}</select></label>
          <label>${t("الكمية بالكيلوغرام")}<input name="kilograms" type="number" min="0.001" step="0.001" required><small data-material-limit></small></label>
          <button class="button primary" type="submit">${t("حفظ حركة المادة")}</button>
        </form>` : "";
      const history = entry.history.length ? `<div class="purchase-receipt-log"><h3>${t("حركات المواد الخام")}</h3><ul>
        ${entry.history.map((movement) => `<li><strong>${t(materialActions[movement.kind].label)}</strong><span>${materialWeight(movement.grams)}</span><span>${dateFormat.format(new Date(movement.recordedAt))}</span></li>`).join("")}
      </ul></div>` : "";
      return `<div class="work-material"><strong>${t(productFor(entry.material).name)}</strong>
        <dl class="material-totals">${totals.map(([label, grams]) => `<div><dt>${t(label)}</dt><dd>${materialWeight(grams)}</dd></div>`).join("")}</dl>
        ${form}${history}</div>`;
    }).join("")}
  </section>`;
}

function updateMaterialLimits() {
  for (const form of document.querySelectorAll("#work-order-detail [data-work-material]")) {
    const warehouseKilograms = sharedStock[form.dataset.workMaterial]?.available ?? 0;
    const limit = form.elements.kind.value === "issue" ? warehouseKilograms : Number(form.dataset.balance) / 1000;
    form.elements.kilograms.max = limit;
    form.querySelector("[data-material-limit]").textContent = t("المتاح لهذه الحركة: {quantity}", {
      quantity: materialWeight(Math.round(limit * 1000))
    });
    form.querySelector('[type="submit"]').disabled = limit <= 0;
  }
}

function saveMaterialMovement(id, form) {
  const kilograms = form.elements.kilograms.valueAsNumber;
  const grams = Math.round(kilograms * 1000);
  if (!Number.isSafeInteger(grams) || grams < 1 || grams / 1000 !== kilograms) {
    return orderError("#work-order-detail-error", "أدخل وزنًا صالحًا بالكيلوغرام.");
  }
  return updateWorkOrder(id, materialActions[form.elements.kind.value].command, {
    material: form.dataset.workMaterial, grams, expectedBalance: Number(form.dataset.balance)
  });
}
