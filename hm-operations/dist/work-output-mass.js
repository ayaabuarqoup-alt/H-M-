"use strict";

function consumedMaterialGrams(work) {
  return (work.materials ?? []).reduce((sum, material) => sum + material.consumed, 0);
}

function massFields(work) {
  if (!work.massTracked) return "";
  return `
    <fieldset class="output-mass-fields">
      <legend>${t("أوزان الإنتاج بالكيلوغرام")}</legend>
      <label>${t("وزن القطعة السليمة الواحدة")}<input name="goodPieceKg" type="number" min="0.001" max="1000000" step="0.001"></label>
      <label>${t("إجمالي وزن القطع التالفة")}<input name="scrapKg" type="number" min="0.001" max="1000000" step="0.001"></label>
      <label>${t("فاقد التشغيل")}<input name="lossKg" type="number" min="0" max="1000000" step="0.001" required><small>${t("أدخلي صفر إذا ما في فاقد.")}</small></label>
    </fieldset>
    <div class="output-mass-summary" aria-live="polite" aria-atomic="true" data-output-mass-preview></div>`;
}

function gramsFromInput(input) {
  const value = input.valueAsNumber;
  const grams = Math.round(value * 1000);
  return input.validity.valid && Number.isSafeInteger(grams) && grams / 1000 === value ? grams : NaN;
}

function readOutputMass(form) {
  const fields = form.elements;
  const good = fields.good.valueAsNumber;
  const scrap = fields.scrap.valueAsNumber;
  const goodPieceGrams = good > 0 ? gramsFromInput(fields.goodPieceKg) : 0;
  const scrapGrams = scrap > 0 ? gramsFromInput(fields.scrapKg) : 0;
  const lossGrams = gramsFromInput(fields.lossKg);
  const measured = good * goodPieceGrams + scrapGrams + lossGrams;
  if (!fields.good.validity.valid || !fields.scrap.validity.valid || good + scrap <= 0 ||
      !Number.isSafeInteger(measured)) return null;
  return { goodPieceGrams, scrapGrams, lossGrams, measured };
}

function massDifferenceLabel(grams) {
  if (grams === 0) return t("الفرق: صفر كغ");
  return t(grams > 0 ? "الفرق: {weight} من الاستهلاك غير موثّقة بالأوزان." : "الفرق: الوزن الموثّق أعلى من الاستهلاك بـ {weight}.",
    { weight: materialWeight(Math.abs(grams)) });
}

function updateOutputMassPreview(work, form) {
  if (!work.massTracked || !form) return;
  const fields = form.elements;
  const [goodRequired, scrapRequired] = [fields.good.valueAsNumber > 0, fields.scrap.valueAsNumber > 0];
  fields.goodPieceKg.disabled = !goodRequired;
  fields.goodPieceKg.required = goodRequired;
  fields.scrapKg.disabled = !scrapRequired;
  fields.scrapKg.required = scrapRequired;
  const consumed = consumedMaterialGrams(work);
  const previous = work.logs.reduce((sum, log) => sum +
    (log.goodPieceGrams == null ? 0 : log.good * log.goodPieceGrams + log.scrapGrams + log.lossGrams), 0);
  const draft = readOutputMass(form);
  const stats = [["المستهلك المسجّل على الأمر", consumed], ["الوزن الموثّق سابقًا على الأمر", previous]];
  if (draft) {
    stats.push(["وزن السليم في هذا التسجيل", fields.good.valueAsNumber * draft.goodPieceGrams],
      ["إجمالي الأوزان الموثّقة بعد الحفظ", previous + draft.measured]);
  }
  const summary = form.querySelector("[data-output-mass-preview]");
  const difference = draft ? consumed - previous - draft.measured : null;
  summary.innerHTML = `<dl class="material-totals">${stats.map(([label, grams]) =>
    `<div><dt>${t(label)}</dt><dd>${materialWeight(grams)}</dd></div>`).join("")}</dl>
    <p class="mass-difference" data-mass-difference data-unbalanced="${difference !== null && difference !== 0}">
      ${draft ? massDifferenceLabel(difference) : t("أكملي الكميات والأوزان ليظهر الفرق قبل الحفظ.")}
    </p>
    ${work.logs.some((log) => log.goodPieceGrams == null) ? `<small>${t("في سجلات سابقة بدون أوزان. المقارنة مبنية على الأوزان الموثّقة فقط.")}</small>` : ""}`;
}

function storedMassDetails(log) {
  if (log.goodPieceGrams == null) return "";
  const amounts = [];
  if (log.good > 0) amounts.push(`${t("وزن القطعة السليمة الواحدة")} ${materialWeight(log.goodPieceGrams)}`);
  amounts.push(
    `${t("إجمالي وزن القطع التالفة")} ${materialWeight(log.scrapGrams)}`,
    `${t("فاقد التشغيل")} ${materialWeight(log.lossGrams)}`
  );
  return `<small class="mass-log-detail">${amounts.join(" · ")}</small><small class="mass-log-detail">${massDifferenceLabel(log.differenceGrams)}</small>`;
}
