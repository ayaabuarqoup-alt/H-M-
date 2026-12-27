import { Component, input, signal } from '@angular/core';

function searchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit <= '٩' ? 0x660 : 0x6f0)));
}

export class OrderFilters {
  readonly number = signal('');
  readonly party = signal('');
  readonly from = signal('');
  readonly to = signal('');
  readonly status = signal('');
  readonly followUp = signal(false);

  matches(reference: string, party: string, createdAt: string | undefined, status: string, followUp: boolean): boolean {
    const date = createdAt ? new Intl.DateTimeFormat('sv-SE').format(new Date(createdAt)) : '';
    return searchText(reference).includes(searchText(this.number())) && searchText(party).includes(searchText(this.party())) &&
      (!this.from() || date >= this.from()) && (!this.to() || (!!date && date <= this.to())) &&
      (!this.status() || status === this.status()) && (!this.followUp() || followUp);
  }

  reset(): void {
    this.number.set(''); this.party.set(''); this.from.set(''); this.to.set(''); this.status.set(''); this.followUp.set(false);
  }
}

@Component({
  selector: 'hm-order-filters',
  template: `
    @let f = filters();
    <div class="area-form fields" [attr.aria-label]="t()('بحث وفلاتر الطلبات')">
      <label>{{ t()('رقم الطلب') }}<input type="search" #number [value]="f.number()" (input)="f.number.set(number.value)"></label>
      <label>{{ t()(partyLabel()) }}<input type="search" #party [value]="f.party()" (input)="f.party.set(party.value)"></label>
      <label>{{ t()('من تاريخ الطلب') }}<input type="date" #from [value]="f.from()" (input)="f.from.set(from.value)"></label>
      <label>{{ t()('إلى تاريخ الطلب') }}<input type="date" #to [value]="f.to()" (input)="f.to.set(to.value)"></label>
      <label>{{ t()('الحالة') }}<select #status [value]="f.status()" (change)="f.status.set(status.value)">
        <option value="">{{ t()('كل الحالات') }}</option>
        @for (option of statuses(); track option) { <option [value]="option">{{ t()(option) }}</option> }
      </select></label>
      <label><input type="checkbox" #follow [checked]="f.followUp()" (change)="f.followUp.set(follow.checked)"> {{ t()('تحتاج متابعة فقط') }}</label>
      <button type="button" class="button outline" (click)="f.reset()">{{ t()('مسح الفلاتر') }}</button>
    </div>
  `,
})
export class OrderFilterBar {
  readonly filters = input.required<OrderFilters>();
  readonly statuses = input.required<string[]>();
  readonly partyLabel = input.required<string>();
  readonly t = input.required<(label: string) => string>();
}
