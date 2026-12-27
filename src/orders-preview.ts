import { Component, computed, input, output, signal } from '@angular/core';
import en from './orders.en.json';
import type { WorkOrder } from './production-preview';
import type { StockBalances } from './stock-preview';
import type { CatalogItem } from './factory-overview';
import { currencies, currenciesWithDefault, currencyLabel, formatMoney, type Currency } from './currency';
import { PrintRecord } from './print-record';
import { OrderFilterBar, OrderFilters } from './order-filters';

type Shift = 'morning' | 'evening' | 'night';
type Delivery = { id: number; quantity: number; shift: Shift; recordedAt: string };

export type CustomerOrder = {
  id: number;
  createdAt?: string;
  customer?: string;
  product: string;
  quantity: number;
  reserved: number;
  produced: number;
  delivered: boolean;
  cancelled: boolean;
  delivery?: Delivery;
  currency?: Currency;
  total?: number;
};
export type CustomerOrderDraft = { product: string; customer: string; quantity: number; total: number; currency: Currency };

const dictionary: Readonly<Record<string, string>> = en;

@Component({
  selector: 'hm-orders-preview',
  templateUrl: './orders-preview.html',
  imports: [PrintRecord, OrderFilterBar],
})
export class OrdersPreview {
  readonly language = input.required<'ar' | 'en'>();
  readonly orders = input.required<CustomerOrder[]>();
  readonly enableFilters = input(false);
  readonly enableProgress = input(false);
  readonly filters = new OrderFilters();
  readonly saleStatuses = ['بانتظار الإنتاج', 'جاهز للتسليم', 'تم التسليم', 'ملغى'];
  readonly filterTranslation = (label: string) => this.t(label);
  readonly visibleOrders = computed(() => this.enableFilters() ? this.orders().filter(order =>
    this.filters.matches(`SO-${order.id}`, order.customer ?? '', order.createdAt, this.status(order).label, this.isOpen(order))) : this.orders());
  readonly products = input.required<Record<string, string>>();
  readonly workOrders = input.required<WorkOrder[]>();
  readonly stock = input.required<StockBalances | null>();
  readonly catalog = input<CatalogItem[]>([]);
  readonly customers = input<string[]>([]);
  readonly defaultCurrency = input<Currency>('JOD');
  readonly canCreate = input(false);
  readonly enableDrafts = input(false);
  readonly create = input.required<(draft: CustomerOrderDraft, saveDraft?: boolean) => Promise<boolean>>();
  readonly canAddCustomer = input(false);
  readonly createCustomer = input.required<(name: string) => Promise<boolean>>();
  readonly customerError = signal(false);
  readonly canDeliver = input.required<boolean>();
  readonly busy = input.required<boolean>();
  readonly feedback = input.required<string>();
  readonly feedbackError = input.required<boolean>();
  readonly refresh = output<void>();
  readonly opened = output<void>();
  readonly deliver = output<{ orderId: number; shift: string }>();
  readonly shifts: Record<Shift, string> = { morning: 'الصباحي', evening: 'المسائي', night: 'الليلي' };
  private readonly selectedId = signal<number | null>(null);
  readonly selected = computed(() => this.orders().find((order) => order.id === this.selectedId()));
  readonly linkedOrders = computed(() => this.workOrders().filter((order) => order.orderId === this.selectedId()));
  readonly showCustomer = computed(() => this.orders().some((order) => order.customer !== undefined));
  readonly orderProducts = computed(() => this.catalog().filter((item) => item.kind === 'finished' && !item.demo));
  readonly orderCurrencies = computed(() => currenciesWithDefault(this.defaultCurrency()));
  readonly selectedCurrency = signal<Currency | null>(null);
  readonly orderCurrency = computed(() => this.selectedCurrency() ?? this.defaultCurrency());
  readonly currencyLabel = currencyLabel;
  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  readonly number = computed(() => new Intl.NumberFormat(this.locale()));
  private readonly dates = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));

  t(text: string): string {
    return this.language() === 'en' ? dictionary[text] ?? text : text;
  }

  product(id: string): string {
    return this.t(this.products()[id] ?? id);
  }

  orderValue(total: number, currency: Currency): string {
    return formatMoney(total, currency, this.locale());
  }

  changeCurrency(code: string): void {
    this.selectedCurrency.set(currencies.find((currency) => currency === code) ?? null);
  }

  async createOrder(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (!this.canCreate() || this.busy()) return;
    const fields = new FormData(form);
    const product = String(fields.get('product') ?? '');
    const customer = String(fields.get('customer') ?? '').trim();
    const quantity = Number(fields.get('quantity'));
    const enteredTotal = Number(fields.get('total'));
    const total = Math.round(enteredTotal * 1000);
    const currency = currencies.find((code) => code === fields.get('currency'));
    if (!customer || !this.orderProducts().some((item) => item.id === product) || !currency ||
        !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(total) ||
        total < 1 || total / 1000 !== enteredTotal || (currency !== 'JOD' && total % 10)) return;
    if (await this.create()({ product, customer, quantity, total, currency }, this.enableDrafts() && (event.submitter as HTMLButtonElement | null)?.value === 'draft')) {
      this.selectedCurrency.set(null);
      form.reset();
    }
  }

  isOpen(order: CustomerOrder): boolean {
    return !order.cancelled && !order.delivered;
  }

  async addCustomer(event: SubmitEvent, input: HTMLInputElement, customer: HTMLInputElement, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    const name = input.value.trim().replace(/\s+/gu, ' ').normalize('NFC');
    if (!name || !this.canAddCustomer() || this.busy()) return;
    this.customerError.set(false);
    if (!await this.createCustomer()(name)) {
      this.customerError.set(true);
      return;
    }
    customer.value = name;
    input.value = '';
    dialog.close();
  }

  reserved(order: CustomerOrder): number {
    return this.isOpen(order) ? order.reserved + order.produced : 0;
  }

  shortage(order: CustomerOrder): number {
    return order.quantity - order.reserved - order.produced;
  }

  status(order: CustomerOrder): { label: string; tone: string } {
    if (order.cancelled) return { label: 'ملغى', tone: 'neutral' };
    if (order.delivered) return { label: 'تم التسليم', tone: 'reviewed' };
    if (this.shortage(order) > 0) return { label: 'بانتظار الإنتاج', tone: 'supervisor' };
    return { label: 'جاهز للتسليم', tone: 'accounting' };
  }

  deliveryProgress(order: CustomerOrder) {
    const completed = order.delivery?.quantity ?? (order.delivered ? order.quantity : 0);
    const remaining = order.cancelled ? 0 : Math.max(0, order.quantity - completed);
    if (!remaining) return { completed, remaining, next: 'لا يوجد إجراء مطلوب', owner: '—' };
    if (this.shortage(order) <= 0) {
      return { completed, remaining, next: 'تسجيل سند التسليم', owner: 'موظف المبيعات والمشتريات' };
    }
    if (this.linkedOrders().some(work => work.good > work.received)) {
      return { completed, remaining, next: 'استلام المنتج الجاهز من الإنتاج', owner: 'موظف المستودع' };
    }
    if (this.linkedOrders().some(work => !work.closedAt)) {
      return { completed, remaining, next: 'استكمال الإنتاج وتسجيل الكميات', owner: 'مشرف الشفت' };
    }
    return { completed, remaining, next: 'تخطيط إنتاج الكمية الناقصة', owner: 'مدير الإنتاج' };
  }

  openDetails(id: number, dialog: HTMLDialogElement): void {
    this.opened.emit();
    this.selectedId.set(id);
    dialog.showModal();
  }

  date(value: string): string {
    return this.dates().format(new Date(value));
  }

  saveDelivery(event: SubmitEvent, order: CustomerOrder, shift: string): void {
    event.preventDefault();
    if (!this.canDeliver() || this.busy() || !this.isOpen(order) || this.shortage(order) !== 0 ||
        !Object.hasOwn(this.shifts, shift)) return;
    this.deliver.emit({ orderId: order.id, shift });
  }
}
