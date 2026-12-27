"use strict";

function chartPercent(value, max) {
  return Math.max(0, Math.min(100, 100 * value / max));
}

function renderSalesChart(records, selectedShift) {
  const currency = $("#sales-chart-currency").value;
  const amounts = records.filter((sale) => recordCurrency(sale) === currency);
  const summary = Object.entries(saleShifts).map(([shift, label]) => {
    const shiftSales = amounts.filter((sale) => saleShift(sale) === shift);
    return { shift, label, count: shiftSales.length, value: shiftSales.reduce((sum, sale) => sum + sale.total, 0) };
  });
  const max = Math.max(1, ...summary.map((entry) => entry.value));
  $("#sales-chart").innerHTML = summary.map(({ shift, label, count, value }) => `
    <button class="chart-row chart-sale-row" type="button" data-chart-shift="${shift}" aria-pressed="${selectedShift === shift}">
      <span class="chart-row-title">${t(label)}</span>
      <span class="chart-track" aria-hidden="true">
        <span class="chart-bar chart-available" style="width:${chartPercent(value, max)}%"></span>
      </span>
      <span class="chart-row-value"><strong>${money(value, currency)}</strong><small>${t("عدد السندات {count}", { count: number.format(count) })}</small></span>
    </button>`).join("");
}

function renderStockChart(items) {
  const groups = Map.groupBy(items, ({ product, balance }) => stockUnit(product, balance));
  $("#stock-chart").innerHTML = [...groups].map(([unit, rows]) => {
    const max = Math.max(1, ...rows.map(({ balance }) => balance.onHand));
    const title = groups.size > 1 ? `<h3 class="chart-unit">${t("الوحدة: {unit}", { unit: t(unit) })}</h3>` : "";
    return title + rows.map(({ product, balance }) => `
    <div class="chart-row chart-stock-row" data-stock-chart-item="${product.id}">
      <span class="chart-row-title">${t(product.name)}</span>
      <span class="chart-track" aria-hidden="true">
        <span class="chart-bar chart-available" style="width:${chartPercent(balance.available, max)}%"></span>
        <span class="chart-bar chart-reserved" style="width:${chartPercent(balance.reserved, max)}%"></span>
      </span>
      <span class="chart-row-value">
        <strong>${t("{count} {unit}", { count: number.format(balance.onHand), unit: t(unit) })}</strong>
        <small>${t("{available} متاح، {reserved} محجوز", { available: number.format(balance.available), reserved: number.format(balance.reserved) })}</small>
      </span>
    </div>`).join("");
  }).join("");
}
