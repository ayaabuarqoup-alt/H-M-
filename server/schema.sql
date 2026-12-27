PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS order_drafts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('sales','purchase')),
  owner TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS purchase_order_archives (
  purchase_id INTEGER PRIMARY KEY REFERENCES purchase_orders(id)
) STRICT;

CREATE VIEW IF NOT EXISTS purchasable_catalog AS
  SELECT p.id FROM products p LEFT JOIN angular_product_identity identity ON identity.product_id = p.id
  WHERE p.archived = 0 AND (p.kind IN ('material','packaging') OR identity.origin = 'imported');

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  opening INTEGER NOT NULL CHECK (opening >= 0),
  threshold INTEGER NOT NULL CHECK (threshold >= 0),
  kind TEXT NOT NULL DEFAULT 'finished' CHECK (kind IN ('finished', 'material', 'packaging')),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  unit TEXT NOT NULL DEFAULT 'piece' CHECK (unit IN ('piece', 'bag'))
) STRICT;

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  product TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  total INTEGER NOT NULL CHECK (total > 0),
  currency TEXT NOT NULL CHECK (currency IN ('JOD', 'USD', 'ILS')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'cancelled')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  approved_at TEXT,
  approved_by TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received_at TEXT NOT NULL,
  received_by TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS purchase_shipping (
  purchase_id INTEGER PRIMARY KEY REFERENCES purchase_orders(id),
  amount INTEGER NOT NULL CHECK (amount >= 0)
) STRICT;

CREATE TABLE IF NOT EXISTS purchase_material_quantities (
  purchase_id INTEGER PRIMARY KEY REFERENCES purchase_orders(id),
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'bag')),
  grams_per_stored_unit INTEGER NOT NULL CHECK (grams_per_stored_unit BETWEEN 1 AND 1000000),
  CHECK (unit <> 'kg' OR grams_per_stored_unit = 1)
) STRICT;

CREATE TABLE IF NOT EXISTS factory_raw_catalog (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'piece')),
  source_unit TEXT NOT NULL,
  material_number INTEGER CHECK (material_number > 0)
) STRICT;

CREATE TABLE IF NOT EXISTS angular_product_raw_materials (
  product_id TEXT NOT NULL REFERENCES products(id),
  material_id TEXT NOT NULL REFERENCES factory_raw_catalog(product_id),
  PRIMARY KEY (product_id, material_id)
) STRICT;

