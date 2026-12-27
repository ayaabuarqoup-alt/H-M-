export const navigation = [
  { page: 'dashboard', title: 'لوحة التحكم', icon: '▦' },
  { page: 'production', title: 'الإنتاج والشفتات', icon: '▥' },
  { page: 'orders', title: 'المبيعات والمشتريات', icon: '▤' },
  { page: 'stock', title: 'المستودعات', icon: '◈' },
  { page: 'finance', title: 'المحاسبة والمالية', icon: '◇' },
  { page: 'parties', title: 'العملاء والموردون', icon: '◎' },
  { page: 'products', title: 'المنتجات', icon: '⬡' },
  { page: 'reports', title: 'التقارير', icon: '▧' },
  { page: 'assistant', title: 'المساعد الذكي', icon: '✦' },
  { page: 'users', title: 'المستخدمون والرقابة', icon: '♙' },
  { page: 'settings', title: 'الإعدادات', icon: '⚙' },
] as const;

export const supplementalSections = ['purchases', 'finance', 'parties', 'reports', 'assistant', 'users', 'settings', 'machines'] as const;
export type SupplementalSection = typeof supplementalSections[number];
export type WorkspaceSection = typeof navigation[number]['page'] | SupplementalSection | 'receivables' | 'materials';
