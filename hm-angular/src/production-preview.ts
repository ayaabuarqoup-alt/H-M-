import { Component, OnDestroy, OnInit, computed, effect, input, output, signal } from '@angular/core';
import en from './production.en.json';
import { StockPreview, type StockBalances } from './stock-preview';
import { OrdersPreview, type CustomerOrder, type CustomerOrderDraft } from './orders-preview';
import { ReceivablesPreview, type AccountsData, type InvoiceCommand, type PaymentCommand, type SalesReturnCommand } from './receivables-preview';
import { FactoryOverview, type AssemblyCost, type AssemblyDraft, type CatalogItem, type CatalogItemDraft, type DashboardSale, type ImportCost, type MaterialCost, type ProductArchiveDraft, type ProductMetadata, type ProductMetadataDraft, type PurchaseStockReceipt } from './factory-overview';
import { WorkspaceAreas, type AreaData, type CompanyInvoiceDraft, type Machine, type MachineCommand, type PurchaseCommand } from './workspace-areas';
import { navigation, supplementalSections, type WorkspaceSection } from './workspace-sections';
import type { PartyAction, PartyDraft } from './party-directory';
import { OrderDrafts, type OrderDraft, type DraftKind, type DraftEdit } from './order-drafts';
import { PrintRecord } from './print-record';

type PreviewSection = WorkspaceSection;

type Shift = 'morning' | 'evening' | 'night';
type Movement = { id: number; kind: 'issue' | 'consume' | 'return'; grams: number; recordedAt: string };
type Material = { material: string; issued: number; consumed: number; returned: number; balance: number; history: Movement[]; configured?: boolean };
type Receipt = {
  id: number; quantity: number; receivedAt: string;
  componentIssues?: { componentId: string; quantityMicros: number }[];
};
type FinishedStock = { onHand: number; reserved: number; available: number };
type Log = {
  id: number; good: number; scrap: number; scrapReason: string | null; recordedAt: string;
  goodPieceGrams: number | null; scrapGrams: number | null; lossGrams: number | null; differenceGrams: number | null;
};
export type WorkOrder = {
  id: number; orderId: number; product: string; machine: string; shift: Shift; workDate: string;
  moldId?: number | null; moldName?: string | null;
  closedAt: string | null; target: number; good: number; scrap: number; received: number;
  materials: Material[]; logs: Log[]; massTracked: number; receipts: Receipt[];
};
type Action = 'material-issue' | 'material-consume' | 'material-return' | 'production-plan' | 'production-log' | 'production-receive' | 'sale-record' | 'order-create'
  | 'company-invoice-details-save'
  | `${DraftKind}-draft-${'create' | 'save'}`
  | MachineCommand['action'] | PartyAction
  | 'customer-invoice-create' | 'customer-payment-create' | 'customer-return-create' | PurchaseCommand['action'];
type Viewer = { id: string; label: string; grants: Action[] };
type Snapshot = AreaData & {
  orderDrafts?: OrderDraft[];
  machines: Machine[]; workOrders: WorkOrder[]; products: Record<string, string>;
  showProductionAlerts?: boolean;
  importedPartyCount?: number;
  archivedRawMaterials?: CatalogItem[];
  viewer: Viewer | null; rawAvailable: Record<string, number>; finishedStock: Record<string, FinishedStock>;
  stockOverview: StockBalances | null;
  customerOrders: CustomerOrder[] | null;
  receivables: AccountsData | null;
  catalog: CatalogItem[]; dashboardSales: DashboardSale[] | null;
  productMaterials: { product: string; material: string }[];
  productMetadata: Record<string, ProductMetadata>; canEditProduct: boolean; canReadProductionCost: boolean;
  nextProductCode?: string | null;
  nextRawMaterialNumber?: number | null;
  createdCatalogItemId?: string;
  productionMaterialCosts: Record<string, MaterialCost>;
  importedCosts: Record<string, ImportCost>;
  productAssemblyCosts?: Record<string, AssemblyCost>;
  purchaseStockReceipts: PurchaseStockReceipt[];
};
type OutputDraft = { good: number; scrap: number; scrapReason: string; goodPieceGrams: number; scrapGrams: number; lossGrams: number };

