"use strict";

const defaultCurrency = "JOD";
const currencies = {
  JOD: { label: "دينار أردني", places: 3 },
  USD: { label: "دولار أمريكي", places: 2 },
  ILS: { label: "شيكل", places: 2 }
};
const currencyFormatters = new Map();

function recordCurrency(record) {
  return Object.hasOwn(currencies, record.currency) ? record.currency : defaultCurrency;
}

function money(amount, currency = defaultCurrency) {
  const locale = window.hmLocale();
  const key = `${locale}-${currency}`;
  if (!currencyFormatters.has(key)) {
    currencyFormatters.set(key, new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: "name",
      minimumFractionDigits: 0,
      maximumFractionDigits: currencies[currency].places
    }));
  }
  return currencyFormatters.get(key).format(amount / 1000);
}

function setMoneyPrecision(currency, ...inputs) {
  const step = (10 ** -currencies[currency].places).toFixed(currencies[currency].places);
  for (const input of inputs) {
    input.min = step;
    input.step = step;
  }
}

function readMoney(input, currency) {
  // Keep amounts in thousandths to preserve existing dinar records.
  const raw = input.valueAsNumber;
  const scaled = Math.round(raw * 1000);
  const increment = 10 ** (3 - currencies[currency].places);
  return Number.isSafeInteger(scaled) && scaled / 1000 === raw && scaled % increment === 0 ? scaled : NaN;
}

function moneyBreakdown(records, amountFor) {
  const totals = new Map();
  for (const record of records) {
    const currency = recordCurrency(record);
    totals.set(currency, (totals.get(currency) ?? 0) + amountFor(record));
  }
  if (!totals.size) return new Intl.NumberFormat(window.hmLocale()).format(0);
  const lines = Object.keys(currencies).filter((currency) => totals.has(currency))
    .map((currency) => `<span>${money(totals.get(currency), currency)}</span>`);
  return `<span class="money-breakdown">${lines.join("")}</span>`;
}
