import { afterNextRender, Component, computed, inject, Injector, input, output, signal } from '@angular/core';
import en from './workspace.en.json';
import type { AccountsData } from './receivables-preview';
import { dayKey, type CatalogItem, type DashboardSale, type ProductMetadata } from './factory-overview';
import type { WorkOrder } from './production-preview';
import type { StockBalances } from './stock-preview';
import type { SupplementalSection } from './workspace-sections';
import { weeklyMaintenanceDue } from './machine-maintenance';
import { PartyDirectory, type Party, type PartyAction, type PartyDraft } from './party-directory';
import { PrintRecord } from './print-record';
import { OrderFilterBar, OrderFilters } from './order-filters';

import { currencies, currenciesWithDefault, currencyLabel, formatMoney, type Currency } from './currency';
type Purchase = {
  id: number; supplier: string; product: string; quantity: number; received: number; createdAt?: string;
  status: 'pending' | 'approved' | 'cancelled'; imported: boolean;
  total?: number; currency?: Currency; shipping?: number | null;
  quantityUnit?: 'kg' | 'bag' | null; purchaseUnit?: string | null; bagKg?: number | null;
  archived?: boolean;
  receipts?: { id: number; quantity: number; receivedAt: string }[];
};
type PurchaseQuantityUnit = 'kg' | 'bag';
type BagInputMode = 'count' | 'weight';
type PurchaseDraft = { product: string; total: number; shipping: number; quantity: number; currency: Currency;
  quantityUnit: PurchaseQuantityUnit; bagInputMode: BagInputMode; bagTotalKg: number; invalidBagCount: boolean };
type Supplier = { id: number; name: string };
type SupplierInvoice = { id: number; supplierId: number; supplier: string; purchaseId: number; total: number; paid: number; currency: Currency;
  invoiceDate?: string; reference?: string; payments?: { id: number; amount: number; method: 'cash' | 'transfer' | 'check'; reference: string | null; paidDate: string }[] };
type AuditEntry = { action: string; subject: string; actor: string; date: string };
export type CompanyInvoiceDetails = { address: string; phone: string; version: number };
export type CompanyInvoiceDraft = { address: string; phone: string; expectedVersion: number };
export type Machine = { id: string; code?: string; model?: string; purpose?: string; archived?: boolean; version?: number; moldIds?: number[] };
export type Mold = { id: number; name: string; archived?: boolean };
export type MachineService = {
  id: number; machineId: string; kind: 'mold' | 'maintenance'; moldId: number | null; moldName: string | null;
  operatorName: string; performedAt: string; notes: string; recordedBy: string; recordedByLabel?: string;
};
export type MachineCommand =
  | { action: 'machine-save'; payload: { id: string | null; expectedVersion?: number; code: string; model: string; purpose: string; moldIds: number[]; newMolds: string[] } }
  | { action: 'machine-archive'; payload: { id: string; expectedVersion?: number; archived: boolean } }
  | { action: 'mold-create'; payload: { name: string } }
  | { action: 'mold-rename'; payload: { id: number; expectedName: string; name: string } }
  | { action: 'machine-service-record'; payload: Pick<MachineService, 'machineId' | 'kind' | 'moldId' | 'operatorName' | 'performedAt' | 'notes'> }
  | { action: 'mold-archive'; payload: { id: number; archived: boolean } };


export type PurchaseCommand =
  | { action: 'purchase-create'; payload: { supplierId: number; product: string; quantity: number; total: number; currency: Currency; shipping?: number;
    quantityUnit?: PurchaseQuantityUnit; bagGrams?: number } }
  | { action: 'purchase-approve'; payload: { purchaseId: number } }
  | { action: 'purchase-archive'; payload: { purchaseId: number; archived: boolean } }
  | { action: 'purchase-receive'; payload: { purchaseId: number; quantity: number; expectedReceived: number } };

