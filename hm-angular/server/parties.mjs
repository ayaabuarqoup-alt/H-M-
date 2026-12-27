export function createParties(db, requireInput) {
  const cleanName = (name) => typeof name === 'string' ? name.trim().replace(/\s+/gu, ' ').normalize('NFC') : '';
  const key = (name) => cleanName(name).toLowerCase();
  const byCustomer = db.prepare(`SELECT c.id, c.name, COALESCE(p.archived, 0) AS archived FROM customers c
    LEFT JOIN customer_contacts p ON p.party_id = c.id WHERE c.name_key = ?`);
  const insertCustomer = db.prepare('INSERT INTO customers (name, name_key) VALUES (?, ?)');
  const historicalNames = db.prepare('SELECT customer AS name FROM orders UNION SELECT customer AS name FROM sales');
  const actions = {};
  const directories = {};

  function ensureCustomer(value, allowArchived = false) {
    const name = cleanName(value);
    const customer = byCustomer.get(key(name));
    if (customer) {
      requireInput(allowArchived || !customer.archived, 'party-archived', 409);
      return customer;
    }
    return { id: Number(insertCustomer.run(name, key(name)).lastInsertRowid), name, archived: 0 };
  }

  function fields(row) {
    return ['phone', 'email', 'address', 'notes'].map((field, index) => {
      const value = row?.[field] ?? '';
      requireInput(typeof value === 'string' && value.length <= [60, 160, 240, 500][index] && !value.includes('\0'), 'party-input');
      return value.trim();
    });
  }

  for (const kind of ['customer', 'supplier']) {
    const table = kind === 'customer' ? 'customers' : 'suppliers';
    const contacts = `${kind}_contacts`;
    const list = db.prepare(`SELECT p.id, p.name, COALESCE(c.archived, 0) AS archived, COALESCE(c.phone, '') AS phone,
      COALESCE(c.email, '') AS email, COALESCE(c.address, '') AS address, COALESCE(c.notes, '') AS notes
      FROM ${table} p LEFT JOIN ${contacts} c ON c.party_id = p.id ORDER BY p.name, p.id`);
    const find = db.prepare(`SELECT id FROM ${table} WHERE id = ?`);
    const update = db.prepare(`INSERT INTO ${contacts} (party_id, phone, email, address, notes) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(party_id) DO UPDATE SET phone=excluded.phone, email=excluded.email, address=excluded.address, notes=excluded.notes`);
    const archive = db.prepare(`INSERT INTO ${contacts} (party_id, archived) VALUES (?, ?)
      ON CONFLICT(party_id) DO UPDATE SET archived=excluded.archived`);
    const insertSupplier = kind === 'supplier' ? db.prepare(`INSERT INTO suppliers (id, name, created_at)
      VALUES ((SELECT COALESCE(MAX(id), 100) + 1 FROM suppliers), ?, ?)`) : null;
    directories[kind] = () => list.all().map((party) => ({ ...party, archived: Boolean(party.archived) }));
    function create(rows, now, skipDuplicates) {
      requireInput(Array.isArray(rows) && rows.length > 0 && rows.length <= 1000, 'party-input');
      const seen = new Set(list.all().map(({ name }) => key(name)));
      let added = 0;
      let lastId = 0;
      for (const row of rows) {
        const name = cleanName(row?.name);
        requireInput(name.length > 0 && name.length <= (kind === 'customer' ? 80 : 100) && !name.includes('\0'), 'party-input');
        const details = fields(row);
        const normalized = key(name);
        if (seen.has(normalized)) {
          requireInput(skipDuplicates, `duplicate-${kind}`, 409);
          continue;
        }
        lastId = Number((insertSupplier ? insertSupplier.run(name, now) : insertCustomer.run(name, normalized)).lastInsertRowid);
        update.run(lastId, ...details);
        seen.add(normalized);
        added++;
      }
      return skipDuplicates ? added : lastId;
    }
    actions[`${kind}-create`] = (row, now) => create([row], now, false);
    actions[`${kind}-import`] = ({ rows }, now) => create(rows, now, true);
    actions[`${kind}-update`] = (row) => {
      requireInput(Number.isSafeInteger(row.id) && find.get(row.id), 'party-input');
      update.run(row.id, ...fields(row));
      return row.id;
    };
    actions[`${kind}-archive`] = ({ id, archived }) => {
      requireInput(Number.isSafeInteger(id) && find.get(id) && typeof archived === 'boolean', 'party-input');
      archive.run(id, Number(archived));
      return id;
    };
  }

  function initialize() {
    for (const { name } of historicalNames.all()) ensureCustomer(name, true);
  }

  return { actions, directories, ensureCustomer, initialize };
}
