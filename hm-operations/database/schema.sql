PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  opening INTEGER NOT NULL CHECK (opening >= 0),
  threshold INTEGER NOT NULL CHECK (threshold >= 0),
  kind TEXT NOT NULL DEFAULT 'finished' CHECK (kind IN ('finished', 'material', 'packaging')),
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

CREATE TABLE IF NOT EXISTS customer_invoices (
  id INTEGER PRIMARY KEY,
  sale_id INTEGER NOT NULL UNIQUE REFERENCES sales(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  invoice_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS customer_invoice_customer ON customer_invoices(customer_id);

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

CREATE TABLE IF NOT EXISTS operation_requests (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  result_id INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS operation_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
) STRICT;
