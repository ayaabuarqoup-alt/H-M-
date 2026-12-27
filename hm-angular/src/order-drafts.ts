import { Component, input, signal } from '@angular/core';
import { currencyLabel, type Currency } from './currency';

export type DraftKind = 'sales' | 'purchase';
export type OrderDraft = { id: number; version: number; kind: DraftKind; product: string; customer?: string; supplierId?: number;
  quantity: number; quantityUnit?: 'kg' | 'bag'; total: number; currency: Currency };
export type DraftEdit = { id: number; version: number; quantity: number; total: number; send: boolean };

@Component({
  selector: 'hm-order-drafts',
  template: `
    <section class="panel"><h2>المسودات</h2>
      @for (draft of drafts(); track draft.id) {
        <article class="area-row" [attr.data-order-draft]="draft.id">
          <strong>{{ products()[draft.product] ?? draft.product }}</strong>
          <span>{{ draft.customer ?? supplierName(draft.supplierId) }}</span>
          <span>الكمية {{ draft.quantity }} @if (draft.quantityUnit) { {{ draft.quantityUnit === 'kg' ? 'كيلو' : 'شوال' }} }</span>
          <span>{{ draft.total / 1000 }} {{ currencyLabel(draft.currency) }}</span>
          @if (editing() === draft.id) {
            <form class="area-form fields" #form (submit)="update($event, draft, form)">
              <label>الكمية <input name="quantity" type="number" [min]="draft.quantityUnit === 'kg' ? 0.001 : 1"
                [step]="draft.quantityUnit === 'kg' ? 0.001 : 1" max="1000000" [value]="draft.quantity" required></label>
              <label>القيمة الإجمالية <input name="total" type="number" [min]="draft.currency === 'JOD' ? 0.001 : 0.01"
                [step]="draft.currency === 'JOD' ? 0.001 : 0.01" max="1000000" [value]="draft.total / 1000" required></label>
              <button class="button outline" type="submit" [disabled]="busy()">حفظ المسودة</button>
              <button class="button primary" type="submit" value="send" [disabled]="busy()">إرسال الطلب</button>
              <button class="button outline" type="button" (click)="editing.set(null)">إلغاء</button>
            </form>
          } @else { <button class="button outline" type="button" (click)="editing.set(draft.id)">تعديل المسودة</button> }
        </article>
      } @empty { <p>ما في مسودات محفوظة.</p> }
    </section>
  `,
})
export class OrderDrafts {
  readonly drafts = input.required<OrderDraft[]>();
  readonly products = input.required<Record<string, string>>();
  readonly suppliers = input<{ id: number; name: string }[]>([]);
  readonly busy = input.required<boolean>();
  readonly save = input.required<(kind: DraftKind, draft: DraftEdit) => Promise<boolean>>();
  readonly editing = signal<number | null>(null);
  readonly currencyLabel = currencyLabel;

  supplierName(id?: number): string { return this.suppliers().find(s => s.id === id)?.name ?? ''; }

  async update(event: SubmitEvent, draft: OrderDraft, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    if (this.busy() || !form.checkValidity()) return;
    const fields = new FormData(form);
    const send = (event.submitter as HTMLButtonElement | null)?.value === 'send';
    if (await this.save()(draft.kind, { id: draft.id, version: draft.version, quantity: Number(fields.get('quantity')),
      total: Math.round(Number(fields.get('total')) * 1000), send })) this.editing.set(null);
  }
}
