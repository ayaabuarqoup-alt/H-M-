import { Component, input, signal } from '@angular/core';

export type PartyKind = 'customer' | 'supplier';
export type PartyAction = `${PartyKind}-${'create' | 'update' | 'archive' | 'import'}`;
type Contact = { name: string; phone: string; email: string; address: string; notes: string };
export type Party = Contact & { id: number; archived: boolean };
export type PartyDraft = Partial<Contact> & { id?: number; archived?: boolean; rows?: Contact[] };

const emptyContact: Contact = { name: '', phone: '', email: '', address: '', notes: '' };

@Component({
  selector: 'hm-party-directory',
  templateUrl: './party-directory.html',
  styles: [`
    .record { display: grid; gap: .5rem; }
    .contact-data { display: flex; flex-wrap: wrap; gap: .35rem 1rem; white-space: pre-line; overflow-wrap: anywhere; }
  `],
})
export class PartyDirectory {
  readonly kind = input.required<PartyKind>();
  readonly records = input.required<Party[]>();
  readonly editable = input.required<boolean>();
  readonly canArchive = input.required<boolean>();
  readonly busy = input.required<boolean>();
  readonly save = input.required<(action: PartyAction, draft: PartyDraft) => Promise<boolean>>();
  readonly translate = input.required<(text: string) => string>();
  readonly archived = signal(false);
  readonly editor = signal<Party | 'new' | null>(null);
  readonly editorError = signal(false);
  readonly archiveCandidate = signal<Party | null>(null);

  t(text: string): string { return this.translate()(text); }

  openEditor(draft: Party | 'new', dialog: HTMLDialogElement): void {
    if (!this.editable() || this.busy() || dialog.open) return;
    this.editorError.set(false);
    this.editor.set(draft);
    dialog.showModal();
  }

  async saveContact(event: SubmitEvent, form: HTMLFormElement, dialog: HTMLDialogElement): Promise<void> {
    event.preventDefault();
    const editor = this.editor();
    if (!this.editable() || this.busy() || !editor) return;
    const data = new FormData(form);
    const details = Object.fromEntries(Object.keys(emptyContact).map((key) => [key, String(data.get(key) ?? '').trim()])) as Contact;
    const saved = await this.save()(editor === 'new' ? `${this.kind()}-create` : `${this.kind()}-update`,
      editor === 'new' ? details : { ...details, id: editor.id });
    if (saved) { dialog.close(); this.archived.set(editor === 'new' ? false : editor.archived); }
    else this.editorError.set(true);
  }

  async setArchive(record: Party, archived: boolean, dialog?: HTMLDialogElement): Promise<void> {
    if (this.canArchive() && !this.busy() && await this.save()(`${this.kind()}-archive`, { id: record.id, archived })) dialog?.close();
  }
}