CREATE TABLE IF NOT EXISTS factory_finished_catalog (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  source_unit TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS factory_assembly_catalog (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  source_unit TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS product_assembly_components (
  product_id TEXT NOT NULL REFERENCES products(id),
  component_id TEXT NOT NULL REFERENCES factory_assembly_catalog(product_id),
  quantity_micros INTEGER NOT NULL CHECK (quantity_micros BETWEEN 1 AND 1000000000000),
  PRIMARY KEY (product_id, component_id)
) STRICT;

CREATE TABLE IF NOT EXISTS angular_product_metadata (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  barcode TEXT COLLATE NOCASE UNIQUE,
  colour TEXT,
  colour_name TEXT,
  pack_unit TEXT,
  production_cost INTEGER CHECK (production_cost >= 0),
  cost_currency TEXT CHECK (cost_currency IN ('JOD', 'USD', 'ILS')),
  version INTEGER NOT NULL CHECK (version > 0),
  CHECK ((production_cost IS NULL) = (cost_currency IS NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS angular_product_identity (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  code TEXT COLLATE NOCASE UNIQUE,
  origin TEXT CHECK (origin IN ('manufactured', 'imported')),
  capacity_ml INTEGER,
  capacity_unit TEXT CHECK (capacity_unit IN ('ml', 'l', 'fl-oz', 'na')),
  capacity_value REAL,
  weight_grams INTEGER,
  net_weight_centigrams INTEGER CHECK (net_weight_centigrams BETWEEN 1 AND 100000000),
  content_weight_centigrams INTEGER CHECK (content_weight_centigrams BETWEEN 1 AND 100000000),
  material_spec TEXT,
  pack_count INTEGER,
  machines TEXT NOT NULL,
  molds TEXT,
  sale_price INTEGER,
  sale_currency TEXT,
  photo_type TEXT,
  photo_name TEXT,
  photo_style TEXT NOT NULL DEFAULT 'catalog' CHECK (photo_style IN ('catalog', 'brand-navy', 'brand-gold')),
  photo BLOB
) STRICT;

CREATE INDEX IF NOT EXISTS purchases_product ON purchase_orders(product);
CREATE INDEX IF NOT EXISTS purchase_receipts_order ON purchase_receipts(purchase_id);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_supplier_identity ON purchase_orders(id, supplier_id);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_receipt_identity ON purchase_receipts(id, purchase_id);

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL,
  supplier_id INTEGER NOT NULL,
  reference TEXT NOT NULL COLLATE NOCASE,
  invoice_date TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (supplier_id, reference),
  UNIQUE (id, purchase_id),
  FOREIGN KEY (purchase_id, supplier_id) REFERENCES purchase_orders(id, supplier_id)
) STRICT;

CREATE INDEX IF NOT EXISTS supplier_invoice_purchase ON supplier_invoices(purchase_id);

CREATE TABLE IF NOT EXISTS supplier_invoice_receipts (
  receipt_id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL,
  purchase_id INTEGER NOT NULL,
  FOREIGN KEY (receipt_id, purchase_id) REFERENCES purchase_receipts(id, purchase_id),
  FOREIGN KEY (invoice_id, purchase_id) REFERENCES supplier_invoices(id, purchase_id)
) STRICT;

CREATE INDEX IF NOT EXISTS invoice_receipts_invoice ON supplier_invoice_receipts(invoice_id);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES supplier_invoices(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'check')),
  reference TEXT COLLATE NOCASE,
  paid_date TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  CHECK (method = 'cash' OR reference IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS supplier_payments_invoice ON supplier_payments(invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_payment_reference
  ON supplier_payments(invoice_id, method, reference) WHERE reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  product TEXT NOT NULL REFERENCES products(id),
  customer TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  reserved INTEGER NOT NULL CHECK (reserved BETWEEN 0 AND quantity),
  total INTEGER NOT NULL CHECK (total > 0),
  currency TEXT NOT NULL CHECK (currency IN ('JOD', 'USD', 'ILS')),
  created_at TEXT NOT NULL,
  cancelled_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS production_receipts (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS machines (
  id TEXT PRIMARY KEY
) STRICT;

CREATE TABLE IF NOT EXISTS machine_catalog (
  machine_id TEXT PRIMARY KEY REFERENCES machines(id),
  code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  model TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS molds (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
) STRICT;

CREATE TABLE IF NOT EXISTS machine_molds (
  machine_id TEXT NOT NULL REFERENCES machine_catalog(machine_id),
  mold_id INTEGER NOT NULL REFERENCES molds(id),
  PRIMARY KEY (machine_id, mold_id)
) STRICT;

CREATE TABLE IF NOT EXISTS mold_archives (
  mold_id INTEGER PRIMARY KEY REFERENCES molds(id)
) STRICT;

CREATE TABLE IF NOT EXISTS machine_service_log (
  id INTEGER PRIMARY KEY,
  machine_id TEXT NOT NULL REFERENCES machine_catalog(machine_id),
  kind TEXT NOT NULL CHECK (kind IN ('mold', 'maintenance')),
  mold_id INTEGER REFERENCES molds(id),
  operator_name TEXT NOT NULL CHECK (length(operator_name) BETWEEN 1 AND 100),
  performed_at TEXT NOT NULL,
  notes TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  CHECK ((kind = 'mold' AND mold_id IS NOT NULL) OR (kind = 'maintenance' AND mold_id IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS machine_service_log_machine ON machine_service_log(machine_id, performed_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  machine TEXT NOT NULL REFERENCES machines(id),
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening', 'night')),
  work_date TEXT NOT NULL,
  target INTEGER NOT NULL CHECK (target > 0),
  planned_at TEXT NOT NULL,
  planned_by TEXT NOT NULL,
  closed_at TEXT,
  closed_by TEXT,
  UNIQUE (id, order_id)
) STRICT;

CREATE TABLE IF NOT EXISTS work_order_molds (
  work_order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),
  mold_id INTEGER NOT NULL REFERENCES molds(id)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS active_work_slot ON work_orders(machine, work_date, shift) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS work_order_customer_order ON work_orders(order_id);
CREATE UNIQUE INDEX IF NOT EXISTS production_receipt_order_identity ON production_receipts(id, order_id);

CREATE TABLE IF NOT EXISTS production_logs (
  id INTEGER PRIMARY KEY,
  work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
  good INTEGER NOT NULL CHECK (good >= 0),
  scrap INTEGER NOT NULL CHECK (scrap >= 0),
  scrap_reason TEXT,
  recorded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  CHECK (good + scrap > 0),
  CHECK ((scrap = 0 AND scrap_reason IS NULL) OR (scrap > 0 AND scrap_reason IS NOT NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS production_logs_work_order ON production_logs(work_order_id);

CREATE TABLE IF NOT EXISTS production_log_weights (
  log_id INTEGER PRIMARY KEY REFERENCES production_logs(id),
  good_piece_grams INTEGER NOT NULL CHECK (good_piece_grams >= 0),
  scrap_grams INTEGER NOT NULL CHECK (scrap_grams >= 0),
  loss_grams INTEGER NOT NULL CHECK (loss_grams >= 0),
  consumed_grams INTEGER NOT NULL CHECK (consumed_grams >= 0),
  difference_grams INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS work_order_receipts (
  production_receipt_id INTEGER PRIMARY KEY,
  work_order_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  received_by TEXT NOT NULL,
  FOREIGN KEY (production_receipt_id, order_id) REFERENCES production_receipts(id, order_id),
  FOREIGN KEY (work_order_id, order_id) REFERENCES work_orders(id, order_id)
) STRICT;

CREATE INDEX IF NOT EXISTS work_order_receipts_order ON work_order_receipts(work_order_id);

CREATE TABLE IF NOT EXISTS production_component_issues (
  receipt_id INTEGER NOT NULL REFERENCES work_order_receipts(production_receipt_id),
  component_id TEXT NOT NULL REFERENCES factory_assembly_catalog(product_id),
  quantity_micros INTEGER NOT NULL CHECK (quantity_micros BETWEEN 1 AND 9007199254740991),
  PRIMARY KEY (receipt_id, component_id)
) STRICT;

CREATE INDEX IF NOT EXISTS production_component_issues_component ON production_component_issues(component_id);

CREATE TABLE IF NOT EXISTS production_receipt_costs (
  receipt_id INTEGER PRIMARY KEY REFERENCES work_order_receipts(production_receipt_id),
  total INTEGER NOT NULL CHECK (total >= 0),
  currency TEXT NOT NULL CHECK (currency IN ('JOD', 'USD', 'ILS'))
) STRICT;

CREATE TABLE IF NOT EXISTS material_units (
  material_id TEXT PRIMARY KEY REFERENCES products(id),
  grams_per_purchase_unit INTEGER NOT NULL CHECK (grams_per_purchase_unit > 0)
) STRICT;

CREATE TABLE IF NOT EXISTS product_materials (
  product_id TEXT NOT NULL REFERENCES products(id),
  material_id TEXT NOT NULL REFERENCES material_units(material_id),
  PRIMARY KEY (product_id, material_id)
) STRICT;

CREATE TABLE IF NOT EXISTS work_material_movements (
  id INTEGER PRIMARY KEY,
  work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
  material_id TEXT NOT NULL REFERENCES material_units(material_id),
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'consume', 'return')),
  grams INTEGER NOT NULL CHECK (grams > 0),
  recorded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS work_material_movements_order ON work_material_movements(work_order_id, material_id);
CREATE INDEX IF NOT EXISTS work_material_movements_material ON work_material_movements(material_id);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  order_id INTEGER UNIQUE REFERENCES orders(id),
  product TEXT NOT NULL REFERENCES products(id),
  customer TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  total INTEGER NOT NULL CHECK (total > 0),
  received INTEGER NOT NULL CHECK (received BETWEEN 0 AND total),
  currency TEXT NOT NULL CHECK (currency IN ('JOD', 'USD', 'ILS')),
  payment TEXT NOT NULL CHECK (payment IN ('cash', 'check', 'unpaid')),
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening', 'night')),
  status TEXT NOT NULL CHECK (status IN ('supervisor', 'accounting', 'reviewed')),
  check_number TEXT,
  bank TEXT,
  due_date TEXT,
  check_status TEXT CHECK (check_status IN ('received', 'cleared')),
  recorded_at TEXT NOT NULL,
  supervisor_at TEXT,
  accounting_at TEXT,
  cleared_at TEXT,
  CHECK ((payment = 'unpaid' AND received = 0) OR (payment <> 'unpaid' AND received > 0)),
  CHECK (
    (payment = 'check' AND check_number IS NOT NULL AND bank IS NOT NULL AND due_date IS NOT NULL AND check_status IS NOT NULL)
    OR
    (payment <> 'check' AND check_number IS NULL AND bank IS NULL AND due_date IS NULL AND check_status IS NULL)
  )
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS sales_check ON sales (bank, check_number) WHERE payment = 'check';
CREATE INDEX IF NOT EXISTS orders_product ON orders (product);
CREATE INDEX IF NOT EXISTS receipts_order ON production_receipts (order_id);
CREATE INDEX IF NOT EXISTS sales_product ON sales (product);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE IF NOT EXISTS customer_contacts (
  party_id INTEGER PRIMARY KEY REFERENCES customers(id),
  phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS supplier_contacts (
  party_id INTEGER PRIMARY KEY REFERENCES suppliers(id),
  phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS customer_invoices (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL UNIQUE REFERENCES sales(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  invoice_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS customer_invoice_customer ON customer_invoices(customer_id);

CREATE TABLE IF NOT EXISTS customer_invoice_costs (
  invoice_id INTEGER PRIMARY KEY REFERENCES customer_invoices(id),
  total INTEGER NOT NULL CHECK (total >= 0)
) STRICT;

CREATE TABLE IF NOT EXISTS customer_invoice_cost_conversions (
  invoice_id INTEGER PRIMARY KEY REFERENCES customer_invoice_costs(invoice_id),
  source_currency TEXT NOT NULL CHECK (source_currency IN ('JOD', 'USD', 'ILS')),
  source_total INTEGER NOT NULL CHECK (source_total >= 0),
  rate_millionths INTEGER NOT NULL CHECK (rate_millionths > 0)
) STRICT;

CREATE TABLE IF NOT EXISTS customer_payments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES customer_invoices(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'transfer', 'check')),
  reference TEXT COLLATE NOCASE,
  paid_date TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  CHECK (method = 'cash' OR reference IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS customer_payments_invoice ON customer_payments(invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS customer_payment_reference
  ON customer_payments(invoice_id, method, reference) WHERE reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS customer_sales_returns (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES customer_invoices(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  refund_amount INTEGER NOT NULL CHECK (refund_amount >= 0),
  cost_reversed INTEGER NOT NULL CHECK (cost_reversed >= 0),
  returned_date TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS customer_sales_returns_invoice ON customer_sales_returns(invoice_id);

CREATE TABLE IF NOT EXISTS operation_requests (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  result_id INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS company_invoice_details (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0)
) STRICT;

CREATE TABLE IF NOT EXISTS operation_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
) STRICT;

CREATE VIEW IF NOT EXISTS production_weighted_materials AS
  SELECT product_id, material_id FROM product_materials
  UNION
  SELECT links.product_id, links.material_id
  FROM angular_product_raw_materials links
  JOIN material_units units ON units.material_id = links.material_id
  JOIN products material ON material.id = links.material_id AND material.archived = 0;
