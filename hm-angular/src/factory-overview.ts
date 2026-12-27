import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, input, output, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import en from './factory.en.json';
import type { WorkOrder } from './production-preview';
import type { StockBalances } from './stock-preview';
import type { CustomerOrder } from './orders-preview';
import { currencies, currenciesWithDefault, currencyLabel, formatMoney, type Currency as CostCurrency } from './currency';
import { encodeProductImage, enhanceProductImage, isolateProduct, prepareProductImage, type ProductImage } from './product-image';
import type { Machine, Mold } from './workspace-areas';
import { maintenanceStatusLabels, weeklyMaintenanceDue, weeklyMaintenanceStatus } from './machine-maintenance';

export type CatalogItem = {
  id: string; name: string; kind: 'finished' | 'material' | 'packaging'; unit: string;
  sourceUnit: string | null; demo: boolean; materialNumber?: number | null; purchasable?: boolean | number;
};
export type CatalogItemDraft = { name: string } &
  (({ kind: 'finished'; code: string; origin: Origin; barcode?: string; machines: string[]; molds?: string; weightGrams: number | null; colour: string; colourName: string;
     contentWeightGrams: number | null;
     packUnit: string; packCount: number | null; rawMaterialIds: string[]; photo?: ProductImage;
     photoStyle: ProductPhotoStyle; assemblyComponents?: AssemblyComponent[] } & CapacityDraft & PricingDraft)
   | { kind: 'material'; unit: 'kg' | 'piece' });
export type DashboardSale = {
  id: number; orderId: number | null; product: string; quantity: number; total: number;
  currency: string; recordedAt: string; shift: string;
};
type Origin = 'manufactured' | 'imported';
type ProductPhotoStyle = 'catalog' | 'brand-navy' | 'brand-gold';
type CapacityUnit = 'ml' | 'l' | 'fl-oz' | 'na';
type CapacityDraft = { capacityUnit: CapacityUnit; capacityValue: number | null };
type ProductSpec = {
  code: string; origin: Origin | ''; capacityMl?: number | null;
  capacityUnit?: CapacityUnit | null; capacityValue?: number | null; weightGrams: number | null;
  contentWeightGrams: number | null;
  materialSpec: string; rawMaterialIds: string[]; packCount: number | null; machines: string[]; molds: string;
  salePrice: number | null; saleCurrency: CostCurrency;
  photoStyle?: ProductPhotoStyle;
};
export type ProductMetadata = {
  barcode: string | null; colour: string | null; colourName?: string | null; packUnit: string | null;
  productionCost?: number | null; costCurrency?: CostCurrency | null; version: number;
  hasPhoto?: number;
  assemblyComponents?: AssemblyComponent[];
} & Partial<ProductSpec>;
type AssemblyComponent = { componentId: string; quantityMicros: number };
export type AssemblyDraft = { productId: string; expectedVersion: number; components: AssemblyComponent[] };
export type ProductArchiveDraft = { productId: string; expectedVersion: number };
type AssemblyEditor = Omit<AssemblyDraft, 'components'> & { rows: { componentId: string; quantity: string }[] };
export type MaterialCost = { orderId: number; perPiece: number; currency: string };
export type ImportCost = { purchaseId: number; perPiece: number; currency: string };
export type AssemblyCost = {
  base: number | null; baseCurrency: string | null; perPiece: number | null; missing: boolean; mixed: boolean;
  components: (AssemblyComponent & { purchaseId: number | null; currency: string | null; perProduct: number | null })[];
};
export type PurchaseStockReceipt = { id: number; purchaseId: number; product: string; quantity: number; receivedAt: string };
export type ProductMetadataDraft = {
  productId: string; expectedVersion: number; barcode: string; colour: string; colourName: string; packUnit: string;
  productionCost: number | null; costCurrency: CostCurrency;
  spec: ProductSpec & { name: string; photo?: { type: string; bytes: string } | null };
};
type PricingDraft = { productionCost: number | null; costCurrency: CostCurrency; salePrice: number | null; saleCurrency: CostCurrency };

const dictionary: Readonly<Record<string, string>> = en;
const shifts = [
  { id: 'morning', label: 'الصباحي' }, { id: 'evening', label: 'المسائي' }, { id: 'night', label: 'الليلي' },
] as const;
type ProductTab = 'specs' | 'assembly' | 'production' | 'stock' | 'sales' | 'quality';
type CatalogSection = 'finished' | 'assembly' | 'materials';

function productionTotals(orders: WorkOrder[]) {
  return orders.reduce((totals, order) => ({
    good: totals.good + order.good,
    scrap: totals.scrap + order.scrap,
  }), { good: 0, scrap: 0 });
}

