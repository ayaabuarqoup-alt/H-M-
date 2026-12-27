import { OperationError } from './server/operations.mjs';
import { decodeProductPhoto, productPhotoFiles } from './server/product-photos.mjs';

const saveAction = 'product-metadata-save';
const increments = { JOD: 1, USD: 10, ILS: 10 };
const finishedCode = /^[\p{L}\p{N}()._&/ -]+$/u;
const photoStyles = new Set(['catalog', 'brand-navy', 'brand-gold']);
const millilitersPerUnit = { ml: 1, l: 1000, 'fl-oz': 29.5735295625 };

export function canEditProduct(viewer) {
  return viewer?.views.includes('partners') ?? false;
}

export function canReadProductionCost(viewer) {
  return canEditProduct(viewer) || (viewer?.views.includes('receivables') ?? false);
}

function invalid() {
  throw new OperationError('product-metadata-input');
}

function optionalInteger(value, maximum, minimum = 1) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) invalid();
  return value;
}

function optionalAmount(value, currency) {
  optionalInteger(value, 1_000_000_000, 0);
  if (value !== null && (!Object.hasOwn(increments, currency) || value % increments[currency])) invalid();
  return value;
}

function netWeight(value) {
  if (value === null) return { grams: null, centigrams: null };
  if (!Number.isFinite(value) || value < 0.01 || value > 1_000_000) invalid();
  const centigrams = Math.round(value * 100);
  if (centigrams / 100 !== value) invalid();
  return { grams: Number.isInteger(value) ? value : null, centigrams };
}

function productCapacity(payload) {
  const { capacityUnit, capacityValue } = payload;
  if (capacityUnit === undefined) {
    return { ml: optionalInteger(payload.capacityMl ?? null, 10_000_000), unit: null, value: null };
  }
  if (capacityUnit === 'na') {
    if (capacityValue != null) invalid();
    return { ml: null, unit: 'na', value: null };
  }
  if (!Object.hasOwn(millilitersPerUnit, capacityUnit)) invalid();
  if (capacityValue === null) return { ml: null, unit: null, value: null };
  if (!Number.isFinite(capacityValue) || capacityValue <= 0 ||
      Math.round(capacityValue * 1000) / 1000 !== capacityValue) invalid();
  const converted = capacityValue * millilitersPerUnit[capacityUnit];
  if (converted > 10_000_000) invalid();
  return { ml: Math.round(converted), unit: capacityUnit, value: capacityValue };
}

function optionalText(value, limit) {
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new OperationError('product-metadata-input');
  }
  return value.trim() || null;
}

