export const currencies = ['JOD', 'USD', 'ILS'] as const;
export type Currency = typeof currencies[number];

export function currenciesWithDefault(defaultCurrency: Currency): Currency[] {
  return [defaultCurrency, ...currencies.filter((currency) => currency !== defaultCurrency)];
}

const names: Readonly<Record<string, string>> = {
  JOD: 'دينار أردني',
  USD: 'دولار أمريكي',
  ILS: 'شيكل',
};

export function currencyLabel(code: string): string {
  return Object.hasOwn(names, code) ? `${names[code]} (${code})` : code;
}

export function formatMoney(value: number, code: string, locale: string, unit = false, compact = false): string {
  const precision = code === 'JOD' ? 3 : 2;
  const amount = new Intl.NumberFormat(locale, {
    minimumFractionDigits: compact ? 0 : precision,
    maximumFractionDigits: unit ? 6 : precision,
  }).format(value / 1000);
  return `${amount} ${currencyLabel(code)}`;
}