export function dayKey(timestamp: string): string {
  // The demo records include both local date-time strings and UTC timestamps.
  const date = new Date(timestamp);
  const local = new Date(date.valueOf() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

@Component({
  selector: 'hm-factory-overview',
  imports: [NgTemplateOutlet],
  templateUrl: './factory-overview.html',
})
export class FactoryOverview {
  readonly language = input.required<'ar' | 'en'>();
  readonly section = input.required<'dashboard' | 'products' | 'materials'>();
  readonly catalog = input.required<CatalogItem[]>();
  readonly productMaterials = input.required<{ product: string; material: string }[]>();
  readonly workOrders = input.required<WorkOrder[]>();
  readonly machines = input.required<Machine[]>();
  readonly maintenanceAlertRecords = input<{ machineId: string; performedAt: string }[]>([]);
  readonly showMaintenanceAlerts = input(false);
  readonly showProductionAlerts = input(false);
  readonly productionAlerts = signal<{
    id: number; workOrderId: number; shift: 'morning' | 'evening' | 'night'; workDate: string; machine: string;
    product: string; good: number; scrap: number; scrapReason: string | null; recordedAt: string; recordedBy: string;
  }[] | null>(null);
  readonly productionAlertError = signal(false);
  readonly productionAlertShifts = { morning: 'الصباحي', evening: 'المسائي', night: 'الليلي' } as const;
  private readonly maintenanceClock = signal(Date.now());
  readonly maintenanceStatusLabels = maintenanceStatusLabels;
  readonly maintenanceAlerts = computed(() => {
    const lastMaintenance = new Map<string, string>();
    for (const entry of this.maintenanceAlertRecords()) {
      if (!lastMaintenance.has(entry.machineId)) {
        lastMaintenance.set(entry.machineId, entry.performedAt);
      }
    }
    const now = this.maintenanceClock();
    return this.machines().flatMap((machine) => {
      const last = lastMaintenance.get(machine.id);
      if (machine.archived || !last) return [];
      const due = weeklyMaintenanceDue(last);
      return [{ id: machine.id, name: machine.code || machine.id, due, status: weeklyMaintenanceStatus(due, now) }];
    }).sort((a, b) => a.due.getTime() - b.due.getTime());
  });
  readonly molds = input<Mold[]>([]);
  readonly orderedMolds = computed(() => [...this.molds()].sort((first, second) => first.id - second.id));
  readonly hasActiveMolds = computed(() => this.molds().some(({ archived }) => !archived));

  isKnownMoldName(name: string): boolean {
    return this.molds().some((mold) => mold.name === name);
  }

  savedMoldLabel(name: string | null | undefined): string {
    if (!name) return this.t('غير مسجّلة');
    const key = name.trim().normalize('NFC').toLowerCase();
    const mold = this.molds().find((entry) => entry.name.normalize('NFC').toLowerCase() === key);
    return mold ? `${this.number().format(mold.id)} · ${mold.name}` : name;
  }
  readonly activeMachines = computed(() => this.machines().filter((item) => !item.archived));
  readonly sales = input.required<DashboardSale[] | null>();
  readonly stock = input.required<StockBalances | null>();
  readonly orders = input.required<CustomerOrder[] | null>();
  readonly metadata = input.required<Record<string, ProductMetadata>>();
  readonly canEditProduct = input.required<boolean>();
  readonly nextProductCode = input<string | null>(null);
  readonly nextRawMaterialNumber = input<number | null>(null);
  readonly canReadProductionCost = input.required<boolean>();
  readonly materialCosts = input.required<Record<string, MaterialCost>>();
  readonly importedCosts = input.required<Record<string, ImportCost>>();
  readonly assemblyCosts = input.required<Record<string, AssemblyCost>>();
  readonly purchaseStockReceipts = input.required<PurchaseStockReceipt[]>();
  readonly saving = input.required<boolean>();
  readonly saveAssembly = input.required<(draft: AssemblyDraft) => Promise<boolean>>();
  readonly archiveProduct = input.required<(draft: ProductArchiveDraft) => Promise<boolean>>();
  readonly setRawArchived = input.required<(id: string, archived: boolean) => Promise<boolean>>();
  readonly archivedRawMaterials = input<CatalogItem[]>([]);
  readonly editStarted = output<void>();
  readonly productSaved = output<ProductMetadataDraft>();
  readonly createCatalogItem = input.required<(draft: CatalogItemDraft) => Promise<string | null>>();
  readonly defaultCurrency = input<CostCurrency>('JOD');
  readonly currencies = computed(() => currenciesWithDefault(this.defaultCurrency()));
  readonly currencyLabel = currencyLabel;
  readonly packingMethods: readonly string[] = ['شوال', 'ربطة', 'كرتونة', 'طبلية (مشتاح)'];
  readonly capacityUnitLabels: Readonly<Record<CapacityUnit, string>> = {
    ml: 'ملليلتر', l: 'لتر', 'fl-oz': 'أونصة سائلة', na: 'غير منطبق (N/A)',
  };
  readonly capacityOptions: readonly CapacityUnit[] = ['ml', 'l', 'fl-oz', 'na'];
  readonly selectedCapacityUnit = signal<CapacityUnit>('ml');
  readonly showPackCount = signal(false);
  private readonly packCountInput = viewChild<ElementRef<HTMLInputElement>>('packCountInput');
  private readonly editingProduct = signal<string | null>(null);
  readonly editing = computed(() => this.editingProduct() === this.product()?.id);
  readonly costCurrency = signal<CostCurrency>('JOD');
  readonly saleCurrency = signal<CostCurrency>('JOD');
  readonly readingPhoto = signal(false);
  readonly newPhoto = signal<ProductImage | undefined>(undefined);
  readonly newPhotoPreview = computed(() => {
    const photo = this.newPhoto();
    return photo ? `data:${photo.type};base64,${photo.bytes}` : null;
  });
  readonly photoStyle = signal<ProductPhotoStyle>('catalog');
  readonly colourType = signal('');
  readonly colourName = signal('');
  readonly colourOptions = ['أبيض', 'أسود', 'أزرق', 'أحمر', 'أخضر', 'أصفر', 'برتقالي', 'رمادي', 'بنفسجي', 'بني'];
  readonly photoStyles = [
    { id: 'catalog', label: 'عرض الكتالوج' },
    { id: 'brand-navy', label: 'هوية الشركة الكحلية' },
    { id: 'brand-gold', label: 'هوية الشركة الذهبية' },
  ] as const;
  readonly backgroundRemoved = signal(false);
  readonly photoFeedback = signal('');
  private originalPhoto: ImageData | null = null;
  private isolatedPhoto: ImageData | null = null;
  readonly photoEnhanced = signal(false);
  readonly isolatingPhoto = signal(false);
  readonly editError = signal('');
  readonly originLabels = { manufactured: 'صنع المصنع', imported: 'مستورد' };

  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  readonly maintenanceDate = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));

  productionAlertTime(timestamp: string): string {
    return this.maintenanceDate().format(new Date(timestamp));
  }
  readonly number = computed(() => new Intl.NumberFormat(this.locale()));
  private readonly netWeightNumbers = computed(() => new Intl.NumberFormat(this.locale(), {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }));
  private readonly shortDate = computed(() => new Intl.DateTimeFormat(this.locale(), {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  }));
  readonly finished = computed(() => this.catalog().filter((item) => item.kind === 'finished' && !item.demo));
  readonly totals = computed(() => productionTotals(this.workOrders()));
  readonly quality = computed(() => this.yield(this.totals()));
  readonly stockUnits = computed(() => {
    const stock = this.stock();
    return stock ? this.finished().reduce((sum, item) => sum + (stock[item.id]?.onHand ?? 0), 0) : null;
  });
  readonly salesUnits = computed(() => this.sales()?.reduce((sum, sale) => sum + sale.quantity, 0) ?? null);
  readonly ready = computed(() => this.workOrders().reduce((sum, order) => sum + order.good - order.received, 0));
  readonly scrapReasons = computed(() => {
    const reasons = new Map<string, number>();
    for (const order of this.workOrders()) {
      for (const log of order.logs) {
        if (!log.scrap) continue;
        const reason = log.scrapReason ?? 'غير مسجّل';
        reasons.set(reason, (reasons.get(reason) ?? 0) + log.scrap);
      }
    }
    return [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3);
  });
  readonly machineCards = computed(() => {
    const outstanding = new Map<string, number>();
    for (const order of this.workOrders()) {
      if (!order.closedAt) outstanding.set(order.machine, (outstanding.get(order.machine) ?? 0) + 1);
    }
    return this.activeMachines().map((item) => ({ ...item, open: outstanding.get(item.id) ?? 0 }));
  });
  readonly shiftRows = computed(() => shifts.map((shift) => ({
    ...shift, ...productionTotals(this.workOrders().filter((order) => order.shift === shift.id)),
  })));
  readonly activity = computed(() => {
    const quantities = new Map<string, { good: number; sold: number }>();
    const valueFor = (day: string) => {
      const value = quantities.get(day) ?? { good: 0, sold: 0 };
      quantities.set(day, value);
      return value;
    };
    for (const order of this.workOrders()) {
      for (const log of order.logs) valueFor(dayKey(log.recordedAt)).good += log.good;
    }
    for (const sale of this.sales() ?? []) valueFor(dayKey(sale.recordedAt)).sold += sale.quantity;
    const last = [...quantities.keys()].sort().at(-1);
    if (!last) return [];
    const end = new Date(last + 'T00:00:00Z').getTime();
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(end - (6 - index) * 86_400_000).toISOString().slice(0, 10);
      return { day, ...(quantities.get(day) ?? { good: 0, sold: 0 }) };
    });
  });
  readonly scale = computed(() => Math.max(1, ...this.activity().map(({ good, sold }) => Math.max(good, sold))));

  readonly pickedProduct = signal('');
  private readonly injector = inject(Injector);
  private readonly detailHeading = viewChild<ElementRef<HTMLElement>>('detailHeading');
  private readonly galleryButton = viewChild<ElementRef<HTMLButtonElement>>('galleryButton');
  readonly catalogSection = signal<CatalogSection>('finished');
  readonly adding = signal(false);
  readonly creationError = signal('');
  readonly startingProductCode = signal('');
  readonly creationFormVersion = signal(0);
  readonly copiedProduct = signal<{ name: string; details: ProductMetadata | undefined } | null>(null);
  private readonly createProductName = viewChild<ElementRef<HTMLInputElement>>('createProductName');
  private readonly pendingCreation = signal<{ id: string; addAnother: boolean } | null>(null);
  private archiveDraft: ProductArchiveDraft | undefined;
  readonly rawMaterials = computed(() => this.catalog().filter((item) => item.kind === 'material')
    .sort((left, right) => (left.materialNumber ?? 0) - (right.materialNumber ?? 0) || left.id.localeCompare(right.id)));
  readonly selectableCardMaterials = computed(() => this.rawMaterials().filter(({ name }) => name.trim().toUpperCase() !== 'PP'));
  readonly showingRawArchive = signal(false);
  readonly rawArchiveCandidate = signal<CatalogItem | null>(null);
  readonly visibleRawMaterials = computed(() => this.showingRawArchive()
    ? [...this.archivedRawMaterials()].sort((a, b) => (a.materialNumber ?? 0) - (b.materialNumber ?? 0)) : this.rawMaterials());
  readonly selectedRawMaterialIds = signal<string[]>([]);
  readonly legacyMaterialDraft = signal<string[]>([]);
  readonly inlineMaterialError = signal('');
  private readonly rawMaterialsById = computed(() => new Map([...this.rawMaterials(), ...this.archivedRawMaterials()].map((item) => [item.id, item])));
  readonly availableCardMaterials = computed(() => {
    const chosen = new Set(this.selectedRawMaterialIds());
    return this.selectableCardMaterials().filter((item) => !chosen.has(item.id));
  });

  rawMaterialName(id: string): string {
    const item = this.rawMaterialsById().get(id);
    return item ? this.t(item.name) : id;
  }

  rawMaterialLabel(id: string): string {
    const item = this.rawMaterialsById().get(id);
    const number = item?.materialNumber;
    return number == null ? this.rawMaterialName(id) : `${this.number().format(number)} · ${this.rawMaterialName(id)}`;
  }

  selectCardMaterial(select: HTMLSelectElement): void {
    const id = select.value;
    if (id) this.selectedRawMaterialIds.update((ids) => [...ids, id]);
    select.value = '';
  }

  removeCardMaterial(id: string): void {
    this.selectedRawMaterialIds.update((ids) => ids.filter((material) => material !== id));
  }

  openRawArchive(item: CatalogItem, dialog: HTMLDialogElement): void {
    if (!this.canEditProduct() || this.saving() || dialog.open) return;
    this.editStarted.emit();
    this.rawArchiveCandidate.set(item);
    dialog.showModal();
  }

  async changeRawArchive(id: string, archived: boolean, dialog?: HTMLDialogElement): Promise<void> {
    if (!this.canEditProduct() || this.saving()) return;
    if (await this.setRawArchived()(id, archived)) dialog?.close();
  }

  removeLegacyMaterial(name: string): void {
    this.legacyMaterialDraft.update((values) => values.filter((value) => value !== name));
  }
  rawUnit(item: CatalogItem): string {
    return this.t(item.sourceUnit ?? (item.unit === 'kg' ? 'كغ' : 'قطعة'));
  }

  packingMethod(value: string | null | undefined): string {
    return value === 'مجتاح' ? 'طبلية (مشتاح)' : value ?? '';
  }

  selectedMaterials(spec: string | null | undefined): string[] {
    const materials = (spec ?? '').split('،').map((material) => material.trim()).filter(Boolean);
    return [...new Set(materials.map((material) => material === 'COPO F' ? 'COPO' : material))];
  }
  readonly originFilter = signal<Origin | 'all' | 'unspecified'>('all');
  readonly productSearch = signal('');
  private readonly requestedProductPage = signal(1);
  private readonly productsPerPage = 24;
  private readonly productCodeOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  readonly filteredCatalog = computed(() => {
    const filter = this.originFilter();
    const metadata = this.metadata();
    const query = this.productSearch().trim().toLocaleLowerCase();
    const kind = this.catalogSection() === 'assembly' ? 'packaging' : 'finished';
    const candidates = this.catalog().filter((item) => item.kind === kind && !item.demo);
    return candidates.filter(({ id, name }) => {
      const origin = metadata[id]?.origin;
      const matchesOrigin = filter === 'all' ||
        (filter === 'unspecified' ? !origin : origin === filter);
      return matchesOrigin && (!query ||
        [id, metadata[id]?.code ?? '', name, this.t(name)].some((value) => value.toLocaleLowerCase().includes(query)));
    }).sort((left, right) => this.productCodeOrder.compare(metadata[left.id]?.code || left.id, metadata[right.id]?.code || right.id)
      || left.id.localeCompare(right.id));
  });
  readonly productPageCount = computed(() => Math.max(1, Math.ceil(this.filteredCatalog().length / this.productsPerPage)));
  readonly productPage = computed(() => Math.min(this.requestedProductPage(), this.productPageCount()));
  readonly pageProducts = computed(() => {
    const from = (this.productPage() - 1) * this.productsPerPage;
    return this.filteredCatalog().slice(from, from + this.productsPerPage);
  });

  changeProductPage(offset: number): void {
    this.requestedProductPage.set(Math.max(1, Math.min(this.productPageCount(), this.productPage() + offset)));
  }
  readonly tab = signal<ProductTab>('specs');
  readonly tabs: readonly { id: ProductTab; label: string }[] = [
    { id: 'specs', label: 'البيانات الأساسية' }, { id: 'assembly', label: 'مكوّنات التجميع' },
    { id: 'production', label: 'تفاصيل الإنتاج' },
    { id: 'stock', label: 'حركة المخزون' }, { id: 'sales', label: 'المبيعات' }, { id: 'quality', label: 'الجودة' },
  ];
  readonly product = computed(() => this.catalogSection() === 'finished'
    ? this.filteredCatalog().find((item) => item.id === this.pickedProduct())
    : undefined);
  readonly productMetadata = computed(() => this.metadata()[this.product()?.id ?? '']);
  readonly assemblyEditor = signal<AssemblyEditor | null>(null);
  readonly selectedComponent = signal('');
  readonly componentSearch = signal('');
  readonly assemblyError = signal('');
  readonly assemblyParts = computed(() => new Map(this.catalog()
    .filter((item) => item.kind === 'packaging' && !item.demo).map((item) => [item.id, item])));
  readonly componentChoices = computed(() => {
    const selected = new Set(this.assemblyEditor()?.rows.map(({ componentId }) => componentId));
    const query = this.componentSearch().trim().toLocaleLowerCase();
    return [...this.assemblyParts().values()].filter(({ id, name }) => !selected.has(id) &&
      [id, name, this.t(name)].some((text) => text.toLocaleLowerCase().includes(query)));
  });
  private readonly assemblyNumbers = computed(() => new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 6 }));
  readonly productMaterialCost = computed(() => this.materialCosts()[this.product()?.id ?? '']);
  readonly productImportCost = computed(() => this.importedCosts()[this.product()?.id ?? '']);
  readonly productAssemblyCost = computed(() => this.assemblyCosts()[this.product()?.id ?? '']);
  private readonly costQuantityDraft = signal<{ productId: string; value: string } | null>(null);
  readonly assemblyCostQuantity = computed(() => {
    const productId = this.product()?.id;
    if (!productId) return '1';
    const draft = this.costQuantityDraft();
    if (draft?.productId === productId) return draft.value;
    const latest = this.workOrders().filter((order) => order.product === productId)
      .flatMap((order) => order.receipts)
      .reduce<WorkOrder['receipts'][number] | undefined>((previous, receipt) =>
        !previous || receipt.receivedAt > previous.receivedAt ||
          (receipt.receivedAt === previous.receivedAt && receipt.id > previous.id) ? receipt : previous, undefined);
    return String(latest?.quantity ?? 1);
  });
  private readonly assemblyQuantityForCosting = computed(() => {
    const quantity = Number(this.assemblyCostQuantity());
    return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 1_000_000 ? quantity : null;
  });
  readonly assemblyBatchCost = computed(() => {
    const perPiece = this.productAssemblyCost()?.perPiece;
    const quantity = this.assemblyQuantityForCosting();
    return perPiece != null && quantity !== null ? perPiece * quantity : null;
  });
  readonly assemblyProfit = computed(() => {
    const cost = this.productAssemblyCost();
    const price = this.productMetadata();
    if (cost?.perPiece == null || price?.salePrice == null || !cost.baseCurrency ||
        cost.baseCurrency !== price.saleCurrency) return null;
    const quantity = this.assemblyQuantityForCosting();
    const unit = price.salePrice - cost.perPiece;
    return { unit, revenue: quantity === null ? null : price.salePrice * quantity,
      batch: quantity === null ? null : unit * quantity };
  });

  changeAssemblyCostQuantity(value: string): void {
    const productId = this.product()?.id;
    if (productId) this.costQuantityDraft.set({ productId, value });
  }
  readonly productPhoto = computed(() => this.photoFor(this.product()?.id ?? ''));
  readonly productStock = computed(() => this.stock()?.[this.product()?.id ?? '']);
  readonly productOrders = computed(() => this.workOrders().filter((order) => order.product === this.product()?.id));
  readonly productSales = computed(() => this.sales()?.filter((sale) => sale.product === this.product()?.id) ?? null);
  readonly productTotals = computed(() => productionTotals(this.productOrders()));
  readonly productReceipts = computed(() => this.productOrders().flatMap((order) =>
    order.receipts.map((receipt) => ({ ...receipt, orderId: order.id }))).sort((a, b) => b.id - a.id));
  readonly productPurchases = computed(() => this.purchaseStockReceipts().filter((receipt) => receipt.product === this.product()?.id));
  readonly productInputs = computed(() => this.productMaterials().filter((link) => link.product === this.product()?.id)
    .map((link) => this.catalog().find((item) => item.id === link.material)?.name ?? link.material));

  constructor() {
    effect((onCleanup) => {
      this.productionAlerts.set(null);
      this.productionAlertError.set(false);
      if (this.section() !== 'dashboard' || !this.showProductionAlerts()) return;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const refresh = async () => {
        try {
          const response = await fetch('/api/production-preview/production-alerts', { signal: controller.signal });
          if (!response.ok) throw new Error(String(response.status));
          const entries = await response.json();
          if (!controller.signal.aborted) {
            this.productionAlerts.set(entries);
            this.productionAlertError.set(false);
          }
        } catch {
          if (!controller.signal.aborted) this.productionAlertError.set(true);
        } finally {
          if (!controller.signal.aborted) timer = setTimeout(refresh, 15_000);
        }
      };
      void refresh();
      onCleanup(() => { controller.abort(); clearTimeout(timer); });
    });
    effect((onCleanup) => {
      if (this.section() !== 'dashboard' || !this.showMaintenanceAlerts()) return;
      this.maintenanceClock.set(Date.now());
      const timer = setInterval(() => this.maintenanceClock.set(Date.now()), 60_000);
      onCleanup(() => clearInterval(timer));
    });
    effect(() => {
      const catalog = this.section() === 'materials' ? 'materials' : 'finished';
      untracked(() => this.changeCatalogSection(catalog));
    });
    effect(() => {
      const saved = this.pendingCreation();
      const item = saved && this.catalog().find((entry) => entry.id === saved.id);
      if (!saved || !item) return;
      this.pendingCreation.set(null);
      if (saved.addAnother) {
        this.resetCreationDraft();
        this.creationFormVersion.update((version) => version + 1);
        untracked(() => afterNextRender(() => this.createProductName()?.nativeElement.focus(), { injector: this.injector }));
        return;
      }
      this.adding.set(false);
      this.resetNewPhoto();
      this.copiedProduct.set(null);
      this.assemblyEditor.set(null);
      if (item.kind === 'finished') {
        this.originFilter.set('all');
        this.productSearch.set('');
        this.pickedProduct.set(item.id);
        this.tab.set('specs');
      }
    });
  }

  t(text: string): string {
    return this.language() === 'en' ? dictionary[text] ?? text : text;
  }

  amount(value: number | null): string {
    return value === null ? '—' : this.number().format(value);
  }

  machineLabel(id: string): string {
    return this.machines().find((item) => item.id === id)?.code || id;
  }

  formatNetWeightInput(input: HTMLInputElement): void {
    if (input.value && input.validity.valid) input.value = input.valueAsNumber.toFixed(2);
  }

  netWeightDisplay(value: number | null | undefined): string {
    return value == null ? '—' : `${this.netWeightNumbers().format(value)} غم (g)`;
  }

  money(value: number, currency: string, unit = false): string {
    return formatMoney(value, currency, this.locale(), unit);
  }

  photoFor(id: string): string | null {
    const details = this.metadata()[id];
    return details?.hasPhoto ? `/api/production-preview/photo?id=${encodeURIComponent(id)}&v=${details.version}` : null;
  }

  date(day: string): string {
    return this.shortDate().format(new Date(day));
  }

  registeredCapacity(name: string): number | null {
    const capacity = name.match(/(\d+(?:\.\d+)?)\s*لتر/u)?.[1];
    return capacity ? Math.round(Number(capacity) * 1000) : null;
  }

  capacityDisplay(details: ProductMetadata | undefined, name: string): string {
    const unit = details?.capacityUnit ?? 'ml';
    if (unit === 'na') return this.t(this.capacityUnitLabels.na);
    const value = details?.capacityValue ?? details?.capacityMl ?? this.registeredCapacity(name);
    return value === null ? '—' : `${this.amount(value)} ${this.t(this.capacityUnitLabels[unit])}`;
  }

  changeCapacityUnit(value: string): void {
    const unit = this.capacityOptions.find((option) => option === value);
    if (unit) this.selectedCapacityUnit.set(unit);
  }

  private capacityDraft(fields: FormData): CapacityDraft {
    const raw = fields.get('capacityValue');
    return { capacityUnit: this.selectedCapacityUnit(), capacityValue: raw ? Number(raw) : null };
  }

  yield(totals: { good: number; scrap: number }): number | null {
    return totals.good + totals.scrap ? 100 * totals.good / (totals.good + totals.scrap) : null;
  }

  percent(value: number | null): string {
    return value === null ? '—' : new Intl.NumberFormat(this.locale(), { style: 'percent', maximumFractionDigits: 1 }).format(value / 100);
  }

  changeProduct(id: string): void {
    if (this.pickedProduct() === id) return;
    this.costQuantityDraft.set(null);
    this.pickedProduct.set(id);
    this.assemblyEditor.set(null);
    this.tab.set('specs');
    this.stopEditing();
    afterNextRender(() => {
      const target = id ? this.detailHeading() : this.galleryButton();
      target?.nativeElement.focus();
    }, { injector: this.injector });
  }

  openArchiveDialog(dialog: HTMLDialogElement): void {
    const item = this.product();
    if (!item || !this.canEditProduct() || this.saving()) return;
    this.archiveDraft = { productId: item.id, expectedVersion: this.productMetadata()?.version ?? 0 };
    this.editStarted.emit();
    dialog.showModal();
  }

  async confirmArchive(dialog: HTMLDialogElement): Promise<void> {
    const draft = this.archiveDraft;
    if (!draft || !this.canEditProduct() || this.saving() || draft.productId !== this.product()?.id) return;
    const saved = await this.archiveProduct()(draft);
    if (dialog.open) dialog.close();
    if (!saved) return;
    this.pickedProduct.set('');
    this.archiveDraft = undefined;
    afterNextRender(() => this.galleryButton()?.nativeElement.focus(), { injector: this.injector });
  }

  changeOriginFilter(value: string): void {
    if (value !== 'all' && value !== 'unspecified' && value !== 'manufactured' && value !== 'imported') return;
    this.originFilter.set(value);
    this.requestedProductPage.set(1);
    this.assemblyEditor.set(null);
    this.tab.set('specs');
    this.stopEditing();
  }

  searchProducts(value: string): void {
    this.productSearch.set(value);
    this.requestedProductPage.set(1);
    this.assemblyEditor.set(null);
    this.tab.set('specs');
    this.stopEditing();
  }

  changeCatalogSection(section: CatalogSection): void {
    if (this.catalogSection() === section) return;
    this.catalogSection.set(section);
    this.assemblyEditor.set(null);
    this.originFilter.set('all');
    this.productSearch.set('');
    this.adding.set(false);
    this.pendingCreation.set(null);
    this.stopEditing();
  }

  beginAssemblyEdit(): void {
    const product = this.product();
    if (!product || !this.canEditProduct() || this.saving()) return;
    this.stopEditing();
    this.setAssemblyDraft(product.id, this.productMetadata());
  }

  private setAssemblyDraft(productId: string, details: ProductMetadata | undefined): void {
    this.assemblyEditor.set({
      productId, expectedVersion: details?.version ?? 0,
      rows: (details?.assemblyComponents ?? []).map(({ componentId, quantityMicros }) =>
        ({ componentId, quantity: String(quantityMicros / 1_000_000) })),
    });
    this.searchComponents('');
    this.assemblyError.set('');
  }

  searchComponents(value: string): void {
    this.componentSearch.set(value);
    this.selectedComponent.set('');
  }

  addComponent(): void {
    const componentId = this.selectedComponent();
    if (this.saving() || !this.componentChoices().some(({ id }) => id === componentId)) return;
    this.assemblyEditor.update((draft) => draft
      ? { ...draft, rows: [...draft.rows, { componentId, quantity: '1' }] } : draft);
    this.searchComponents('');
  }

  updateComponentQuantity(componentId: string, quantity: string): void {
    this.assemblyEditor.update((draft) => draft ? { ...draft, rows: draft.rows.map((row) =>
      row.componentId === componentId ? { componentId, quantity } : row) } : draft);
  }

  removeComponent(componentId: string): void {
    this.assemblyEditor.update((draft) => draft
      ? { ...draft, rows: draft.rows.filter((row) => row.componentId !== componentId) } : draft);
  }

  async submitAssembly(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const draft = this.assemblyEditor();
    if (!draft || draft.productId !== this.product()?.id || !this.canEditProduct() || this.saving()) return;
    const components = this.readAssemblyComponents(draft);
    if (components && await this.saveAssembly()({ productId: draft.productId, expectedVersion: draft.expectedVersion, components })) {
      this.assemblyEditor.set(null);
    }
  }

  private readAssemblyComponents(draft: AssemblyEditor): AssemblyComponent[] | null {
    this.assemblyError.set('');
    const components = draft.rows.map(({ componentId, quantity }) => {
      const value = Number(quantity);
      const micros = Math.round(value * 1_000_000);
      return { componentId, quantityMicros: micros / 1_000_000 === value ? micros : 0 };
    });
    if (components.some(({ quantityMicros }) => !Number.isSafeInteger(quantityMicros) ||
        quantityMicros < 1 || quantityMicros > 1_000_000_000_000)) {
      this.assemblyError.set('أدخلي كمية موجبة لكل مكوّن، حتى ست خانات عشرية.');
      return null;
    }
    return components;
  }

  assemblyQuantity(quantityMicros: number): string {
    return this.assemblyNumbers().format(quantityMicros / 1_000_000);
  }

  startAdding(): void {
    this.showingRawArchive.set(false);
    if (!this.canEditProduct()) return;
    this.stopEditing();
    this.assemblyEditor.set(null);
    this.pendingCreation.set(null);
    this.resetCreationDraft();
    this.adding.set(true);
  }

  private resetCreationDraft(): void {
    this.resetNewPhoto();
    this.copiedProduct.set(null);
    this.selectedRawMaterialIds.set([]);
    this.legacyMaterialDraft.set([]);
    this.assemblyEditor.set(null);
    this.photoStyle.set('catalog');
    this.costCurrency.set(this.defaultCurrency());
    this.saleCurrency.set(this.defaultCurrency());
    this.colourType.set('');
    this.colourName.set('');
    this.showPackCount.set(false);
    this.selectedCapacityUnit.set('ml');
    this.creationError.set('');
    this.startingProductCode.set(this.catalogSection() === 'finished' ? this.nextProductCode() ?? '' : '');
  }

  closeAdding(): void {
    this.adding.set(false);
    this.pendingCreation.set(null);
    this.resetNewPhoto();
    this.copiedProduct.set(null);
    this.assemblyEditor.set(null);
    this.editStarted.emit();
  }

  async copyProduct(): Promise<void> {
    const item = this.product();
    if (!item || !this.canEditProduct() || this.saving() || this.readingPhoto()) return;
    const details = this.productMetadata();
    const photoUrl = this.photoFor(item.id);
    this.startAdding();
    const source = { name: item.name, details };
    this.copiedProduct.set(source);
    this.selectedRawMaterialIds.set(details?.rawMaterialIds ?? []);
    this.applyProductDefaults(details);
    this.setAssemblyDraft(item.id, details);
    if (!photoUrl) return;

    this.readingPhoto.set(true);
    try {
      const response = await fetch(photoUrl);
      if (!response.ok) throw new Error('Photo unavailable');
      const image = await prepareProductImage(new File([await response.blob()], 'copied-photo'));
      if (!this.adding() || this.copiedProduct() !== source) return;
      this.originalPhoto = image;
      this.newPhoto.set(encodeProductImage(image));
    } catch {
      if (this.adding() && this.copiedProduct() === source) {
        this.photoFeedback.set('تعذّر نسخ صورة المنتج. اختاري صورة إذا بدك تضيفيها.');
      }
    } finally {
      this.readingPhoto.set(false);
    }
  }

  async createItem(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (!this.canEditProduct() || this.saving() || this.readingPhoto()) return;
    this.creationError.set('');
    const fields = new FormData(form);
    const code = String(fields.get('code') ?? '').trim();
    const name = String(fields.get('name') ?? '').trim();
    if (!name) return;
    let draft: CatalogItemDraft;
    if (this.catalogSection() === 'materials') {
      draft = this.rawMaterialDraft(fields, name);
    } else {
      if (!code) return;
      if (this.catalog().some((item) => this.matchesProductCode(item, code))) {
        this.creationError.set('رمز المنتج مسجّل لصنف آخر.');
        return;
      }
      const origin = fields.get('origin');
      if (origin !== 'manufactured' && origin !== 'imported') return;
      const pricing = this.pricingDraft(fields);
      if (!pricing) {
        this.creationError.set('راجعي قيمة السعر والتكلفة.');
        return;
      }
      const assembly = this.assemblyEditor();
      const components = assembly ? this.readAssemblyComponents(assembly) : undefined;
      if (components === null) return;
      draft = { code, name, kind: 'finished', origin,
        barcode: String(fields.get('barcode') ?? '').trim(),
        machines: fields.getAll('machines').map(String), molds: String(fields.get('molds') ?? ''), packUnit: String(fields.get('packUnit') ?? ''),
        ...this.colourDraft(fields),
        rawMaterialIds: this.selectedRawMaterialIds(),
        packCount: fields.get('packCount') ? Number(fields.get('packCount')) : null,
        ...this.capacityDraft(fields),
        weightGrams: fields.get('weightGrams') ? Number(fields.get('weightGrams')) : null,
        contentWeightGrams: fields.get('contentWeightGrams') ? Number(fields.get('contentWeightGrams')) : null,
        photo: this.newPhoto(), photoStyle: this.photoStyle(), assemblyComponents: components, ...pricing };
    }
    const addAnother = draft.kind === 'finished' && event.submitter?.getAttribute('value') === 'add-another';
    const id = await this.createCatalogItem()(draft);
    if (id && form.isConnected) {
      this.pendingCreation.set({ id, addAnother });
    }
  }

  private rawMaterialDraft(fields: FormData, name: string): Extract<CatalogItemDraft, { kind: 'material' }> {
    return { name, kind: 'material', unit: fields.get('unit') === 'kg' ? 'kg' : 'piece' };
  }

  openInlineMaterial(dialog: HTMLDialogElement): void {
    if (!this.canEditProduct() || this.saving() || dialog.open) return;
    this.inlineMaterialError.set('');
    this.editStarted.emit();
    dialog.querySelector('form')?.reset();
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
  }

  async createInlineMaterial(event: SubmitEvent, form: HTMLFormElement, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    if (!this.canEditProduct() || this.saving() || !dialog.open) return;
    this.inlineMaterialError.set('');
    const fields = new FormData(form);
    const name = String(fields.get('name') ?? '').trim();
    if (!name || name.toUpperCase() === 'PP') {
      this.inlineMaterialError.set('أدخلي اسم المادة التفصيلي.');
      return;
    }
    const id = await this.createCatalogItem()(this.rawMaterialDraft(fields, name));
    if (id) {
      this.selectedRawMaterialIds.update((ids) => [...new Set([...ids, id])]);
      dialog.close();
    } else {
      this.inlineMaterialError.set('تعذّر إضافة المادة الخام. راجعي الاسم.');
    }
  }

  private matchesProductCode(item: CatalogItem, code: string): boolean {
    const normalized = code.toUpperCase();
    return item.id.toUpperCase() === normalized || this.metadata()[item.id]?.code?.toUpperCase() === normalized;
  }

  addPackCount(): void {
    this.showPackCount.set(true);
    afterNextRender(() => this.packCountInput()?.nativeElement.focus(), { injector: this.injector });
  }

  private resetNewPhoto(): void {
    this.originalPhoto = null;
    this.isolatedPhoto = null;
    this.newPhoto.set(undefined);
    this.backgroundRemoved.set(false);
    this.photoEnhanced.set(false);
    this.photoFeedback.set('');
  }

  removeSelectedPhoto(input: HTMLInputElement): void {
    if (this.saving() || this.readingPhoto()) return;
    input.value = '';
    this.resetNewPhoto();
    input.focus();
  }

  async loadNewPhoto(input: HTMLInputElement): Promise<void> {
    this.resetNewPhoto();
    const file = input.files?.[0];
    if (!file) return;
    this.readingPhoto.set(true);
    try {
      this.originalPhoto = await prepareProductImage(file);
      this.newPhoto.set(encodeProductImage(this.originalPhoto));
    } catch {
      this.resetNewPhoto();
      input.value = '';
      this.photoFeedback.set('تعذّرت تجهيز الصورة. اختاري صورة أخرى.');
    } finally {
      this.readingPhoto.set(false);
    }
  }

  async togglePhotoBackground(): Promise<void> {
    const original = this.originalPhoto;
    if (!original || this.saving() || this.readingPhoto()) return;
    this.photoFeedback.set('');
    const remove = !this.backgroundRemoved();
    this.isolatingPhoto.set(remove);
    this.readingPhoto.set(true);
    try {
      const cutout = remove ? this.isolatedPhoto ?? await isolateProduct(original) : null;
      if (this.originalPhoto !== original) return;
      if (cutout) this.isolatedPhoto = cutout;
      this.updatePhotoPreview(cutout ?? original, remove, this.photoEnhanced());
    } catch {
      this.photoFeedback.set('تعذّرت إزالة خلفية الصورة.');
    } finally {
      this.isolatingPhoto.set(false);
      this.readingPhoto.set(false);
    }
  }

  togglePhotoEnhancement(): void {
    const image = this.backgroundRemoved() ? this.isolatedPhoto : this.originalPhoto;
    if (!image) return;
    this.photoFeedback.set('');
    try {
      this.updatePhotoPreview(image, this.backgroundRemoved(), !this.photoEnhanced());
    } catch {
      this.photoFeedback.set('تعذّرت تجهيز الصورة. اختاري صورة أخرى.');
    }
  }

  private updatePhotoPreview(image: ImageData, isolated: boolean, enhanced: boolean): void {
    this.newPhoto.set(encodeProductImage(enhanced ? enhanceProductImage(image) : image, isolated));
    this.backgroundRemoved.set(isolated);
    this.photoEnhanced.set(enhanced);
  }

  displayColourName(value: string): string {
    return this.colourOptions.includes(value) ? this.t(value) : value;
  }

  private colourDraft(form: FormData): { colour: string; colourName: string } {
    const colour = String(form.get('colour') ?? '');
    const name = colour === 'ملون' ? String(form.get('colourName') ?? '').trim() : '';
    return { colour, colourName: this.colourOptions.find((option) =>
      this.t(option).toLocaleLowerCase() === name.toLocaleLowerCase()) ?? name };
  }

  changePhotoStyle(value: string): void {
    const matched = this.photoStyles.find(({ id }) => id === value);
    if (matched) this.photoStyle.set(matched.id);
  }

  beginEditing(): void {
    const item = this.product();
    if (!this.canEditProduct() || !item) return;
    this.resetNewPhoto();
    this.applyProductDefaults(this.productMetadata());
    this.selectedRawMaterialIds.set(this.productMetadata()?.rawMaterialIds ?? []);
    this.legacyMaterialDraft.set(this.selectedMaterials(this.productMetadata()?.materialSpec));
    this.editError.set('');
    this.editStarted.emit();
    this.editingProduct.set(item.id);
  }

  private applyProductDefaults(details: ProductMetadata | undefined): void {
    this.costCurrency.set(details?.costCurrency ?? this.defaultCurrency());
    this.saleCurrency.set(details?.saleCurrency ?? this.defaultCurrency());
    this.photoStyle.set(details?.photoStyle ?? 'catalog');
    const colour = details?.colour ?? '';
    this.colourType.set(colour && colour !== 'شفاف' ? 'ملون' : colour);
    const legacyName = colour === 'ملون' || colour === 'شفاف' ? '' : colour;
    this.colourName.set(this.displayColourName(details?.colourName ?? legacyName));
    this.showPackCount.set(details?.packCount != null);
    this.selectedCapacityUnit.set(details?.capacityUnit ?? 'ml');
  }

  stopEditing(): void {
    this.editingProduct.set(null);
    this.editStarted.emit();
  }

  changeCurrency(value: string, price = false): void {
    const currency = currencies.find((code) => code === value);
    if (currency) (price ? this.saleCurrency : this.costCurrency).set(currency);
  }

  private pricingDraft(fields: FormData): PricingDraft | null {
    const mills = (name: string, currency: CostCurrency) => {
      const input = String(fields.get(name) ?? '').trim();
      if (!input) return null;
      const value = Number(input);
      const result = Math.round(value * 1000);
      return result / 1000 === value && result >= 0 && result <= 1_000_000_000 &&
        (currency === 'JOD' || result % 10 === 0) ? result : NaN;
    };
    const costCurrency = this.costCurrency();
    const saleCurrency = this.saleCurrency();
    const productionCost = mills('productionCost', costCurrency);
    const salePrice = mills('salePrice', saleCurrency);
    return Number.isNaN(productionCost) || Number.isNaN(salePrice) ? null : { productionCost, costCurrency, salePrice, saleCurrency };
  }

  async saveProduct(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    const item = this.product();
    if (!item || !this.canEditProduct() || this.saving() || this.readingPhoto()) return;
    this.editError.set('');
    const formData = new FormData(form);
    const text = (name: string) => String(formData.get(name) ?? '').trim();
    const numeric = (name: string) => text(name) ? Number(text(name)) : null;
    const pricing = this.pricingDraft(formData);
    if (!pricing) {
      this.editError.set('راجعي قيمة السعر والتكلفة.');
      return;
    }
    const photo = this.newPhoto() ?? (formData.has('removePhoto') ? null : undefined);
    const expectedVersion = this.productMetadata()?.version ?? 0;
    const origin = text('origin');
    this.productSaved.emit({
      productId: item.id, expectedVersion, barcode: text('barcode'), ...this.colourDraft(formData),
      packUnit: text('packUnit'), productionCost: pricing.productionCost, costCurrency: pricing.costCurrency,
      spec: {
        name: text('name'), code: text('code'), origin: origin === 'manufactured' || origin === 'imported' ? origin : '',
        ...this.capacityDraft(formData), weightGrams: numeric('weightGrams'),
        contentWeightGrams: numeric('contentWeightGrams'),
        materialSpec: this.legacyMaterialDraft().join('، '), rawMaterialIds: this.selectedRawMaterialIds(),
        packCount: numeric('packCount'), machines: formData.getAll('machines').map(String), molds: text('molds'),
        salePrice: pricing.salePrice, saleCurrency: pricing.saleCurrency, photo, photoStyle: this.photoStyle(),
      },
    });
  }

  printProduct(): void {
    window.print();
  }
}
