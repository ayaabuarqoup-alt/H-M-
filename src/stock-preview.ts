import { Component, computed, input, output, signal } from '@angular/core';
import en from './stock.en.json';
import type { WorkOrder } from './production-preview';
import { PrintRecord } from './print-record';

type StockBalance = { onHand: number; reserved: number; available: number; unit?: 'kg'; sourceUnit?: string | null; materialNumber?: number | null; threshold?: number; archived?: boolean };
export type StockBalances = Record<string, StockBalance>;

type StockActivity = {
  key: string;
  type: 'receipt' | 'assembly-issue' | 'issue' | 'consume' | 'return';
  order: number;
  quantity: number;
  recordedAt: string;
};

const dictionary: Readonly<Record<string, string>> = en;

@Component({
  selector: 'hm-stock-preview',
  templateUrl: './stock-preview.html',
  imports: [PrintRecord],
  styles: `
    .stock-preview h3 { margin-block: 0 .5rem; }
    .stock-code { display: block; margin-block-start: .2rem; }
  `,
})
export class StockPreview {
  readonly language = input.required<'ar' | 'en'>();
  readonly balances = input.required<StockBalances>();
  readonly products = input.required<Record<string, string>>();
  readonly workOrders = input.required<WorkOrder[]>();
  readonly refresh = output<void>();
  readonly selected = signal('');
  readonly stock = computed(() => Object.entries(this.balances()));
  readonly selectedBalance = computed(() => this.balances()[this.selected()]);
  readonly activityLabels = {
    receipt: 'استلام المنتج الجاهز', issue: 'صرف من المستودع', consume: 'تسجيل الاستهلاك', return: 'استلام المرتجع',
    'assembly-issue': 'خصم مكوّن تجميع',
  };

  private readonly locale = computed(() => this.language() === 'en' ? 'en-GB' : 'ar-JO');
  readonly materialNumbers = computed(() => new Intl.NumberFormat(this.locale()));
  private readonly numbers = computed(() => new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 6 }));
  private readonly dates = computed(() => new Intl.DateTimeFormat(this.locale(), { dateStyle: 'medium', timeStyle: 'short' }));
  readonly activity = computed(() => {
    const selected = this.selected();
    const records: StockActivity[] = [];
    for (const order of this.workOrders()) {
      for (const receipt of order.receipts) {
        if (order.product === selected) {
          records.push({ key: 'PR-' + receipt.id, type: 'receipt', order: order.id, quantity: receipt.quantity, recordedAt: receipt.receivedAt });
        }
        const issue = receipt.componentIssues?.find(({ componentId }) => componentId === selected);
        if (issue) {
          records.push({ key: 'PR-' + receipt.id, type: 'assembly-issue', order: order.id,
            quantity: issue.quantityMicros / 1000000, recordedAt: receipt.receivedAt });
        }
      }
      for (const material of order.materials) {
        if (material.material !== selected) continue;
        for (const movement of material.history) {
          records.push({
            key: 'material-' + movement.id, type: movement.kind, order: order.id,
            quantity: movement.grams / 1000, recordedAt: movement.recordedAt,
          });
        }
      }
    }
    return records.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  });

  t(text: string): string {
    return this.language() === 'en' ? dictionary[text] ?? text : text;
  }

  product(id: string): string {
    return this.t(this.products()[id] ?? id);
  }

  quantity(value: number, balance: StockBalance): string {
    return `${this.numbers().format(value)} ${this.t(balance.sourceUnit ?? (balance.unit === 'kg' ? 'كغ' : 'قطعة'))}`;
  }

  date(timestamp: string): string {
    return this.dates().format(new Date(timestamp));
  }

  openItem(id: string, dialog: HTMLDialogElement): void {
    this.selected.set(id);
    dialog.showModal();
  }
}
