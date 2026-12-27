import { Component, ElementRef, computed, effect, input, output, signal, viewChild } from '@angular/core';
import en from './receivables.en.json';
import { currencyLabel, formatMoney, type Currency } from './currency';
import type { CompanyInvoiceDetails } from './workspace-areas';
import { PrintRecord, printPaper } from './print-record';

type Method = 'cash' | 'transfer' | 'check';
type Payment = { id: number; amount: number; method: Method; reference: string | null; paidDate: string };
type SalesReturn = { id: number; quantity: number; refund: number; cost: number; returnedDate: string };
type Invoice = {
  id: number; saleId: number; orderId: number | null; customerId: number; customer: string; invoiceDate: string;
  currency: Currency; total: number; paid: number; pendingCheque: number; payments: Payment[];
  quantity?: number; productName?: string; costTotal?: number | null; grossProfit?: number | null; deliveryPaid?: number;
  returns?: SalesReturn[]; returnedQuantity?: number; returnableQuantity?: number;
  refundTotal?: number; netRevenue?: number; netCost?: number | null; netGrossProfit?: number | null;
};
type Delivery = { id: number; orderId: number | null; customer: string; total: number; currency: Currency };
export type AccountsData = { invoices: Invoice[]; unbilled: Delivery[] };
export type InvoiceCommand = { saleId: number; invoiceDate: string };
export type PaymentCommand = {
  invoiceId: number; amount: number; method: Method; reference: string; paidDate: string;
  expectedPaid: number; expectedPendingCheque: number;
};
export type SalesReturnCommand = { invoiceId: number; quantity: number; returnedDate: string; expectedReturned: number };

const dictionary: Readonly<Record<string, string>> = en;
const methods = { cash: 'نقدًا', transfer: 'تحويل بنكي', check: 'شيك' } as const;