export type AreaData = {
  purchasing: { suppliers: Supplier[]; orders: Purchase[] } | null;
  supplierAccounts: SupplierInvoice[] | null;
  customerDirectory: string[] | null;
  customerParties?: Party[] | null;
  supplierParties?: Party[] | null;
  oversight: { profiles: { id: string; label: string; grants: string[] }[]; audit: AuditEntry[] } | null;
  catalog: CatalogItem[]; workOrders: WorkOrder[]; machines: Machine[]; molds?: Mold[];
  machineServiceLog?: MachineService[];
  showMaintenanceAlerts?: boolean;
  maintenanceAlertRecords?: { machineId: string; performedAt: string }[];
  productMetadata: Record<string, ProductMetadata>;
  stockOverview: StockBalances | null; dashboardSales: DashboardSale[] | null; receivables: AccountsData | null;
  salesReportFiltersEnabled?: boolean;
  defaultTransactionCurrency?: Currency;
  enableOrderFilters?: boolean;
  enableOrderDrafts?: boolean;
  enableOrderProgress?: boolean;
  enablePurchaseArchive?: boolean;
  products: Record<string, string>; viewer: { grants: string[] } | null;
  companyInvoiceDetails?: CompanyInvoiceDetails | null;
};

const dictionary: Readonly<Record<string, string>> = en;
const shiftOptions = [
  { key: 'morning', label: 'الصباحي' },
  { key: 'evening', label: 'المسائي' },
  { key: 'night', label: 'الليلي' },
] as const;

function inReportPeriod(date: string, from: string, to: string): boolean {
  return (!from || date >= from) && (!to || date <= to);
}

