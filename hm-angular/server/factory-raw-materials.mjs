// Source: مواد خام.pdf, قائمة الأصناف. These are catalog definitions, not opening balances.
export const factoryRawMaterials = [
  ['M-11', 'مواد إسرائيلي QW 50', 'kg', 'كيلو'],
  ['M-K', 'مواد كوبو LyondellBasell PP 548', 'kg', 'كيلو'],
  ['M-K-IB', 'مواد كوبو LyondellBasell PP EP 546', 'kg', 'كيلو'],
  ['M-R', 'مواد سابك P 575', 'kg', 'كيلو'],
  ['M-R-1', 'مواد PP راندوم MNK10-57 (QW 80)', 'kg', 'كيلو'],
  ['S-C700', 'مواد سابك C700', 'kg', 'كيلو'],
  ['S-CR', 'مواد PP جرش', 'kg', 'كيلو'],
  ['S-HP', 'مواد PP Homopolymer', 'kg', 'كيلو'],
  ['S-QR', 'مواد سابك راندوم PP 6771', 'kg', 'كيلو'],
  ['T-F-B', 'مواد لبرج PP HE 125 MO', 'kg', 'كيلو'],
  ['T-J-1', 'مواد خام PP روسي', 'kg', 'كيلو'],
  ['T-J-2', 'مواد PP / SW 75', 'kg', 'كيلو'],
  ['T-R-P-10', 'بريفورم أبيض 38 غرام / 23.5', 'piece', 'وحدة'],
  ['T-R-P-11', 'بريفورم 60 غرام', 'piece', 'وحدة'],
  ['T-R-P-12', 'بريفورم المحول 13.27', 'piece', 'وحدة'],
  ['T-R-P-13', 'بريفورم المحول 26.7', 'piece', 'وحدة'],
  ['T-R-P-14', 'بريفورم المحول 10.50', 'piece', 'وحدة'],
  ['T-R-P-2', 'بريفورم للمرطبان 23 غرام / 89 مم', 'piece', 'قطعة'],
  ['T-R-P-4', 'بريفورم شفاف 35 غرام / 89 مم', 'piece', 'قطعة'],
  ['T-R-P-5', 'بريفورم للمرطبان 53 غرام / 89 مم', 'piece', 'قطعة'],
  ['T-R-P-6', 'بريفورم 31 غرام', 'piece', 'انبول'],
  ['T-R-P-7', 'بريفورم أبيض 39 غرام', 'piece', 'وحدة'],
  ['T-R-P-8', 'بريفورم شفاف بيتكور 40 غرام', 'piece', 'وحدة'],
  ['T-R-P-9', 'بريفورم شفاف بيتكور 25 غرام', 'piece', 'وحدة'],
  ['T-R-P-E-1', 'بريفورم دلتا النيل 14.5 غرام', 'piece', 'قطعة'],
  ['T-R-P-E-2', 'بريفورم دلتا النيل 21.5 غرام', 'piece', 'قطعة'],
  ['T-R-P-E-3', 'بريفورم دلتا النيل 37.5 غرام', 'piece', 'قطعة'],
  ['T-R-P1', 'بريفورم شفاف 19 غرام', 'piece', 'قطعة'],
  ['T-R-P2', 'بريفورم أبيض 19 غرام', 'piece', 'قطعة'],
  ['T-R-P3', 'بريفورم 33 غرام', 'piece', 'قطعة'],
];

export function registerFactoryRawMaterials(db, insertProduct) {
  const insertCatalog = db.prepare('INSERT OR IGNORE INTO factory_raw_catalog (product_id, unit, source_unit) VALUES (?, ?, ?)');
  const catalogUnit = db.prepare('SELECT unit FROM factory_raw_catalog WHERE product_id = ?');
  const insertConversion = db.prepare('INSERT OR IGNORE INTO material_units (material_id, grams_per_purchase_unit) VALUES (?, 1000)');
  for (const [id, name, unit, sourceUnit] of factoryRawMaterials) {
    insertProduct.run(id, name, 0, 0, 'material', 'piece');
    insertCatalog.run(id, unit, sourceUnit);
    if (catalogUnit.get(id).unit === 'kg') insertConversion.run(id);
  }
}
