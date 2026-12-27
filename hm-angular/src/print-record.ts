import { Directive, input } from '@angular/core';

export async function printPaper(paper: HTMLElement, title: string): Promise<void> {
  if (document.querySelector('body > .sales-invoice-paper')) return;
  const originalTitle = document.title;
  const finish = () => {
    paper.remove();
    document.title = originalTitle;
  };
  document.body.append(paper);
  document.title = title;
  window.addEventListener('afterprint', finish, { once: true });
  try {
    await Promise.all([...paper.querySelectorAll('img')].map((image) => image.decode().catch(() => {})));
    window.print();
  } catch {
    window.removeEventListener('afterprint', finish);
    finish();
  }
}

@Directive({
  selector: 'button[hmPrintRecord]',
  host: { '(click)': 'print()', 'data-print-control': '' },
})
export class PrintRecord {
  readonly source = input.required<HTMLElement>({ alias: 'hmPrintRecord' });
  readonly printTitle = input.required<string>();
  readonly printReference = input('');

  print(): void {
    const source = this.source();
    const copy = source.cloneNode(true) as HTMLElement;
    for (const node of copy.querySelectorAll('form, button, input, select, textarea, script, dialog, [data-print-control], .access-feedback, .form-error, .production-filters, a.button')) {
      if (node.matches('button[data-print-text]')) node.replaceWith(document.createTextNode(node.textContent ?? ''));
      else node.remove();
    }
    const paper = document.createElement('article');
    paper.className = 'sales-invoice-paper operation-print-paper';
    paper.lang = document.documentElement.lang;
    paper.dir = document.documentElement.dir;
    const header = document.createElement('header');
    header.className = 'sales-invoice-header';
    const brand = document.createElement('img');
    brand.src = 'assets/hm-logo.png';
    brand.alt = 'H&M Group';
    brand.width = brand.height = 56;
    const title = document.createElement('h1');
    title.textContent = this.printTitle();
    const reference = document.createElement('bdi');
    reference.textContent = this.printReference();
    header.append(brand, title, reference);
    const body = document.createElement(copy.tagName === 'LI' ? 'ul' : 'div');
    if (copy.tagName === 'LI') body.append(copy);
    else body.append(...copy.childNodes);
    paper.append(header, body);
    void printPaper(paper, this.printReference() || this.printTitle());
  }
}