export function productMetadata(db, imageDirectory) {
  const photos = productPhotoFiles(db, imageDirectory);
  const select = db.prepare(`SELECT product_id AS product, barcode, colour, colour_name AS colourName, pack_unit AS packUnit,
    production_cost AS productionCost, cost_currency AS costCurrency, version FROM angular_product_metadata`);
  const product = db.prepare("SELECT id FROM products WHERE id = ? AND kind = 'finished'");
  const existingVersion = db.prepare('SELECT version FROM angular_product_metadata WHERE product_id = ?');
  const assemblyCatalog = db.prepare('SELECT product_id FROM factory_assembly_catalog').all().map(({ product_id }) => product_id);
  const assemblyIds = new Set(assemblyCatalog);
  const assemblyLinks = db.prepare(`SELECT product_id AS productId, component_id AS componentId, quantity_micros AS quantityMicros
    FROM product_assembly_components ORDER BY product_id, component_id`);
  const removeAssembly = db.prepare('DELETE FROM product_assembly_components WHERE product_id = ?');
  const insertAssembly = db.prepare(`INSERT INTO product_assembly_components (product_id, component_id, quantity_micros)
    VALUES (?, ?, ?)`);
  const rawMaterialLinks = db.prepare(`SELECT product_id AS productId, material_id AS materialId
    FROM angular_product_raw_materials ORDER BY product_id, material_id`);
  const assignedRawMaterials = db.prepare('SELECT material_id AS id FROM angular_product_raw_materials WHERE product_id = ?');
  const selectableRawMaterial = db.prepare(`SELECT 1 FROM factory_raw_catalog r JOIN products p ON p.id = r.product_id
    WHERE r.product_id = ? AND p.kind = 'material' AND p.archived = 0 AND UPPER(TRIM(p.name)) <> 'PP'`);
  const removeRawMaterials = db.prepare('DELETE FROM angular_product_raw_materials WHERE product_id = ?');
  const insertRawMaterial = db.prepare('INSERT INTO angular_product_raw_materials (product_id, material_id) VALUES (?, ?)');
  const clearLegacyMaterial = db.prepare('UPDATE angular_product_identity SET material_spec = NULL WHERE product_id = ?');
  const incrementVersion = db.prepare(`INSERT INTO angular_product_metadata (product_id, version) VALUES (?, 1)
    ON CONFLICT(product_id) DO UPDATE SET version = version + 1`);
  const barcodeOwner = db.prepare('SELECT product_id AS product FROM angular_product_metadata WHERE barcode = ? COLLATE NOCASE');
  const codeOwner = db.prepare('SELECT product_id AS product FROM angular_product_identity WHERE code = ? COLLATE NOCASE');
  const storedCode = db.prepare('SELECT code FROM angular_product_identity WHERE product_id = ?');
  const codes = db.prepare('SELECT id, kind, archived FROM products WHERE id = ? COLLATE NOCASE');
  const machines = db.prepare('SELECT machine_id AS id, archived FROM machine_catalog');
  const knownMachine = db.prepare('SELECT 1 FROM machine_catalog WHERE machine_id = ? AND archived = 0');
  const assignedMachines = db.prepare('SELECT machines FROM angular_product_identity WHERE product_id = ?');
  const changeArchivedStatus = db.prepare('UPDATE products SET archived = ? WHERE id = ?');
  const saveNewProductDetails = db.prepare(`INSERT INTO angular_product_metadata
    (product_id, pack_unit, colour, colour_name, production_cost, cost_currency, barcode, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(product_id) DO UPDATE SET pack_unit = excluded.pack_unit,
      colour = COALESCE(excluded.colour, angular_product_metadata.colour),
      colour_name = CASE WHEN excluded.colour IS NULL THEN angular_product_metadata.colour_name ELSE excluded.colour_name END,
      production_cost = COALESCE(excluded.production_cost, angular_product_metadata.production_cost),
      cost_currency = COALESCE(excluded.cost_currency, angular_product_metadata.cost_currency),
      barcode = COALESCE(excluded.barcode, angular_product_metadata.barcode),
      version = version + 1`);
  const saveNewProductIdentity = db.prepare(`INSERT INTO angular_product_identity
    (product_id, code, origin, capacity_ml, weight_grams, net_weight_centigrams, pack_count, machines, material_spec, molds, sale_price, sale_currency)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET code = excluded.code, origin = excluded.origin,
      capacity_ml = excluded.capacity_ml, weight_grams = excluded.weight_grams,
      net_weight_centigrams = excluded.net_weight_centigrams,
      pack_count = excluded.pack_count, machines = excluded.machines,
      material_spec = COALESCE(excluded.material_spec, angular_product_identity.material_spec),
      molds = COALESCE(excluded.molds, angular_product_identity.molds),
      sale_price = COALESCE(excluded.sale_price, angular_product_identity.sale_price),
      sale_currency = COALESCE(excluded.sale_currency, angular_product_identity.sale_currency)`);
  const rename = db.prepare('UPDATE products SET name = ? WHERE id = ?');
  const identities = db.prepare(`SELECT product_id AS product, code, origin, capacity_ml AS capacityMl,
    COALESCE(net_weight_centigrams / 100.0, weight_grams) AS weightGrams,
    content_weight_centigrams / 100.0 AS contentWeightGrams,
    capacity_unit AS capacityUnit, capacity_value AS capacityValue,
    material_spec AS materialSpec, pack_count AS packCount, machines, molds, sale_price AS salePrice,
    sale_currency AS saleCurrency, photo_style AS photoStyle, photo_name IS NOT NULL AS hasPhoto FROM angular_product_identity`);
  const saveIdentity = db.prepare(`INSERT INTO angular_product_identity
    (product_id, code, origin, capacity_ml, weight_grams, net_weight_centigrams, material_spec, pack_count, machines, molds, sale_price, sale_currency)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET code=excluded.code, origin=excluded.origin, capacity_ml=excluded.capacity_ml,
    weight_grams=excluded.weight_grams, net_weight_centigrams=excluded.net_weight_centigrams,
    material_spec=excluded.material_spec, pack_count=excluded.pack_count,
    machines=excluded.machines, molds=excluded.molds, sale_price=excluded.sale_price, sale_currency=excluded.sale_currency`);
  const savePhotoStyle = db.prepare('UPDATE angular_product_identity SET photo_style = ? WHERE product_id = ?');
  const saveCapacityUnit = db.prepare('UPDATE angular_product_identity SET capacity_unit = ?, capacity_value = ? WHERE product_id = ?');
  const saveContentWeight = db.prepare('UPDATE angular_product_identity SET content_weight_centigrams = ? WHERE product_id = ?');
  const insertProduct = db.prepare("INSERT INTO products (id, name, opening, threshold, kind, unit) VALUES (?, ?, 0, 0, ?, 'piece')");
  const insertRaw = db.prepare('INSERT INTO factory_raw_catalog (product_id, unit, source_unit, material_number) VALUES (?, ?, ?, ?)');
  const rawUnit = db.prepare('SELECT unit, material_number AS materialNumber FROM factory_raw_catalog WHERE product_id = ?');
  const updateRawUnit = db.prepare('UPDATE factory_raw_catalog SET unit = ?, source_unit = ? WHERE product_id = ?');
  const numberRawMaterial = db.prepare('UPDATE factory_raw_catalog SET material_number = ? WHERE product_id = ?');
  const nextRawNumber = db.prepare('SELECT COALESCE(MAX(material_number), 0) + 1 AS number FROM factory_raw_catalog');
  const insertConversion = db.prepare('INSERT OR IGNORE INTO material_units (material_id, grams_per_purchase_unit) VALUES (?, 1000)');
  const removeConversion = db.prepare('DELETE FROM material_units WHERE material_id = ?');
  const rawUnitInUse = db.prepare(`SELECT 1 FROM products WHERE id = ?1 AND opening <> 0
    UNION ALL SELECT 1 FROM purchase_orders WHERE product = ?1
    UNION ALL SELECT 1 FROM product_materials WHERE material_id = ?1
    UNION ALL SELECT 1 FROM work_material_movements WHERE material_id = ?1 LIMIT 1`);
  const savedColour = db.prepare("SELECT colour_name AS name FROM angular_product_metadata WHERE product_id = ? AND colour = 'ملون'");
  const upsert = db.prepare(`INSERT INTO angular_product_metadata
    (product_id, barcode, colour, colour_name, pack_unit, production_cost, cost_currency, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET barcode = excluded.barcode, colour = excluded.colour, pack_unit = excluded.pack_unit,
      colour_name = excluded.colour_name, production_cost = excluded.production_cost,
      cost_currency = excluded.cost_currency, version = excluded.version`);

  function snapshot(viewer) {
    const showCost = canReadProductionCost(viewer);
    const spec = new Map(identities.all().map(({ product, machines, ...item }) => [product, { ...item, machines: JSON.parse(machines) }]));
    const components = Object.groupBy(assemblyLinks.all(), ({ productId }) => productId);
    const rawMaterials = Object.groupBy(rawMaterialLinks.all(), ({ productId }) => productId);
    return Object.fromEntries(select.all().map(({ product, productionCost, costCurrency, ...item }) => {
      const fields = { ...item, ...spec.get(product) };
      if (components[product]) fields.assemblyComponents = components[product].map(({ componentId, quantityMicros }) => ({ componentId, quantityMicros }));
      if (rawMaterials[product]) fields.rawMaterialIds = rawMaterials[product].map(({ materialId }) => materialId);
      return [product, showCost ? { ...fields, productionCost, costCurrency } : fields];
    }));
  }

  function validateAssembly(components) {
    if (!Array.isArray(components) || components.length > assemblyIds.size) {
      throw new OperationError('product-assembly-input');
    }
    const used = new Set();
    for (const component of components) {
      const { componentId, quantityMicros } = component ?? {};
      if (!assemblyIds.has(componentId) || used.has(componentId) || !Number.isSafeInteger(quantityMicros) ||
          quantityMicros < 1 || quantityMicros > 1_000_000_000_000) {
        throw new OperationError('product-assembly-input');
      }
      used.add(componentId);
    }
    return components;
  }

  function replaceRawMaterials(productId, ids) {
    if (ids === undefined) return;
    const assigned = new Set(assignedRawMaterials.all(productId).map(({ id }) => id));
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
        ids.some((id) => typeof id !== 'string' || (!assigned.has(id) && !selectableRawMaterial.get(id)))) {
      throw new OperationError('product-raw-material-input');
    }
    removeRawMaterials.run(productId);
    for (const id of ids) insertRawMaterial.run(productId, id);
  }

  function replaceAssembly(productId, components) {
    removeAssembly.run(productId);
    for (const { componentId, quantityMicros } of components) insertAssembly.run(productId, componentId, quantityMicros);
  }

  function saveAssembly(payload) {
    const { productId, expectedVersion, components } = payload ?? {};
    if (typeof productId !== 'string' || !product.get(productId) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new OperationError('product-assembly-input');
    }
    validateAssembly(components);
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = existingVersion.get(productId)?.version ?? 0;
      if (expectedVersion !== version) throw new OperationError('product-assembly-changed', 409);
      replaceAssembly(productId, components);
      incrementVersion.run(productId);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  async function save(payload) {
    const { productId, expectedVersion, productionCost, costCurrency } = payload ?? {};
    if (typeof productId !== 'string' || !product.get(productId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new OperationError('product-metadata-input');
    }
    optionalAmount(productionCost, costCurrency);
    const barcode = optionalText(payload.barcode, 64);
    const colour = optionalText(payload.colour, 80);
    const packUnit = optionalText(payload.packUnit, 80);
    const spec = payload.spec;
    let identity;
    let image;
    if (spec !== undefined) {
      if (!spec || !Array.isArray(spec.machines) || new Set(spec.machines).size !== spec.machines.length) invalid();
      const assigned = JSON.parse(assignedMachines.get(productId)?.machines ?? '[]');
      const allowedMachines = new Set(machines.all().filter(({ id, archived }) => !archived || assigned.includes(id)).map(({ id }) => id));
      if (spec.machines.some((id) => !allowedMachines.has(id))) invalid();
      const name = optionalText(spec.name, 100);
      const code = optionalText(spec.code, 40);
      const origin = spec.origin || null;
      if (!name || (origin !== null && origin !== 'manufactured' && origin !== 'imported') ||
          (code && code !== storedCode.get(productId)?.code && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(code))) invalid();
      const price = optionalAmount(spec.salePrice, spec.saleCurrency);
      identity = { name, code, origin, price, currency: price === null ? null : spec.saleCurrency,
        capacity: productCapacity(spec), weight: netWeight(spec.weightGrams),
        contentWeight: spec.contentWeightGrams === undefined ? undefined : netWeight(spec.contentWeightGrams).centigrams,
        pack: optionalInteger(spec.packCount, 1_000_000), material: optionalText(spec.materialSpec, 100),
        machines: JSON.stringify(spec.machines), molds: optionalText(spec.molds, 160) };
      image = await decodeProductPhoto(spec.photo);
      if (spec.photoStyle !== undefined && !photoStyles.has(spec.photoStyle)) invalid();
    }
    let photoChange;
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = existingVersion.get(productId)?.version ?? 0;
      if (expectedVersion !== version) throw new OperationError('product-metadata-changed', 409);
      const owner = barcode && barcodeOwner.get(barcode);
      if (owner && owner.product !== productId) throw new OperationError('product-barcode-duplicate', 409);
      const colourName = colour === 'ملون' ? (payload.colourName === undefined
        ? savedColour.get(productId)?.name ?? null : optionalText(payload.colourName, 80)) : null;
      upsert.run(productId, barcode, colour, colourName, packUnit, productionCost, productionCost === null ? null : costCurrency, version + 1);
      if (identity) {
        const owner = identity.code && (codeOwner.get(identity.code)?.product ?? codes.get(identity.code)?.id);
        if (owner && owner !== productId) throw new OperationError('product-code-duplicate', 409);
        rename.run(identity.name, productId);
        saveIdentity.run(productId, identity.code, identity.origin, identity.capacity.ml, identity.weight.grams, identity.weight.centigrams, identity.material,
          identity.pack, identity.machines, identity.molds, identity.price, identity.currency);
        if (image !== undefined) photoChange = photos.replace(productId, image);
        saveCapacityUnit.run(identity.capacity.unit, identity.capacity.value, productId);
        if (identity.contentWeight !== undefined) saveContentWeight.run(identity.contentWeight, productId);
        replaceRawMaterials(productId, spec.rawMaterialIds);
        if (spec.photoStyle !== undefined) savePhotoStyle.run(spec.photoStyle, productId);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      photos.remove(photoChange?.next);
      throw error;
    }
    photos.remove(photoChange?.previous);
  }

  async function create(payload) {
    const name = optionalText(payload?.name, 100);
    const { kind, origin, unit } = payload ?? {};
    const automaticNumber = kind === 'material' && payload.code === undefined;
    const enteredCode = automaticNumber ? null : optionalText(payload?.code, 20);
    if (!name || (!enteredCode && !automaticNumber) ||
        (kind !== 'material' && kind !== 'finished') ||
        (kind === 'material' && ((!automaticNumber && !/^[A-Z0-9][A-Z0-9_.-]*$/i.test(enteredCode)) || (unit !== 'kg' && unit !== 'piece'))) ||
        (kind === 'finished' && (!finishedCode.test(enteredCode) || !/[\p{L}\p{N}]/u.test(enteredCode) ||
          (origin !== 'manufactured' && origin !== 'imported')))) invalid();
    const details = kind === 'finished' ? newFinishedDetails(payload) : null;
    const image = details ? await decodeProductPhoto(payload.photo) : undefined;
    let photoChange;
    let id;
    db.exec('BEGIN IMMEDIATE');
    try {
      const nextNumber = kind === 'material' ? nextRawNumber.get().number : undefined;
      const code = automaticNumber ? `@raw/${nextNumber}` : kind === 'material' ? enteredCode.toUpperCase() : enteredCode;
      const owner = codeOwner.get(code);
      const existing = codes.get(code) ?? (owner && codes.get(owner.product));
      const previousRaw = kind === 'material' && existing ? rawUnit.get(existing.id) : undefined;
      const reentering = existing?.archived === 1 && existing.kind === kind && (kind === 'finished' || Boolean(previousRaw));
      if ((existing && !reentering) || (owner && (!reentering || owner.product !== existing.id))) {
        throw new OperationError('product-code-duplicate', 409);
      }
      id = existing?.id ?? code;
      const barcodeMatch = details?.barcode && barcodeOwner.get(details.barcode);
      if (barcodeMatch && barcodeMatch.product !== id) throw new OperationError('product-barcode-duplicate', 409);
      if (reentering) {
        rename.run(name, id);
        changeArchivedStatus.run(0, id);
      } else {
        insertProduct.run(id, name, kind);
      }
      if (kind === 'material') {
        const sourceUnit = unit === 'kg' ? 'كيلو' : 'قطعة';
        if (!previousRaw) {
          insertRaw.run(id, unit, sourceUnit, nextNumber);
        } else if (previousRaw.unit !== unit) {
          if (rawUnitInUse.get(id)) throw new OperationError('raw-material-unit-in-use', 409);
          updateRawUnit.run(unit, sourceUnit, id);
          if (unit === 'piece') removeConversion.run(id);
        }
        if (previousRaw && previousRaw.materialNumber == null) numberRawMaterial.run(nextNumber, id);
        if (unit === 'kg') insertConversion.run(id);
      } else {
        saveNewProductDetails.run(id, details.packUnit, details.colour, details.colourName, details.productionCost, details.costCurrency, details.barcode);
        const displayedCode = reentering && owner?.product === id ? storedCode.get(id).code : id;
        saveNewProductIdentity.run(id, displayedCode, origin, details.capacity.ml, details.weight.grams, details.weight.centigrams,
          details.packCount, details.machines, details.materialSpec, details.molds, details.salePrice, details.saleCurrency);
        saveCapacityUnit.run(details.capacity.unit, details.capacity.value, id);
        if (details.contentWeight !== undefined) saveContentWeight.run(details.contentWeight, id);
        replaceRawMaterials(id, payload.rawMaterialIds);
        if (payload.rawMaterialIds !== undefined) clearLegacyMaterial.run(id);
        if (image) photoChange = photos.replace(id, image);
        savePhotoStyle.run(details.photoStyle, id);
        if (details.components !== undefined) replaceAssembly(id, details.components);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      photos.remove(photoChange?.next);
      throw error;
    }
    photos.remove(photoChange?.previous);
    return id;
  }

  function archive(payload) {
    const { productId, expectedVersion } = payload ?? {};
    if (typeof productId !== 'string' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) invalid();
    db.exec('BEGIN IMMEDIATE');
    try {
      const item = codes.get(productId);
      if (item?.kind !== 'finished') invalid();
      if (!item.archived) {
        const version = existingVersion.get(item.id)?.version ?? 0;
        if (version !== expectedVersion) throw new OperationError('product-metadata-changed', 409);
        changeArchivedStatus.run(1, item.id);
        incrementVersion.run(item.id);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function setRawArchived({ productId, archived } = {}) {
    if (typeof productId !== 'string' || typeof archived !== 'boolean' || rawUnit.get(productId)?.materialNumber == null) invalid();
    changeArchivedStatus.run(Number(archived), productId);
  }

  function newFinishedDetails(payload) {
    const machine = optionalText(payload.machine ?? '', 40);
    const machines = payload.machines ?? (machine ? [machine] : []);
    const photoStyle = payload.photoStyle ?? 'catalog';
    const colour = optionalText(payload.colour ?? '', 80);
    const productionCost = optionalAmount(payload.productionCost ?? null, payload.costCurrency);
    const salePrice = optionalAmount(payload.salePrice ?? null, payload.saleCurrency);
    if (!Array.isArray(machines) || new Set(machines).size !== machines.length ||
        machines.some((id) => typeof id !== 'string' || !knownMachine.get(id)) || !photoStyles.has(photoStyle) ||
        (colour && colour !== 'ملون' && colour !== 'شفاف')) invalid();
    return {
      colour,
      barcode: optionalText(payload.barcode ?? '', 64),
      productionCost,
      costCurrency: productionCost === null ? null : payload.costCurrency,
      salePrice,
      saleCurrency: salePrice === null ? null : payload.saleCurrency,
      colourName: colour === 'ملون' ? optionalText(payload.colourName ?? '', 80) : null,
      materialSpec: optionalText(payload.materialSpec ?? '', 100),
      packUnit: optionalText(payload.packUnit ?? '', 80),
      packCount: optionalInteger(payload.packCount ?? null, 1_000_000),
      capacity: productCapacity(payload),
      weight: netWeight(payload.weightGrams ?? null),
      contentWeight: payload.contentWeightGrams === undefined ? undefined : netWeight(payload.contentWeightGrams).centigrams,
      machines: JSON.stringify(machines),
      components: payload.assemblyComponents === undefined ? undefined : validateAssembly(payload.assemblyComponents),
      molds: optionalText(payload.molds ?? '', 160),
      photoStyle,
    };
  }

  return {
    saveAction, snapshot, save, saveAssembly, create, archive, setRawArchived, photo: photos.read, migratePhotos: photos.migrate,
    nextRawMaterialNumber: () => nextRawNumber.get().number,
  };
}