function localDate(): string {
  const now = new Date();
  return new Date(now.valueOf() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

@Component({
  selector: 'hm-receivables-preview',
  imports: [PrintRecord],
  templateUrl: './receivables-preview.html',
  styles: `
    .accounts-actions { display: flex; gap: .6rem; flex-wrap: wrap; align-items: end; max-width: 100%; }
    .accounts-actions label { display: grid; gap: .25rem; min-width: 0; max-width: 100%; }
    .accounts-actions select { max-width: 100%; }
    .accounts-actions .button { min-height: 2.5rem; }
    .accounts-feedback { margin: .7rem 1rem; }
    .invoice-reference { display: inline-block; padding-inline: .3rem; }
    .invoice-dialog-actions { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
    .invoice-payment-entry { align-items: start; }
    .invoice-payment-entry header { display: flex; flex-wrap: wrap; gap: .3rem .8rem; }
    .invoice-payment-entry small { color: var(--muted); }
  `,
})
export class ReceivablesPreview {
  readonly language = input.required<'ar' | 'en'>();
  readonly data = input.required<AccountsData>();
  readonly companyDetails = input<CompanyInvoiceDetails | null>(null);
  readonly canInvoice = input.required<boolean>();
  readonly canPay = input.required<boolean>();
  readonly canReturn = input.required<boolean>();
  readonly busy = input.required<boolean>();
  readonly feedback = input.required<string>();
  readonly feedbackError = input.required<boolean>();
  readonly opened = output<void>();
  readonly refresh = output<void>();
  readonly invoice = output<InvoiceCommand>();
  readonly payment = output<PaymentCommand>();
  readonly salesReturn = output<SalesReturnCommand>();
  readonly today = localDate();
  readonly currencyLabel = currencyLabel;
  readonly method = signal<Method | string>('cash');
  readonly methods = methods;
  readonly selection = signal('');
  private readonly selectedId = signal<number | null>(null);
  private readonly paymentAmount = viewChild<ElementRef<HTMLInputElement>>('paymentAmount');
  private readonly paymentReference = viewChild<ElementRef<HTMLInputElement>>('paymentReference');
  private readonly returnQuantity = viewChild<ElementRef<HTMLInputElement>>('returnQuantity');
  private readonly invoicePaper = viewChild<ElementRef<HTMLElement>>('invoicePaper');
  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  private readonly dates = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeZone: 'UTC' }));
  readonly count = computed(() => new Intl.NumberFormat(this.locale()));
  readonly selectedInvoice = computed(() => this.data().invoices.find((item) => item.id === this.selectedId()));
  readonly paymentSchedule = computed(() => {
    const invoice = this.selectedInvoice();
    if (!invoice) return [];
    const entries: { id: number; date: string | null; method: string; amount: number; reference: string | null }[] =
      [...invoice.payments].sort((a, b) => a.paidDate.localeCompare(b.paidDate) || a.id - b.id)
        .map((payment) => ({ id: payment.id, date: payment.paidDate, method: methods[payment.method],
          amount: payment.amount, reference: payment.reference }));
    if (invoice.deliveryPaid) entries.unshift({ id: 0, date: null, method: 'دفعة عند التسليم',
      amount: invoice.deliveryPaid, reference: `NS-${invoice.saleId}` });
    let remaining = invoice.total;
    return entries.map((entry, index) => {
      remaining -= entry.amount;
      return { ...entry, sequence: index + 1, remaining };
    });
  });
  readonly selectedDelivery = computed(() => this.data().unbilled.find((item) => String(item.id) === this.selection()));
  readonly totals = computed(() => {
    const balances = new Map<string, { key: string; customer: string; currency: Currency; total: number; paid: number }>();
    for (const invoice of this.data().invoices) {
      const key = `${invoice.customerId}-${invoice.currency}`;
      const value = balances.get(key) ?? { key, customer: invoice.customer, currency: invoice.currency, total: 0, paid: 0 };
      value.total += invoice.total;
      value.paid += invoice.paid;
      balances.set(key, value);
    }
    return [...balances.values()];
  });

  constructor() {
    effect(() => {
      if (this.busy() || !this.feedback() || this.feedbackError()) return;
      const amount = this.paymentAmount();
      const reference = this.paymentReference();
      const returned = this.returnQuantity();
      if (amount) amount.nativeElement.value = '';
      if (reference) reference.nativeElement.value = '';
      if (returned) returned.nativeElement.value = '';
    });
  }

  t(text: string): string {
    return this.language() === 'en' ? dictionary[text] ?? text : text;
  }

  money(value: number, currency: Currency): string {
    return formatMoney(value, currency, this.locale(), false, true);
  }

  unitMoney(value: number, currency: Currency): string {
    return formatMoney(value, currency, this.locale(), true);
  }

  date(value: string): string {
    return this.dates().format(new Date(value));
  }

  paymentStatus(invoice: Invoice): string {
    if (invoice.paid >= invoice.total) return 'مدفوعة بالكامل';
    return invoice.paid > 0 ? 'مدفوعة جزئيًا' : 'بانتظار الدفع';
  }

  printInvoice(invoice: Invoice): Promise<void> {
    return this.printDocument(this.invoicePaper()?.nativeElement, `SI-${invoice.id}`);
  }

  printSalesReturn(source: HTMLElement, entry: SalesReturn): Promise<void> {
    return this.printDocument(source, `SR-${entry.id}`);
  }

  private async printDocument(source: HTMLElement | undefined, title: string): Promise<void> {
    if (source) await printPaper(source.cloneNode(true) as HTMLElement, title);
  }

  openInvoice(id: number, dialog: HTMLDialogElement): void {
    this.opened.emit();
    this.method.set('cash');
    this.selectedId.set(id);
    dialog.showModal();
  }

  closeInvoice(): void {
    this.selectedId.set(null);
    this.opened.emit();
  }

  createInvoice(event: SubmitEvent, date: string): void {
    event.preventDefault();
    const sale = this.selectedDelivery();
    if (!this.busy() && this.canInvoice() && sale && date) this.invoice.emit({ saleId: sale.id, invoiceDate: date });
  }

  createPayment(event: SubmitEvent, form: HTMLFormElement, invoice: Invoice): void {
    event.preventDefault();
    if (this.busy() || !this.canPay()) return;
    const fields = new FormData(form);
    const rawAmount = Number(fields.get('amount'));
    const amount = Math.round(rawAmount * 1000);
    const method = fields.get('method') as Method;
    const reference = String(fields.get('reference') ?? '').trim();
    const paidDate = String(fields.get('paidDate') ?? '');
    const increment = invoice.currency === 'JOD' ? 1 : 10;
    const limit = invoice.total - invoice.paid - invoice.pendingCheque;
    if (!Number.isSafeInteger(amount) || amount / 1000 !== rawAmount || amount < increment ||
        amount % increment !== 0 || amount > limit || !Object.hasOwn(methods, method) ||
        (method !== 'cash' && !reference) || !paidDate) return;
    this.payment.emit({
      invoiceId: invoice.id, amount, method, reference, paidDate,
      expectedPaid: invoice.paid, expectedPendingCheque: invoice.pendingCheque,
    });
  }

  createSalesReturn(event: SubmitEvent, form: HTMLFormElement, invoice: Invoice): void {
    event.preventDefault();
    if (this.busy() || !this.canReturn()) return;
    const fields = new FormData(form);
    const quantity = Number(fields.get('quantity'));
    const returnedDate = String(fields.get('returnedDate') ?? '');
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > (invoice.returnableQuantity ?? 0) || !returnedDate) return;
    this.salesReturn.emit({ invoiceId: invoice.id, quantity, returnedDate, expectedReturned: invoice.returnedQuantity ?? 0 });
  }
}
