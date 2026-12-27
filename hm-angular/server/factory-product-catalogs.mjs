import { readFileSync } from 'node:fs';

// Manufactured rows come from مصنع.pdf. The imported cup base comes from منتجات استيراد.pdf.
const assembly = JSON.parse(readFileSync(new URL('./factory-assembly-components.json', import.meta.url), 'utf8'));

export function removeImportedFinishedCatalog(db) {
  const imported = db.prepare('SELECT product_id AS id FROM factory_finished_catalog').all();
  if (!imported.length) return;

  const dependentTables = ['product_assembly_components', 'angular_product_metadata', 'angular_product_identity', 'factory_finished_catalog'];
  const removeDetails = dependentTables.map((table) => db.prepare(`DELETE FROM ${table} WHERE product_id = ?`));
  const removeProduct = db.prepare("DELETE FROM products WHERE id = ? AND kind = 'finished'");
  for (const { id } of imported) {
    for (const remove of removeDetails) remove.run(id);
    removeProduct.run(id);
  }
}

export function registerFactoryAssemblyCatalog(db, insertProduct) {
  const registered = db.prepare('SELECT 1 FROM factory_assembly_catalog WHERE product_id = ?');
  const insertUnit = db.prepare('INSERT INTO factory_assembly_catalog (product_id, source_unit) VALUES (?, ?)');
  const insertIdentity = db.prepare(`INSERT INTO angular_product_identity (product_id, code, origin, machines)
    VALUES (?, ?, ?, '[]')`);
  const insertMetadata = db.prepare('INSERT INTO angular_product_metadata (product_id, version) VALUES (?, 1)');
  const existingCode = db.prepare('SELECT id FROM products WHERE id = ? COLLATE NOCASE');

  for (const [origin, rows] of Object.entries(assembly)) {
    for (const [code, name, unit] of rows) {
      if (registered.get(code)) continue;
      if (existingCode.get(code)) throw new Error(`Factory product code already in use: ${code}`);
      insertProduct.run(code, name, 0, 0, 'packaging', 'piece');
      insertUnit.run(code, unit);
      insertIdentity.run(code, code, origin);
      insertMetadata.run(code);
    }
  }
}
