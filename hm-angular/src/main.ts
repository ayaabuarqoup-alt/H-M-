import { NgTemplateOutlet } from '@angular/common';
import { Component, HostListener, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import english from './entry.en.json';
import { ProductionPreview } from './production-preview';
import { TemporaryAccounts } from './temporary-accounts';
import { navigation, type WorkspaceSection } from './workspace-sections';

type Page = 'welcome' | 'access' | 'register' | WorkspaceSection;
const pages: readonly Page[] = ['welcome', 'access', 'register', 'receivables', 'materials', 'machines', 'purchases', ...navigation.map(({ page }) => page)];
type Field = 'name' | 'email' | 'password' | 'confirm';
type Preferences = { language: 'ar' | 'en'; theme: 'light' | 'dark' };
type FieldErrors = Partial<Record<Field, string>>;

const preferenceKey = 'hm-interface-v1';
const shortPassword = 'استخدم ٨ أحرف على الأقل لكلمة المرور.';
const invalidLogin = 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
const dictionary: Readonly<Record<string, string>> = english;

function readPreferences(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}');
    return {
      language: stored?.language === 'en' ? 'en' : 'ar',
      theme: stored?.theme === 'dark' ? 'dark' : 'light',
    };
  } catch {
    return { language: 'ar', theme: 'light' };
  }
}

@Component({
  selector: 'hm-gateway',
  imports: [NgTemplateOutlet, ProductionPreview],
  templateUrl: './gateway.html',
})
class Gateway {
  readonly preferences = signal(readPreferences());
  readonly page = signal<Page>('welcome');
  readonly productionMachine = signal('');
  readonly busy = signal(false);
  readonly errors = signal<FieldErrors>({});
  readonly feedback = signal<{ text: string; kind: 'error' | 'success' } | null>(null);
  readonly email = signal('');
  readonly passwordVisible = signal(false);
  readonly confirmationVisible = signal(false);
  readonly toggle = (visible: boolean): boolean => !visible;
  private readonly accounts = new TemporaryAccounts();
  private revision = 0;

  constructor() {
    this.applyPreferences();
    this.followLocation();
  }

  @HostListener('window:hashchange')
  followLocation(): void {
    const [hash, machine] = location.hash.slice(1).split('/');
    this.productionMachine.set(hash === 'production' && /^[a-z0-9._-]{1,40}$/i.test(machine ?? '') ? machine : '');
    this.show(pages.find((page) => page === hash) ?? 'welcome');
  }

  t(text: string): string {
    return this.preferences().language === 'en' ? dictionary[text] ?? text : text;
  }

  changeLanguage(): void {
    this.preferences.update((value) => ({ ...value, language: value.language === 'ar' ? 'en' : 'ar' }));
    this.applyPreferences();
  }

  changeTheme(): void {
    this.preferences.update((value) => ({ ...value, theme: value.theme === 'light' ? 'dark' : 'light' }));
    this.applyPreferences();
  }

  private applyPreferences(): void {
    const { language, theme } = this.preferences();
    const root = document.documentElement;
    root.lang = language;
    root.dir = language === 'en' ? 'ltr' : 'rtl';
    root.dataset['theme'] = theme;
    document.title = this.t('H&M Group — منصة العمليات');
    try {
      localStorage.setItem(preferenceKey, JSON.stringify({ language, theme }));
    } catch {
      // Keep the current appearance available when browser storage is blocked.
    }
  }

  open(event: MouseEvent, page: Page): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.navigate(page);
  }

  private navigate(page: Page, keepFeedback = false): void {
    if (location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
    this.productionMachine.set('');
    this.show(page, keepFeedback);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#gateway h1')?.focus());
  }

  private show(page: Page, keepFeedback = false): void {
    this.revision += 1;
    this.page.set(page);
    this.errors.set({});
    this.busy.set(false);
    this.passwordVisible.set(false);
    this.confirmationVisible.set(false);
    document.querySelector<HTMLFormElement>('#access-form')?.reset();
    if (!keepFeedback) {
      this.feedback.set(null);
      this.email.set('');
    }
  }

  clearError(field: Field): void {
    this.errors.update((current) => ({
      ...current, [field]: undefined, ...(field === 'password' ? { confirm: undefined } : {}),
    }));
    if (this.feedback()?.kind === 'error') this.feedback.set(null);
  }

  private reportErrors(errors: FieldErrors): boolean {
    this.errors.set(errors);
    const first = Object.keys(errors)[0];
    if (first) document.getElementById(`auth-${first}`)?.focus();
    return Boolean(first);
  }

  async submit(event: SubmitEvent, form: HTMLFormElement, emailInput: HTMLInputElement): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.feedback.set(null);
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    const email = emailInput.value.trim().toLowerCase();
    const password = String(data.get('password') ?? '');
    const confirm = String(data.get('confirm') ?? '');
    const registering = this.page() === 'register';
    const errors: FieldErrors = {};
    if (registering && !name) errors.name = 'أدخل اسمك الكامل.';
    if (!email) errors.email = 'أدخل بريدك الإلكتروني.';
    else if (emailInput.validity.typeMismatch) errors.email = 'أدخل بريدًا إلكترونيًا صالحًا.';
    if (!password) errors.password = 'أدخل كلمة المرور.';
    else if (registering && password.length < 8) errors.password = shortPassword;
    if (registering && !confirm) errors.confirm = 'أعد إدخال كلمة المرور للتأكيد.';
    else if (registering && password !== confirm) errors.confirm = 'كلمتا المرور غير متطابقتين.';
    if (this.reportErrors(errors)) return;
    if (registering && this.accounts.has(email)) {
      this.reportErrors({ email: 'يوجد حساب بهذا البريد الإلكتروني.' });
      return;
    }

    const revision = this.revision;
    this.busy.set(true);
    try {
      if (registering) {
        const credential = await this.accounts.derive(password);
        if (revision !== this.revision) return;
        this.accounts.add(email, credential);
        this.email.set(email);
        this.feedback.set({ text: 'تم إنشاء حسابك. سجّل الدخول بكلمة المرور التي اخترتها.', kind: 'success' });
        this.navigate('access', true);
      } else {
        const valid = await this.accounts.matches(email, password);
        if (revision !== this.revision) return;
        if (valid) this.enterPreview();
        else this.feedback.set({ text: invalidLogin, kind: 'error' });
      }
    } catch {
      if (revision === this.revision) this.operationError();
    } finally {
      if (revision === this.revision) this.busy.set(false);
    }
  }

  enterPreview(): void {
    this.accounts.clear();
    this.navigate('dashboard');
  }

  private operationError(): void {
    this.feedback.set({ text: 'تعذّر إكمال العملية في هذا المتصفح.', kind: 'error' });
  }
}

bootstrapApplication(Gateway).catch((error: unknown) => console.error(error));
