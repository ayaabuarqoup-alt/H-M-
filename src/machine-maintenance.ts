export const maintenanceStatusLabels = {
  upcoming: 'صيانة مجدولة',
  soon: 'الصيانة قريبة',
  overdue: 'الصيانة متأخرة',
} as const;

export function weeklyMaintenanceDue(performedAt: string): Date {
  const due = new Date(performedAt);
  due.setDate(due.getDate() + 7);
  return due;
}

export function weeklyMaintenanceStatus(due: Date, now: number): keyof typeof maintenanceStatusLabels {
  const remaining = due.getTime() - now;
  if (remaining <= 0) return 'overdue';
  return remaining <= 48 * 60 * 60 * 1000 ? 'soon' : 'upcoming';
}