@Component({
  selector: 'hm-workspace-areas', templateUrl: './workspace-areas.html',
  imports: [PrintRecord, PartyDirectory, OrderFilterBar],
  styles: `
    #company-invoice-settings textarea {
      width: 100%; padding: .65rem .75rem; border: 1px solid var(--line); border-radius: .5rem;
      background: var(--surface); color: var(--ink); font: inherit; resize: vertical;
    }
    .mold-catalog { margin-block-start: 1rem; scroll-margin-block-start: 1rem; }
    .mold-report { margin-block-end: 1rem; }
    .sales-return-report { margin-block-start: 1rem; }
  `,
})
export class WorkspaceAreas {
  readonly section = input.required<SupplementalSection>();
  readonly language = input.required<'ar' | 'en'>();
  readonly theme = input.required<'light' | 'dark'>();
  readonly data = input.required<AreaData>();
  readonly busy = input.required<boolean>();
  readonly refresh = output<void>();
  readonly languageChanged = output<void>();
  readonly themeChanged = output<void>();
  readonly purchaseSaved = output<PurchaseCommand>();
  readonly createPurchase = input.required<(draft: Extract<PurchaseCommand, { action: 'purchase-create' }>, saveDraft?: boolean) => Promise<boolean>>();
  readonly createParty = input.required<(action: PartyAction, draft: PartyDraft) => Promise<boolean>>();
  readonly companyInvoiceSaved = output<CompanyInvoiceDraft>();
  readonly saveMachineCommand = input.required<(command: MachineCommand) => Promise<boolean>>();
  readonly machineError = input('');
  readonly machineDialogOpened = output<void>();
  readonly machineEditor = signal<Machine | 'new' | null>(null);
  readonly showingArchivedMolds = signal(false);
  readonly moldArchiveCandidate = signal<Mold | null>(null);
  readonly moldEditor = signal<Mold | null>(null);
  readonly listedMolds = computed(() => (this.data().molds ?? [])
    .filter((mold) => Boolean(mold.archived) === this.showingArchivedMolds())
    .sort((first, second) => first.id - second.id));
  readonly archiveCandidate = signal<Machine | null>(null);
  readonly showingArchivedMachines = signal(false);
  readonly listedMachines = computed(() => this.data().machines.filter((item) => Boolean(item.archived) === this.showingArchivedMachines()));
  readonly serviceMachine = signal<Machine | null>(null);
  readonly serviceKind = signal<'mold' | 'maintenance'>('mold');
  readonly serviceMolds = computed(() => (this.data().molds ?? []).filter((mold) => !mold.archived)
    .sort((a, b) => a.id - b.id));
  private readonly servicesByMachine = computed(() => {
    const grouped = new Map<string, MachineService[]>();
    for (const record of this.data().machineServiceLog ?? []) {
      const records = grouped.get(record.machineId) ?? [];
      records.push(record);
      grouped.set(record.machineId, records);
    }
    return grouped;
  });
  readonly serviceHistory = computed(() => {
    const records = this.servicesByMachine().get(this.serviceMachine()?.id ?? '') ?? [];
    let previousMold: string | null = null;
    return [...records].reverse().map((record) => {
      const previous = previousMold;
      if (record.kind === 'mold') previousMold = record.moldName;
      return { ...record, date: new Date(record.performedAt), previousMold: record.kind === 'mold' ? previous : null };
    }).reverse();
  });
  readonly serviceTime = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));
  private readonly injector = inject(Injector);
  readonly currencies = currencies;
  readonly currencyLabel = currencyLabel;
  readonly supplierPaymentMethods = { cash: 'نقدًا', transfer: 'حوالة', check: 'شيك' } as const;
  readonly defaultCurrency = computed(() => this.data().defaultTransactionCurrency ?? 'JOD');
  readonly purchaseCurrencies = computed(() => currenciesWithDefault(this.defaultCurrency()));
  readonly purchaseFilters = new OrderFilters();
  readonly showPurchaseArchive = signal(false);
  readonly purchaseArchiveVisible = computed(() => Boolean(this.data().enablePurchaseArchive) && this.can('purchase-archive') && this.showPurchaseArchive());
  readonly purchaseStatuses = ['بانتظار الاعتماد', 'بانتظار الاستلام', 'استلام جزئي', 'مستلم بالكامل', 'ملغى'];
  readonly filterTranslation = (label: string) => this.t(label);
  readonly visiblePurchases = computed(() => {
    const orders = (this.data().purchasing?.orders ?? []).filter(order => !this.data().enablePurchaseArchive || Boolean(order.archived) === this.purchaseArchiveVisible());
    return this.data().enableOrderFilters ? orders.filter(order => this.purchaseFilters.matches(
      `PO-${order.id}`, order.supplier, order.createdAt, this.purchaseStatus(order), this.purchaseFollowUp(order))) : orders;
  });

  purchaseStatus(order: Purchase): string {
    if (order.status === 'cancelled') return 'ملغى';
    if (order.status === 'pending') return 'بانتظار الاعتماد';
    if (order.received >= order.quantity) return 'مستلم بالكامل';
    return order.received ? 'استلام جزئي' : 'بانتظار الاستلام';
  }

  purchaseProgress(order: Purchase) {
    const remaining = order.status === 'cancelled' ? 0 : this.purchaseRemaining(order);
    if (!remaining) return { remaining, next: 'لا يوجد إجراء مطلوب', owner: '—' };
    return order.status === 'pending'
      ? { remaining, next: 'اعتماد أمر الشراء', owner: 'أحد الشريكين' }
      : { remaining, next: 'تسجيل استلام البضاعة', owner: 'موظف المستودع' };
  }

  purchaseFollowUp(order: Purchase): boolean {
    return order.status !== 'cancelled' && order.received < order.quantity;
  }

  archivePurchase(order: Purchase, archived: boolean): void {
    if (!this.busy() && this.can('purchase-archive')) this.purchaseSaved.emit({ action: 'purchase-archive', payload: { purchaseId: order.id, archived } });
  }
  readonly inlineSupplierError = signal(false);

  async addPurchaseSupplier(event: SubmitEvent, input: HTMLInputElement, supplier: HTMLSelectElement, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    const name = input.value.trim().replace(/\s+/gu, ' ').normalize('NFC');
    if (!name || this.busy() || !this.can('supplier-create')) return;
    this.inlineSupplierError.set(false);
    if (!await this.createParty()('supplier-create', { name })) {
      this.inlineSupplierError.set(true);
      return;
    }
    input.value = '';
    dialog.close();
    afterNextRender(() => {
      const match = this.data().purchasing?.suppliers.find((entry) => entry.name === name);
      if (match) supplier.value = String(match.id);
    }, { injector: this.injector });
  }
  private readonly enteredPurchase = signal<PurchaseDraft | null>(null);
  readonly purchaseDraft = computed<PurchaseDraft>(() => this.enteredPurchase() ??
    { product: '', total: 0, shipping: 0, quantity: 0, currency: this.defaultCurrency(), quantityUnit: 'kg',
      bagInputMode: 'count', bagTotalKg: 0, invalidBagCount: false });
  readonly purchaseCatalog = computed(() => this.data().catalog.filter((item) => !item.demo && item.purchasable));
  readonly actions: Record<string, string> = {
    'mold-create': 'إضافة القالب',
    'mold-rename': 'تعديل القالب',
    'machine-service-record': 'سجل الصيانة والقوالب',
    'customer-return-create': 'مرتجع المبيعات',
    'production-plan': 'تخطيط أمر تشغيل', 'production-log': 'تسجيل الإنتاج والتالف', 'production-receive': 'استلام المنتج الجاهز',
    'material-issue': 'صرف من المستودع', 'material-consume': 'تسجيل الاستهلاك', 'material-return': 'استلام المرتجع',
    'purchase-create': 'إنشاء أمر شراء', 'purchase-approve': 'اعتماد أمر الشراء', 'purchase-receive': 'استلام المشتريات',
    'supplier-create': 'إضافة مورد', 'sale-record': 'حفظ سند التسليم', 'supplier-invoice-create': 'فاتورة مورد',
    'supplier-payment-create': 'دفعة مورد', 'customer-invoice-create': 'إنشاء فاتورة بيع', 'customer-payment-create': 'تسجيل دفعة عميل',
  };
  readonly status = { pending: 'بانتظار الاعتماد', approved: 'معتمد', cancelled: 'ملغى' };
  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  readonly number = computed(() => new Intl.NumberFormat(this.locale()));
  private readonly dates = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));

  readonly balances = computed(() => currencies.map((currency) => {
    const customer = (this.data().receivables?.invoices ?? []).filter((row) => row.currency === currency);
    const supplier = (this.data().supplierAccounts ?? []).filter((row) => row.currency === currency);
    return {
      currency, active: customer.length + supplier.length,
      receivable: customer.reduce((sum, row) => sum + row.total - row.paid, 0),
      payable: supplier.reduce((sum, row) => sum + row.total - row.paid, 0),
      pendingCheque: customer.reduce((sum, row) => sum + row.pendingCheque, 0),
    };
  }).filter((entry) => entry.active));
  readonly shiftOptions = shiftOptions;
  readonly shifts = computed(() => shiftOptions.map((shift) => {
    const orders = this.data().workOrders.filter((order) => order.shift === shift.key);
    return { ...shift, orders: orders.length, good: orders.reduce((sum, row) => sum + row.good, 0),
      scrap: orders.reduce((sum, row) => sum + row.scrap, 0) };
  }));
  readonly moldReportShift = signal('all');
  readonly moldReportFrom = signal('');
  readonly moldReportTo = signal('');
  readonly moldReportInvalidPeriod = computed(() => {
    const from = this.moldReportFrom();
    const to = this.moldReportTo();
    return Boolean(from && to && from > to);
  });
  readonly moldReport = computed(() => {
    const { molds, workOrders } = this.data();
    const shift = this.moldReportShift();
    const from = this.moldReportFrom();
    const to = this.moldReportTo();
    const rows = (molds ?? [])
      .map((mold) => ({ ...mold, orders: 0, good: 0, scrap: 0 }))
      .sort((first, second) => first.id - second.id);
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const order of workOrders) {
      if (order.moldId == null || (shift !== 'all' && order.shift !== shift) ||
          (from && order.workDate < from) || (to && order.workDate > to)) continue;
      const row = byId.get(order.moldId);
      if (!row) continue;
      row.orders += 1;
      row.good += order.good;
      row.scrap += order.scrap;
    }
    return rows;
  });
  readonly lowStock = computed(() => Object.entries(this.data().stockOverview ?? {})
    .filter(([, row]) => row.threshold !== undefined && row.available < row.threshold));
  readonly waitingReceipt = computed(() => this.data().workOrders.filter((order) => order.good > order.received));
  readonly mismatches = computed(() => this.data().workOrders.flatMap((work) => {
    const latest = work.logs[0];
    return latest?.differenceGrams ? [{ order: work.id, difference: latest.differenceGrams }] : [];
  }));
  readonly salesReportCurrency = signal('ILS');
  readonly salesReportFrom = signal('');
  readonly salesReportTo = signal('');
  readonly salesReportPeriod = computed(() => this.data().salesReportFiltersEnabled
    ? { currency: this.salesReportCurrency(), from: this.salesReportFrom(), to: this.salesReportTo() }
    : { currency: 'all', from: '', to: '' });
  readonly salesReportInvalidPeriod = computed(() => {
    const { from, to } = this.salesReportPeriod();
    return Boolean(from && to && from > to);
  });
  readonly returnedSalesInvoices = computed(() => {
    const { currency, from, to } = this.salesReportPeriod();
    return (this.data().receivables?.invoices ?? []).flatMap((invoice) => {
      if (currency !== 'all' && invoice.currency !== currency) return [];
      const throughEnd = (invoice.returns ?? []).filter((entry) => !to || entry.returnedDate <= to);
      const returns = throughEnd.filter((entry) => inReportPeriod(entry.returnedDate, from, to));
      if (!returns.length) return [];
      const refundThroughEnd = throughEnd.reduce((sum, entry) => sum + entry.refund, 0);
      const costReversed = throughEnd.reduce((sum, entry) => sum + entry.cost, 0);
      return [{
        ...invoice,
        returns,
        refundInPeriod: returns.reduce((sum, entry) => sum + entry.refund, 0),
        netRevenue: invoice.total - refundThroughEnd,
        netGrossProfit: invoice.grossProfit == null ? null : invoice.grossProfit - refundThroughEnd + costReversed,
      }];
    });
  });
  readonly salesTotals = computed(() => {
    const { currency: selectedCurrency, from, to } = this.salesReportPeriod();
    const sales = (this.data().dashboardSales ?? []).filter((row) => (!from && !to) || inReportPeriod(dayKey(row.recordedAt), from, to));
    const returns = this.returnedSalesInvoices();
    return currencies.filter((currency) => selectedCurrency === 'all' || currency === selectedCurrency).map((currency) => {
      const rows = sales.filter((row) => row.currency === currency);
      return {
        currency,
        quantity: rows.reduce((sum, row) => sum + row.quantity, 0),
        total: rows.reduce((sum, row) => sum + row.total, 0),
        refunded: returns.filter((invoice) => invoice.currency === currency).reduce((sum, invoice) => sum + invoice.refundInPeriod, 0),
      };
    }).filter((row) => row.quantity || row.refunded);
  });

  t(text: string): string {
    return this.language() === 'en' ? dictionary[text] ?? text : text;
  }
  product(id: string): string {
    return this.t(this.data().products[id] ?? id);
  }
  money(value: number, currency: string, unit = false): string {
    return formatMoney(value, currency, this.locale(), unit);
  }
  isImported(product: string): boolean {
    return this.isRawMaterial(product) || this.data().productMetadata[product]?.origin === 'imported';
  }
  isRawMaterial(product: string): boolean {
    return this.data().catalog.some((item) => item.id === product && item.kind === 'material');
  }
  isWeighedMaterial(product: string): boolean {
    return this.data().catalog.some((item) => item.id === product && item.kind === 'material' && item.unit === 'kg');
  }
  purchaseUnit(product: string): string {
    const item = this.data().catalog.find((entry) => entry.id === product);
    return item ? this.t(item.sourceUnit ?? (item.unit === 'bag' ? 'كيس' : 'قطعة')) : '';
  }
  trackPurchase(form: HTMLFormElement): void {
    const data = new FormData(form);
    const product = String(data.get('product') ?? '');
    const measure = this.purchaseQuantity(data, product);
    this.enteredPurchase.set({
      ...measure, product, total: Number(data.get('total')), shipping: Number(data.get('shipping')),
      currency: currencies.find((code) => code === data.get('currency')) ?? this.defaultCurrency(),
      quantityUnit: measure.quantityUnit ?? 'kg',
    });
  }

  private purchaseQuantity(data: FormData, product: string) {
    const quantityUnit: PurchaseQuantityUnit | undefined = this.isWeighedMaterial(product)
      ? (data.get('quantityUnit') === 'bag' ? 'bag' : 'kg') : undefined;
    const bagInputMode: BagInputMode = data.get('bagInputMode') === 'weight' ? 'weight' : 'count';
    const enteredQuantity = Number(data.get('quantity'));
    const bagKg = Number(data.get('bagKg'));
    const bagGrams = quantityUnit === 'bag' ? Math.round(bagKg * 1000) : undefined;
    const totalGrams = Math.round(Number(data.get('bagTotalKg')) * 1000);
    const byWeight = quantityUnit === 'bag' && bagInputMode === 'weight';
    const quantity = byWeight ? (bagGrams ? totalGrams / bagGrams : 0) : enteredQuantity;
    const invalidBagCount = byWeight && !!bagGrams && totalGrams > 0 && (!Number.isSafeInteger(quantity) || quantity > 1_000_000);
    const bagTotalKg = bagGrams && Number.isSafeInteger(quantity) && quantity > 0 ? quantity * bagGrams / 1000 : 0;
    return { quantityUnit, bagInputMode, quantity, invalidBagCount, bagTotalKg, bagGrams, bagKg };
  }
  purchaseEstimate(total: number, shipping: number, quantity: number, currency: string): string {
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(quantity) || quantity <= 0 ||
        !Number.isFinite(shipping) || shipping < 0 || !currency) return '—';
    return this.money((total + shipping) * 1000 / quantity, currency, true);
  }
  date(value: string): string {
    return this.dates().format(new Date(value));
  }
  can(action: PurchaseCommand['action'] | PartyAction | MachineCommand['action'] | 'company-invoice-details-save'): boolean {
    return this.data().viewer?.grants.includes(action) ?? false;
  }
  actor(id: string): string {
    return this.t(this.data().oversight?.profiles.find((profile) => profile.id === id)?.label ?? id);
  }
  readonly partyTranslation = (value: string) => this.t(value);

  saveCompanyInvoice(event: SubmitEvent, form: HTMLFormElement): void {
    event.preventDefault();
    const current = this.data().companyInvoiceDetails;
    if (!current || this.busy() || !this.can('company-invoice-details-save')) return;
    const fields = new FormData(form);
    this.companyInvoiceSaved.emit({ address: String(fields.get('address') ?? '').trim(),
      phone: String(fields.get('phone') ?? '').trim(), expectedVersion: current.version });
  }

  openMachineEditor(item: Machine | 'new', dialog: HTMLDialogElement): void {
    if (this.busy() || !this.can('machine-save') || dialog.open) return;
    this.machineDialogOpened.emit();
    this.machineEditor.set(item);
    dialog.showModal();
    afterNextRender(() => dialog.querySelector<HTMLElement>('[name="code"]')?.focus(), { injector: this.injector });
  }

  weeklyMaintenance(machineId: string): { label: string; due: Date | null } {
    const record = this.servicesByMachine().get(machineId)?.find((entry) => entry.kind === 'maintenance');
    if (!record) return { label: 'ما في صيانة مسجّلة', due: null };
    const due = weeklyMaintenanceDue(record.performedAt);
    return { label: due.getTime() <= Date.now() ? 'الصيانة الأسبوعية مستحقة' : 'الصيانة الأسبوعية القادمة', due };
  }

  openMachineService(item: Machine, dialog: HTMLDialogElement): void {
    if (!this.can('machine-service-record') || dialog.open) return;
    this.machineDialogOpened.emit();
    this.serviceMachine.set(item);
    this.serviceKind.set('mold');
    dialog.showModal();
  }

  async recordMachineService(event: SubmitEvent, form: HTMLFormElement, machine: Machine): Promise<void> {
    event.preventDefault();
    if (machine.archived || this.busy() || !this.can('machine-service-record')) return;
    const fields = new FormData(form);
    const kind = this.serviceKind();
    const rawTime = String(fields.get('performedAt') ?? '');
    const time = rawTime ? new Date(rawTime) : new Date();
    const operatorName = String(fields.get('operatorName') ?? '').trim();
    if (!operatorName || !Number.isFinite(time.valueOf())) return;
    const saved = await this.saveMachineCommand()({ action: 'machine-service-record', payload: {
      machineId: machine.id, kind, moldId: kind === 'mold' ? Number(fields.get('moldId')) : null,
      performedAt: time.toISOString(), operatorName, notes: String(fields.get('notes') ?? '').trim(),
    } });
    if (saved) {
      form.reset();
      this.serviceKind.set('mold');
    }
  }

  openMachineArchive(item: Machine, dialog: HTMLDialogElement): void {
    if (this.busy() || !this.can('machine-archive') || item.archived || dialog.open) return;
    this.machineDialogOpened.emit();
    this.archiveCandidate.set(item);
    dialog.showModal();
    afterNextRender(() => dialog.querySelector<HTMLElement>('[autofocus]')?.focus(), { injector: this.injector });
  }

  async saveMachine(event: SubmitEvent, form: HTMLFormElement, current: Machine | 'new', dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.can('machine-save')) return;
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    const existing = current === 'new' ? null : current;
    const saved = await this.saveMachineCommand()({ action: 'machine-save', payload: {
      id: existing?.id ?? null, expectedVersion: existing?.version, code: value('code'),
      model: value('model'), purpose: value('purpose'),
      moldIds: existing?.moldIds ?? [],
      newMolds: [],
    }});
    if (saved) dialog.close();
  }

  async updateMachineArchive(item: Machine, archived: boolean, dialog?: HTMLDialogElement): Promise<void> {
    if (this.busy() || !this.can('machine-archive')) return;
    const saved = await this.saveMachineCommand()({ action: 'machine-archive', payload: {
      id: item.id, expectedVersion: item.version, archived,
    }});
    if (saved) dialog?.close();
  }

  showMoldCatalog(heading: HTMLElement, archived: boolean): void {
    this.showingArchivedMolds.set(archived);
    heading.focus();
    heading.scrollIntoView({ block: 'start' });
  }

  openMoldArchive(mold: Mold, dialog: HTMLDialogElement): void {
    if (this.busy() || !this.can('mold-archive') || mold.archived || dialog.open) return;
    this.machineDialogOpened.emit();
    this.moldArchiveCandidate.set(mold);
    dialog.showModal();
    afterNextRender(() => dialog.querySelector<HTMLElement>('[autofocus]')?.focus(), { injector: this.injector });
  }

  async createMold(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.can('mold-create')) return;
    const fields = new FormData(form);
    const name = String(fields.get('name') ?? '').trim();
    if (!name) return;
    if (await this.saveMachineCommand()({ action: 'mold-create', payload: { name } })) form.reset();
  }

  openMoldEditor(mold: Mold, dialog: HTMLDialogElement): void {
    if (this.busy() || !this.can('mold-rename') || mold.archived || dialog.open) return;
    this.machineDialogOpened.emit();
    this.moldEditor.set(mold);
    dialog.showModal();
    afterNextRender(() => dialog.querySelector<HTMLInputElement>('input[name="name"]')?.select(), { injector: this.injector });
  }

  async renameMold(event: SubmitEvent, form: HTMLFormElement, mold: Mold, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.can('mold-rename')) return;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (!name) return;
    const saved = await this.saveMachineCommand()({ action: 'mold-rename', payload: { id: mold.id, expectedName: mold.name, name } });
    if (saved) dialog.close();
  }

  async updateMoldArchive(mold: Mold, archived: boolean, dialog?: HTMLDialogElement): Promise<void> {
    if (this.busy() || !this.can('mold-archive')) return;
    const saved = await this.saveMachineCommand()({ action: 'mold-archive', payload: { id: mold.id, archived } });
    if (saved) dialog?.close();
  }
  async saveOrder(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.can('purchase-create')) return;
    const data = new FormData(form);
    const supplierId = Number(data.get('supplierId'));
    const product = String(data.get('product') ?? '');
    const { quantity, quantityUnit, bagKg, bagGrams, invalidBagCount } = this.purchaseQuantity(data, product);
    const currency = currencies.find((value) => value === data.get('currency'));
    const value = Number(data.get('total'));
    const total = Math.round(value * 1000);
    const shippingValue = this.isImported(product) ? Number(data.get('shipping') || 0) : 0;
    const shipping = Math.round(shippingValue * 1000);
    if (!form.checkValidity() || invalidBagCount || !currency || !Number.isSafeInteger(supplierId) || supplierId < 1 || !product ||
        !Number.isSafeInteger(quantityUnit === 'kg' ? Math.round(quantity * 1000) : quantity) ||
        (quantityUnit === 'kg' && Math.round(quantity * 1000) / 1000 !== quantity) ||
        (bagGrams !== undefined && (bagGrams < 1 || bagGrams > 1_000_000 || bagGrams / 1000 !== bagKg)) ||
        quantity <= 0 || total < 1 || total / 1000 !== value || shipping < 0 || shipping / 1000 !== shippingValue ||
        (currency !== 'JOD' && (total % 10 || shipping % 10))) return;
    const saved = await this.createPurchase()({ action: 'purchase-create', payload: { supplierId, product, quantity, total, currency, shipping, quantityUnit, bagGrams } }, this.data().enableOrderDrafts && (event.submitter as HTMLButtonElement | null)?.value === 'draft');
    if (saved && this.data().defaultTransactionCurrency) {
      form.reset();
      this.enteredPurchase.set(null);
    }
  }
  approve(order: Purchase): void {
    if (!this.busy() && this.can('purchase-approve')) this.purchaseSaved.emit({ action: 'purchase-approve', payload: { purchaseId: order.id } });
  }
  receive(event: SubmitEvent, order: Purchase, input: HTMLInputElement): void {
    event.preventDefault();
    const quantity = input.valueAsNumber;
    if (!this.busy() && this.can('purchase-receive') && input.validity.valid && quantity > 0) {
      this.purchaseSaved.emit({ action: 'purchase-receive', payload: { purchaseId: order.id, quantity, expectedReceived: order.received } });
    }
  }

  purchaseRemaining(order: Purchase): number {
    return order.quantityUnit === 'kg' ? Math.round((order.quantity - order.received) * 1000) / 1000 : order.quantity - order.received;
  }
}