const dictionary: Readonly<Record<string, string>> = en;
const route = '/api/production-preview';
const movementActions = [
  { id: 'material-issue', label: 'صرف من المستودع' },
  { id: 'material-consume', label: 'تسجيل الاستهلاك' },
  { id: 'material-return', label: 'استلام المرتجع' },
] as const;
const errors: Record<string, string> = {
  'signed-out': 'اختاري حسابًا تجريبيًا من جديد.',
  'forbidden': 'الحساب الحالي ما عنده صلاحية لهالحركة.',
  'material-balance-changed': 'تغيّر رصيد المواد. راجعي الكمية الجديدة قبل الحفظ.',
  'material-warehouse-quantity': 'الكمية أكبر من المتاح في المستودع.',
  'material-order-quantity': 'الكمية أكبر من المتبقي على الأمر.',
  'material-not-assigned': 'المادة الخام غير مرتبطة بهذا الأمر. حدّثي البيانات وراجعي بطاقة المنتج.',
  'material-work-closed': 'أمر التشغيل مغلق.',
  'production-closed': 'أمر التشغيل مغلق.',
  'production-log-changed': 'تغيّر سجل الإنتاج. راجعي الكميات المحدثة قبل الحفظ.',
  'production-mass-changed': 'تغيّر الاستهلاك المسجّل. راجعي الفرق المحدث قبل الحفظ.',
  'production-mass-input': 'راجعي أوزان السليم والتالف والفاقد قبل الحفظ.',
  'production-output': 'الكمية السليمة أكبر من المتبقي من المستهدف.',
  'production-receipt-changed': 'تغيّر الاستلام المسجّل. راجعي الكمية الجاهزة وحاولي مرة أخرى.',
  'production-receipt-quantity': 'راجعي الكمية الجاهزة للاستلام والمتبقية على طلب العميل.',
  'production-mold-required': 'اختاري القالب المستخدم.',
  'production-mold-incompatible': 'القالب المختار غير متاح. اختاري قالبًا من القائمة المحدثة.',
  'production-target': 'الكمية أعلى من المتبقي للتخطيط على طلب العميل.',
  'production-slot': 'في أمر تشغيل مفتوح على نفس الآلة في هذا الشفت والتاريخ.',
  'production-component-stock': 'رصيد واحد أو أكثر من مكوّنات التجميع ما بكفّي. الاستلام ما تسجّل.',
  'order-closed': 'طلب العميل مغلق.',
  'order-not-ready': 'الطلب بانتظار استلام الكمية كاملة في المخزون.',
  'stock-changed': 'تغيّر رصيد المخزون. راجعي الكمية قبل التسليم.',
  'product-metadata-input': 'راجعي بيانات الصنف ودقة مبلغ التكلفة.',
  'product-raw-material-input': 'اختاري المواد الخام من دليل المواد المعتمدة.',
  'purchase-material-quantity': 'راجعي كمية المادة الخام ووزن الشوال إذا كانت الوحدة شوال.',
  'product-not-purchasable': 'هذا الصنف غير متاح في أوامر الشراء.',
  'product-metadata-changed': 'تغيّرت بيانات الصنف. راجعي القيم المحدثة قبل الحفظ.',
  'product-assembly-input': 'راجعي المكوّنات والكميات قبل الحفظ.',
  'product-assembly-changed': 'تغيّرت بطاقة الصنف. أغلقي تعديل المكوّنات وافتحيه من جديد لمراجعة البيانات المحدّثة.',
  'product-barcode-duplicate': 'الباركود مسجّل لصنف آخر.',
  'product-code-duplicate': 'رمز المنتج مسجّل لصنف آخر.',
  'raw-material-unit-in-use': 'المادة القديمة إلها حركات مسجّلة. اختاري وحدتها الأصلية أو سجّليها برمز جديد.',
  'product-archived': 'أعيدي إضافة هذا المنتج من واجهة المنتجات قبل استخدامه في حركة جديدة.',
  'product-photo-invalid': 'ملف الصورة غير صالح.',
  'duplicate-supplier': 'اسم المورد مسجّل مسبقًا.',
  'party-input': 'راجعي بيانات الاسم وحقول التواصل في النموذج أو الملف.',
  'party-archived': 'هذا السجل بالأرشيف. استعيديه قبل إنشاء معاملة جديدة.',
  'duplicate-customer': 'اسم العميل مسجّل مسبقًا.',
  'purchase-not-pending': 'أمر الشراء لم يعد بانتظار الاعتماد.',
  'purchase-not-approved': 'اعتمدي أمر الشراء قبل الاستلام.',
  'purchase-receipt-changed': 'تغيّرت كمية الاستلام. راجعي المتبقي.',
  'purchase-receipt-quantity': 'الكمية أعلى من المتبقي في أمر الشراء.',
  'purchase-import-required': 'تكلفة الشحن متاحة للأصناف المصنّفة كمستوردة.',
  'purchase-demo-material': 'اختاري مادة خام من دليل المصنع المعتمد.',
  'customer-invoice-delivery': 'سند التسليم غير موجود.',
  'customer-invoice-duplicate': 'سند التسليم مرتبط بفاتورة بيع بالفعل.',
  'company-invoice-details-input': 'راجعي عنوان الشركة ورقم التواصل قبل الحفظ.',
  'company-invoice-details-changed': 'تغيّرت بيانات الشركة. راجعي القيم المحدثة قبل الحفظ.',
  'machine-input': 'راجعي رمز الآلة والبيانات والقوالب قبل الحفظ.',
  'machine-service-input': 'راجعي اسم المنفّذ ووقت التنفيذ. وقت التنفيذ لازم يكون حالي أو سابق.',
  'machine-code-duplicate': 'رمز الآلة مسجّل مسبقًا.',
  'machine-changed': 'تغيّرت بيانات الآلة. افتحي بياناتها من جديد قبل الحفظ.',
  'machine-open-work': 'أغلقي أوامر التشغيل المفتوحة على الآلة قبل إيقافها.',
  'mold-already-archived': 'هذا القالب بالأرشيف. استعيديه من أرشيف القوالب قبل ربطه.',
  'mold-name-duplicate': 'اسم القالب مسجّل مسبقًا.',
  'mold-changed': 'اتغيّر اسم القالب. افتحي التعديل مرة ثانية لعرض الاسم الحالي.',
  'payment-invoice': 'فاتورة البيع غير موجودة.',
  'payment-changed': 'تغيّر رصيد الفاتورة. راجعي المبلغ المحدث قبل الحفظ.',
  'customer-return-ineligible': 'المرتجع النقدي متاح للفواتير المدفوعة بالكامل.',
  'customer-return-changed': 'تغيّرت الكمية المرتجعة. راجعي الفاتورة قبل الحفظ.',
  'customer-return-quantity': 'كمية المرتجع أكبر من الكمية المتاحة للإرجاع.',
  'customer-return-date': 'تاريخ المرتجع لازم يكون بتاريخ الفاتورة أو بعده.',
  'payment-over-balance': 'الدفعة أكبر من المبلغ المتبقي.',
  'customer-pending-cheque': 'الدفعة أعلى من المتاح بعد احتساب شيك التسليم المعلّق.',
  'customer-duplicate-delivery-cheque': 'رقم الشيك يطابق شيك التسليم المسجّل.',
  'payment-duplicate': 'مرجع الدفعة مسجّل مسبقًا.',
};

function grams(value: FormDataEntryValue | null): number {
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const kg = Number(value);
  const result = Math.round(kg * 1000);
  return Number.isSafeInteger(result) && result >= 0 && result / 1000 === kg ? result : NaN;
}

@Component({
  selector: 'hm-production-preview',
  imports: [StockPreview, OrdersPreview, ReceivablesPreview, FactoryOverview, WorkspaceAreas, PrintRecord, OrderDrafts],
  templateUrl: './production-preview.html',
  styles: `
    .production-preview .page-heading { margin-block-end: 1rem; }
    .production-preview .production-orders-heading { align-items: center; }
    .production-preview .partner-table-note { display: block; }
    .production-preview dialog dt, .production-preview dialog dd { margin-inline-start: 0; }
  `,
})
export class ProductionPreview implements OnInit, OnDestroy {
  readonly language = input.required<'ar' | 'en'>();
  readonly theme = input.required<'light' | 'dark'>();
  readonly languageChanged = output<void>();
  readonly themeChanged = output<void>();
  readonly section = input.required<PreviewSection>();
  readonly routeMachine = input('');
  readonly snapshot = signal<Snapshot | null>(null);
  readonly failed = signal(false);
  readonly machine = signal('');
  readonly shift = signal('all');
  readonly date = signal('');
  readonly moldFilter = signal('');
  readonly status = signal('all');
  private readonly viewedId = signal<number | null>(null);
  readonly viewed = computed(() => this.snapshot()?.workOrders.find((order) => order.id === this.viewedId()) ?? null);
  readonly viewer = computed(() => this.snapshot()?.viewer ?? null);
  readonly busy = signal(false);
  readonly notice = signal<{ text: string; error?: boolean } | null>(null);
  readonly draft = signal<OutputDraft | null>(null);
  readonly navigation = navigation;
  readonly title = computed(() => {
    if (this.section() === 'materials') return 'دليل المواد الخام';
    if (this.section() === 'machines') return 'إدارة الآلات والقوالب';
    if (this.section() === 'purchases') return 'المبيعات والمشتريات';
    return this.navigation.find(({ page }) => page === this.section())?.title ?? 'حسابات العملاء';
  });
  readonly activeNavigation = computed(() => {
    if (this.section() === 'receivables') return 'finance';
    if (this.section() === 'machines') return 'production';
    if (this.section() === 'purchases') return 'orders';
    return this.section() === 'materials' ? 'stock' : this.section();
  });
  readonly supplemental = computed(() => supplementalSections.find((page) => page === this.section()));
  readonly profiles = [
    { id: 'warehouse', label: 'موظف المستودع' }, { id: 'production', label: 'موظف الإنتاج' },
    { id: 'sales', label: 'موظف المبيعات والمشتريات' }, { id: 'accounting', label: 'موظف المحاسبة' },
    { id: 'supervisor', label: 'مشرف الشفت' },
    { id: 'production-partner', label: 'مدير الإنتاج' }, { id: 'administration-partner', label: 'المدير الإداري' },
  ];
  readonly shifts = { morning: 'الصباحي', evening: 'المسائي', night: 'الليلي' };
  readonly movementLabels = { issue: 'صرف من المستودع', consume: 'تسجيل الاستهلاك', return: 'استلام المرتجع' };
  private readonly request = new AbortController();

  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  readonly number = computed(() => new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 6 }));
  private readonly workDate = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeZone: 'UTC' }));
  private readonly timestamp = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));

  readonly scheduled = computed(() => {
    const shift = this.shift();
    const date = this.date();
    const mold = this.moldFilter();
    return (this.snapshot()?.workOrders ?? []).filter((work) =>
      (shift === 'all' || work.shift === shift) &&
      (!date || work.workDate === date) &&
      (!mold || work.moldId === Number(mold)));
  });
  readonly machines = computed(() => {
    const counts = new Map<string, number>();
    for (const work of this.scheduled()) {
      if (!work.closedAt) counts.set(work.machine, (counts.get(work.machine) ?? 0) + 1);
    }
    return (this.snapshot()?.machines ?? []).filter((item) => !item.archived)
      .map((item) => ({ ...item, open: counts.get(item.id) ?? 0 }));
  });
  readonly selectedMachine = computed(() => this.snapshot()?.machines.find(({ id }) => id === this.machine()));
  readonly planMachine = signal('');
  readonly planMold = signal('');
  readonly planOrder = signal('');
  readonly orderedMolds = computed(() => [...(this.snapshot()?.molds ?? [])].sort((first, second) => first.id - second.id));
  readonly planMolds = computed(() => this.orderedMolds().filter(({ archived }) => !archived));
  readonly plannableOrders = computed(() => {
    const snapshot = this.snapshot();
    const committed = new Map<number, number>();
    for (const work of snapshot?.workOrders ?? []) {
      committed.set(work.orderId, (committed.get(work.orderId) ?? 0) + (work.closedAt ? work.good : work.target) - work.received);
    }
    return (snapshot?.customerOrders ?? []).filter((order) => !order.delivered && !order.cancelled)
      .map((order) => ({ ...order, remaining: order.quantity - order.reserved - order.produced - (committed.get(order.id) ?? 0) }))
      .filter(({ remaining }) => remaining > 0);
  });
  readonly planningOrder = computed(() => this.plannableOrders().find(({ id }) => String(id) === this.planOrder()));
  readonly suggestedPlanMold = computed(() => {
    const order = this.planningOrder();
    const name = order && this.snapshot()?.productMetadata[order.product]?.molds?.trim().normalize('NFC').toLowerCase();
    return name ? this.planMolds().find((mold) => mold.name.normalize('NFC').toLowerCase() === name) : undefined;
  });
  readonly visible = computed(() => {
    const machine = this.machine();
    const status = this.status();
    return this.scheduled().filter((work) => (!machine || work.machine === machine)
      && (status !== 'open' || !work.closedAt)
      && (status !== 'receipt' || work.good > work.received));
  });
  readonly metrics = computed(() => {
    const totals = { target: 0, good: 0, scrap: 0, ready: 0 };
    for (const order of this.visible()) {
      totals.target += order.target;
      totals.good += order.good;
      totals.scrap += order.scrap;
      totals.ready += order.good - order.received;
    }
    return [
      ['المستهدف', totals.target], ['الإنتاج السليم', totals.good],
      ['التالف', totals.scrap], ['جاهز للاستلام', totals.ready],
    ] as const;
  });
  readonly massBalance = computed(() => {
    const order = this.viewed();
    if (!order?.massTracked) return null;
    const consumed = this.consumed(order);
    const previous = order.logs.reduce((sum, log) =>
      sum + (log.goodPieceGrams === null ? 0 : log.good * log.goodPieceGrams + (log.scrapGrams ?? 0) + (log.lossGrams ?? 0)), 0);
    const draft = this.draft();
    const included = draft && Number.isInteger(draft.good) && Number.isInteger(draft.scrap)
      && draft.good >= 0 && draft.good <= order.target - order.good && draft.scrap >= 0 && draft.scrap <= 1000000
      && draft.good + draft.scrap > 0
      && (!draft.good || draft.goodPieceGrams > 0) && (!draft.scrap || draft.scrapGrams > 0)
      && [draft.goodPieceGrams, draft.scrapGrams, draft.lossGrams].every((weight) => weight >= 0 && weight <= 1000000000)
      ? draft.good * draft.goodPieceGrams + draft.scrapGrams + draft.lossGrams : null;
    return { consumed, previous, included, difference: included === null ? null : consumed - previous - included,
      incompleteHistory: order.logs.some((log) => log.goodPieceGrams === null) };
  });

  constructor() {
    effect(() => {
      const code = this.routeMachine();
      const item = code && this.snapshot()?.machines.find((entry) => entry.id === code || entry.code === code);
      this.machine.set(item ? item.id : code);
    });
  }

  machineLabel(id: string): string {
    return this.snapshot()?.machines.find((item) => item.id === id)?.code || id;
  }

  workMoldLabel(order: WorkOrder): string {
    if (!order.moldName) return '—';
    return order.moldId == null ? order.moldName : `${this.number().format(order.moldId)} · ${order.moldName}`;
  }

  openPlan(dialog: HTMLDialogElement): void {
    if (!this.can('production-plan') || this.busy() || dialog.open) return;
    this.notice.set(null);
    const selected = this.selectedMachine();
    this.changePlanMachine(selected && !selected.archived ? selected.id : '');
    this.planMold.set('');
    this.planOrder.set('');
    dialog.showModal();
  }

  changePlanMachine(machine: string): void {
    this.planMachine.set(machine);
  }

  changePlanOrder(order: string): void {
    this.planOrder.set(order);
    const mold = this.suggestedPlanMold();
    this.planMold.set(mold ? String(mold.id) : '');
  }

  async savePlan(event: SubmitEvent, form: HTMLFormElement, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    if (!this.can('production-plan') || this.busy()) return;
    const order = this.planningOrder();
    const machine = this.machines().find(({ id }) => id === this.planMachine());
    const moldId = this.planMold() ? Number(this.planMold()) : null;
    const molds = this.planMolds();
    const fields = new FormData(form);
    const target = Number(fields.get('target'));
    if (!order || !machine || !Number.isSafeInteger(target) || target < 1 || target > order.remaining ||
        (moldId === null ? molds.length > 0 : !molds.some(({ id }) => id === moldId))) return;
    const saved = await this.command('production-plan', {
      orderId: order.id, machine: machine.id, moldId, target, shift: fields.get('shift'), workDate: fields.get('workDate'),
    }, 'تم حفظ أمر التشغيل.');
    if (saved) dialog.close();
  }

  ngOnInit(): void {
    void this.load();
  }

  ngOnDestroy(): void {
    this.request.abort();
  }

  async load(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    try {
      const response = await fetch(route, { signal: this.request.signal });
      if (!response.ok) throw new Error(String(response.status));
      this.snapshot.set(await response.json() as Snapshot);
    } catch {
      if (!this.request.signal.aborted) this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  t(text: string, values: Record<string, string> = {}): string {
    const copy = this.language() === 'en' ? dictionary[text] ?? text : text;
    return copy.replace(/\{(\w+)\}/g, (token, key: string) => values[key] ?? token);
  }

  product(id: string): string {
    return this.t(this.snapshot()?.products[id] ?? id);
  }

  dateLabel(date: string): string {
    return this.workDate().format(new Date(date));
  }

  timeLabel(timestamp: string): string {
    return this.timestamp().format(new Date(timestamp));
  }

  weight(grams: number): string {
    return this.t('{quantity} كغ', { quantity: this.number().format(grams / 1000) });
  }

  state(order: WorkOrder): { label: string; tone: string } {
    if (order.good > order.received) return { label: 'جاهز للاستلام', tone: 'accounting' };
    if (!order.closedAt) return { label: order.logs.length ? 'قيد التشغيل' : 'مجدول', tone: 'accounting' };
    return order.good === order.target ? { label: 'مكتمل', tone: 'reviewed' } : { label: 'مغلق', tone: 'neutral' };
  }

  selectMachine(id: string, heading: HTMLElement): void {
    this.machine.update((current) => current === id ? '' : id);
    requestAnimationFrame(() => heading.focus());
  }

  openOrder(order: WorkOrder, dialog: HTMLDialogElement): void {
    this.viewedId.set(order.id);
    this.draft.set(null);
    this.notice.set(null);
    dialog.showModal();
  }

  closeOrder(): void {
    this.viewedId.set(null);
    this.draft.set(null);
  }

  can(action: Action): boolean {
    return this.viewer()?.grants.includes(action) ?? false;
  }

  stockFor(product: string): FinishedStock | undefined {
    return this.snapshot()?.finishedStock?.[product];
  }

  materialActions(order: WorkOrder, material: Material) {
    return movementActions.filter(({ id }) => this.can(id) && (id !== 'material-issue' || (!order.closedAt && material.configured !== false)));
  }

  materialLimit(material: Material, action: string): number {
    return action === 'material-issue' ? this.snapshot()?.rawAvailable[material.material] ?? 0 : material.balance;
  }

  async selectProfile(profile: HTMLSelectElement): Promise<void> {
    if (this.busy()) return;
    const next = profile.value;
    const success = await this.send(`${route}/session`, next ? { profile: next } : null);
    if (!success) profile.value = this.viewer()?.id ?? '';
  }

  async saveMaterial(event: SubmitEvent, form: HTMLFormElement, order: WorkOrder, material: Material): Promise<void> {
    event.preventDefault();
    const data = new FormData(form);
    const action = this.materialActions(order, material).find((entry) => entry.id === data.get('kind'))?.id;
    const quantity = grams(data.get('kilograms'));
    if (!action || !quantity || quantity > this.materialLimit(material, action)) return;
    const saved = await this.command(action, {
      workOrderId: order.id, material: material.material, grams: quantity, expectedBalance: material.balance,
    });
    if (saved) (form.elements.namedItem('kilograms') as HTMLInputElement).value = '';
  }

  readDraft(form: HTMLFormElement): OutputDraft {
    const data = new FormData(form);
    const good = Number(data.get('good'));
    const scrap = Number(data.get('scrap'));
    return {
      good, scrap, scrapReason: String(data.get('scrapReason') ?? '').trim(),
      goodPieceGrams: good > 0 ? grams(data.get('goodPieceKg')) : 0,
      scrapGrams: scrap > 0 ? grams(data.get('scrapKg')) : 0,
      lossGrams: grams(data.get('lossKg')),
    };
  }

  readOutput(form: HTMLFormElement): void {
    this.draft.set(this.readDraft(form));
  }

  private consumed(order: WorkOrder): number {
    return order.materials.reduce((sum, material) => sum + material.consumed, 0);
  }

  differenceLabel(difference: number): string {
    if (difference === 0) return this.t('الفرق: صفر كغ');
    return this.t(difference > 0 ? 'الفرق: {weight} من الاستهلاك غير موثّقة بالأوزان.' : 'الفرق: الوزن الموثّق أعلى من الاستهلاك بـ {weight}.',
      { weight: this.weight(Math.abs(difference)) });
  }

  async saveOutput(event: SubmitEvent, form: HTMLFormElement, order: WorkOrder): Promise<void> {
    event.preventDefault();
    if (order.closedAt || !this.can('production-log')) return;
    const { good, scrap, scrapReason, goodPieceGrams, scrapGrams, lossGrams } = this.readDraft(form);
    if (good + scrap <= 0 || (scrap > 0 && !scrapReason)) {
      this.notice.set({ text: 'أدخلي كمية سليمة أو تالفة، وسبب التلف إن وُجد.', error: true });
      return;
    }
    if (order.massTracked && !Number.isFinite(goodPieceGrams + scrapGrams + lossGrams)) {
      this.notice.set({ text: 'راجعي أوزان السليم والتالف والفاقد قبل الحفظ.', error: true });
      return;
    }
    const saved = await this.command('production-log', {
      workOrderId: order.id, good, scrap, scrapReason, expectedGood: order.good, expectedScrap: order.scrap,
      ...(order.massTracked ? { goodPieceGrams, scrapGrams, lossGrams, expectedConsumed: this.consumed(order) } : {}),
    });
    if (saved) {
      form.reset();
      this.draft.set(null);
    }
  }

  async receiveFinished(event: SubmitEvent, quantityInput: HTMLInputElement, order: WorkOrder): Promise<void> {
    event.preventDefault();
    const quantity = quantityInput.valueAsNumber;
    if (!this.can('production-receive') || !Number.isSafeInteger(quantity) || quantity < 1 ||
        quantity > order.good - order.received) return;
    const saved = await this.command('production-receive', {
      workOrderId: order.id, quantity, expectedReceived: order.received,
    }, 'تم استلام المنتج الجاهز وتحديث رصيد المخزون.');
    if (saved) quantityInput.value = '';
  }

  saveDelivery(delivery: { orderId: number; shift: string }): void {
    if (!this.can('sale-record')) return;
    void this.command('sale-record', delivery, 'تم حفظ سند التسليم وتحديث رصيد المخزون.');
  }

  readonly currentDrafts = computed(() => (this.snapshot()?.orderDrafts ?? []).filter(d => d.kind === (this.section() === 'orders' ? 'sales' : 'purchase')));
  readonly saveOrderDraft = (kind: DraftKind, draft: DraftEdit): Promise<boolean> => this.command(`${kind}-draft-save`, draft, draft.send ? 'تم إرسال الطلب.' : 'تم تحديث المسودة.');

  readonly createCustomerOrder = (draft: CustomerOrderDraft, saveDraft = false): Promise<boolean> =>
    this.can('order-create') ? this.command(saveDraft ? 'sales-draft-create' : 'order-create', draft, saveDraft ? 'تم حفظ المسودة.' : 'تم حفظ طلب البيع.') : Promise.resolve(false);

  saveCustomerInvoice(invoice: InvoiceCommand): void {
    if (!this.can('customer-invoice-create')) return;
    void this.command('customer-invoice-create', invoice, 'تم حفظ فاتورة البيع وربطها بسند التسليم.');
  }

  saveCompanyInvoiceDetails(draft: CompanyInvoiceDraft): void {
    if (!this.can('company-invoice-details-save')) return;
    void this.command('company-invoice-details-save', draft, 'تم حفظ بيانات الشركة للفاتورة.');
  }

  readonly saveMachineCommand = (change: MachineCommand): Promise<boolean> => {
    if (!this.can(change.action)) return Promise.resolve(false);
    const messages: Record<MachineCommand['action'], string> = {
      'machine-save': 'تم تحديث دليل الآلات.',
      'machine-archive': 'تم تحديث دليل الآلات.',
      'machine-service-record': 'تم حفظ حركة الآلة.',
      'mold-create': 'تمت إضافة القالب.',
      'mold-rename': 'تم حفظ اسم القالب.',
      'mold-archive': 'تم تحديث أرشيف القوالب.',
    };
    return this.command(change.action, change.payload, messages[change.action]);
  };

  saveProductMetadata(payload: ProductMetadataDraft): void {
    if (!this.snapshot()?.canEditProduct) return;
    void this.send(`${route}/product`, payload, 'تم حفظ بيانات الصنف.');
  }

  readonly saveProductAssembly = (draft: AssemblyDraft): Promise<boolean> =>
    this.snapshot()?.canEditProduct
      ? this.send(`${route}/product/assembly`, draft, 'تم حفظ مكوّنات التجميع لهذا الصنف.')
      : Promise.resolve(false);

  readonly archiveCatalogProduct = (draft: ProductArchiveDraft): Promise<boolean> =>
    this.snapshot()?.canEditProduct
      ? this.send(`${route}/product/archive`, draft, 'تم حذف المنتج من القائمة.')
      : Promise.resolve(false);

  readonly setRawArchived = (productId: string, archived: boolean): Promise<boolean> =>
    this.snapshot()?.canEditProduct
      ? this.send(`${route}/product/archive`, { productId, archived }, archived ? 'تم نقل المادة الخام للأرشيف.' : 'تمت استعادة المادة الخام.')
      : Promise.resolve(false);

  readonly createCatalogItem = async (payload: CatalogItemDraft): Promise<string | null> => {
    if (!this.snapshot()?.canEditProduct ||
        !await this.send(`${route}/product/create`, payload, 'تمت إضافة الصنف للدليل.')) return null;
    return this.snapshot()?.createdCatalogItemId ?? null;
  };

  savePurchase(command: PurchaseCommand): void {
    if (!this.can(command.action)) return;
    void this.command(command.action, command.payload, 'تم حفظ حركة المشتريات.');
  }

  readonly createPurchaseOrder = (command: Extract<PurchaseCommand, { action: 'purchase-create' }>, saveDraft = false): Promise<boolean> =>
    this.can(command.action) ? this.command(saveDraft ? 'purchase-draft-create' : command.action, command.payload, saveDraft ? 'تم حفظ المسودة.' : 'تم حفظ حركة المشتريات.') : Promise.resolve(false);

  readonly createParty = async (action: PartyAction, draft: PartyDraft): Promise<boolean> => {
    const grant = action.endsWith('-archive') ? action : action.startsWith('customer-') ? 'customer-create' : 'supplier-create';
    if (!this.can(grant)) return false;
    const saved = await this.command(action, draft, 'تم حفظ بيانات العميل أو المورد.');
    if (saved && action.endsWith('-import')) {
      const count = this.snapshot()?.importedPartyCount ?? 0;
      this.notice.set({ text: this.t('تم استيراد {count} سجل جديد. تم تجاوز الأسماء الموجودة.', { count: this.number().format(count) }) });
    }
    return saved;
  };

  readonly createSalesCustomer = (name: string): Promise<boolean> => this.createParty('customer-create', { name });

  saveCustomerPayment(payment: PaymentCommand): void {
    if (!this.can('customer-payment-create')) return;
    void this.command('customer-payment-create', payment, 'تم تسجيل الدفعة وتحديث المتبقي على العميل.');
  }

  saveSalesReturn(salesReturn: SalesReturnCommand): void {
    if (!this.can('customer-return-create')) return;
    void this.command('customer-return-create', salesReturn, 'تم تسجيل المرتجع ورد المبلغ نقدًا وتحديث المخزون.');
  }

  private command(action: Action, payload: object, success = 'انحفظت الحركة على قاعدة Angular التجريبية.'): Promise<boolean> {
    return this.send(route, { requestId: crypto.randomUUID(), action, payload }, success);
  }

  private async send(endpoint: string, body: object | null, success?: string): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.notice.set(null);
    try {
      const response = await fetch(endpoint, body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { method: 'DELETE' });
      if (!response.ok) {
        const detail = await response.json() as { error: string; state?: Snapshot };
        if (detail.state) this.snapshot.set(detail.state);
        this.notice.set({ text: errors[detail.error] ?? 'تعذّر حفظ العملية. جرّبي مرة أخرى.', error: true });
        return false;
      }
      this.snapshot.set(await response.json() as Snapshot);
      if (success) this.notice.set({ text: success });
      return true;
    } catch {
      this.notice.set({ text: 'تعذّر الاتصال بقاعدة Angular التجريبية.', error: true });
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
