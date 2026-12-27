import { randomUUID } from 'node:crypto';

const factoryMachines = [
  ['IML-01', '', 'أغطية المرطبانات'],
  ['IML-02', '', ''],
  ['IML-03', 'HXM 330', ''],
  ['IML-04', 'HXH 280', ''],
  ['IML-05', 'HXH 280', ''],
  ['IML-06', 'HAITIAN MA3 200H PRO', ''],
  ['IBM-01', '', 'نفخ القناني'],
  ['IBM-02', '', 'المرطبانات'],
];

export function createMachineCatalog(db, requireInput) {
  const insertMachine = db.prepare('INSERT OR IGNORE INTO machines (id) VALUES (?)');
  const insertDetails = db.prepare('INSERT INTO machine_catalog (machine_id, code, model, purpose) VALUES (?, ?, ?, ?)');
  const details = db.prepare('SELECT machine_id AS id, code, model, purpose, archived, version FROM machine_catalog ORDER BY code');
  const machine = db.prepare('SELECT archived, version FROM machine_catalog WHERE machine_id = ?');
  const codeOwner = db.prepare('SELECT machine_id AS id FROM machine_catalog WHERE code = ?');
  const changeDetails = db.prepare(`UPDATE machine_catalog SET code = ?, model = ?, purpose = ?, version = version + 1
    WHERE machine_id = ?`);
  const changeArchived = db.prepare('UPDATE machine_catalog SET archived = ?, version = version + 1 WHERE machine_id = ?');
  const openWork = db.prepare('SELECT 1 FROM work_orders WHERE machine = ? AND closed_at IS NULL LIMIT 1');
  const selectMolds = db.prepare(`SELECT molds.id, molds.name, archives.mold_id IS NOT NULL AS archived
    FROM molds LEFT JOIN mold_archives archives ON archives.mold_id = molds.id ORDER BY molds.name`);
  const findMold = db.prepare('SELECT id, name FROM molds WHERE id = ?');
  const archivedMold = db.prepare('SELECT 1 FROM mold_archives WHERE mold_id = ?');
  const archiveMold = db.prepare('INSERT OR IGNORE INTO mold_archives (mold_id) VALUES (?)');
  const restoreMold = db.prepare('DELETE FROM mold_archives WHERE mold_id = ?');
  const moldByName = db.prepare('SELECT id FROM molds WHERE name = ?');
  const insertMold = db.prepare('INSERT INTO molds (name) VALUES (?)');
  const renameMold = db.prepare('UPDATE molds SET name = ? WHERE id = ?');
  const renameProductMold = db.prepare(`UPDATE angular_product_identity SET molds = ?
    WHERE molds = ? COLLATE NOCASE RETURNING product_id AS id`);
  const bumpProductVersion = db.prepare(`INSERT INTO angular_product_metadata (product_id, version) VALUES (?, 1)
    ON CONFLICT(product_id) DO UPDATE SET version = version + 1`);
  const links = db.prepare('SELECT machine_id AS machineId, mold_id AS moldId FROM machine_molds');
  const unlinkMolds = db.prepare('DELETE FROM machine_molds WHERE machine_id = ?');
  const linkMold = db.prepare('INSERT INTO machine_molds VALUES (?, ?)');
  const archivedLinks = db.prepare(`SELECT link.mold_id AS id FROM machine_molds link
    JOIN mold_archives archive ON archive.mold_id = link.mold_id WHERE link.machine_id = ?`);
  const insertService = db.prepare(`INSERT INTO machine_service_log
    (machine_id, kind, mold_id, operator_name, performed_at, notes, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const serviceLog = db.prepare(`SELECT l.id, l.machine_id AS machineId, l.kind, l.mold_id AS moldId, m.name AS moldName,
    l.operator_name AS operatorName, l.performed_at AS performedAt, l.notes, l.recorded_by AS recordedBy
    FROM machine_service_log l LEFT JOIN molds m ON m.id = l.mold_id ORDER BY l.performed_at DESC, l.id DESC`);

  function initialize() {
    for (const [index, [code, model, purpose]] of factoryMachines.entries()) {
      const id = `M-${String(index + 1).padStart(2, '0')}`;
      insertMachine.run(id);
      if (!machine.get(id)) insertDetails.run(id, code, model, purpose);
    }
  }

  function optional(value, maximum) {
    requireInput(typeof value === 'string' && value.length <= maximum && !/[\u0000-\u001f\u007f]/u.test(value), 'machine-input');
    return value.trim();
  }

  const actions = {
    'machine-service-record'({ machineId, kind, moldId, operatorName, performedAt, notes }, now, actor) {
      requireInput(typeof machineId === 'string' && machine.get(machineId)?.archived === 0, 'machine-input');
      requireInput(kind === 'mold' || kind === 'maintenance', 'machine-input');
      requireInput(kind === 'mold' ? Number.isSafeInteger(moldId) && findMold.get(moldId) && !archivedMold.get(moldId)
        : moldId === null, 'machine-input');
      const operator = optional(operatorName, 100);
      const detail = optional(notes ?? '', 240);
      const timestamp = typeof performedAt === 'string' ? new Date(performedAt) : new Date(NaN);
      requireInput(operator && Number.isFinite(timestamp.valueOf()) && timestamp.toISOString() === performedAt &&
        timestamp.valueOf() <= Date.parse(now), 'machine-service-input');
      return Number(insertService.run(machineId, kind, moldId, operator, performedAt, detail, actor, now).lastInsertRowid);
    },
    'mold-create'({ name: enteredName }) {
      const name = optional(enteredName, 100).normalize('NFC');
      requireInput(Boolean(name), 'machine-input');
      const existing = moldByName.get(name);
      requireInput(!existing || !archivedMold.get(existing.id), 'mold-already-archived', 409);
      requireInput(!existing, 'mold-name-duplicate', 409);
      return Number(insertMold.run(name).lastInsertRowid);
    },
    'mold-rename'({ id, expectedName, name: enteredName }) {
      const name = optional(enteredName, 100).normalize('NFC');
      requireInput(Boolean(name) && Number.isSafeInteger(id) && typeof expectedName === 'string', 'machine-input');
      const mold = findMold.get(id);
      requireInput(mold?.name === expectedName, 'mold-changed', 409);
      requireInput(!archivedMold.get(id), 'mold-already-archived', 409);
      const owner = moldByName.get(name);
      requireInput(!owner || owner.id === id, 'mold-name-duplicate', 409);
      if (name !== mold.name) {
        renameMold.run(name, id);
        for (const product of renameProductMold.all(name, mold.name)) bumpProductVersion.run(product.id);
      }
      return id;
    },
    'machine-save'(payload) {
      const code = optional(payload.code, 24).toUpperCase();
      const model = optional(payload.model ?? '', 80);
      const purpose = optional(payload.purpose ?? '', 160);
      const newMolds = payload.newMolds ?? [payload.newMold ?? ''];
      requireInput(/^[A-Z0-9][A-Z0-9._-]*$/.test(code) && Array.isArray(payload.moldIds) &&
        Array.isArray(newMolds) && payload.moldIds.length <= 100 && newMolds.length <= 100, 'machine-input');
      const newMoldNames = newMolds.map((name) => optional(name, 100)).filter(Boolean);
      const moldIds = new Set(payload.moldIds);
      for (const id of moldIds) requireInput(Number.isSafeInteger(id) && findMold.get(id), 'machine-input');
      const isNew = payload.id == null;
      requireInput(isNew || typeof payload.id === 'string', 'machine-input');
      const id = isNew ? randomUUID() : payload.id;
      const previousArchives = new Set(archivedLinks.all(id).map((link) => link.id));
      for (const moldId of moldIds) {
        requireInput(!archivedMold.get(moldId) || previousArchives.has(moldId), 'mold-already-archived', 409);
      }
      const owner = codeOwner.get(code);
      requireInput(!owner || owner.id === id, 'machine-code-duplicate', 409);
      if (isNew) {
        insertMachine.run(id);
        insertDetails.run(id, code, model, purpose);
      } else {
        const current = machine.get(id);
        requireInput(current && current.version === payload.expectedVersion, 'machine-changed', 409);
        changeDetails.run(code, model, purpose, id);
      }
      for (const name of newMoldNames) {
        const match = moldByName.get(name);
        requireInput(!match || !archivedMold.get(match.id), 'mold-already-archived', 409);
        moldIds.add(match?.id ?? Number(insertMold.run(name).lastInsertRowid));
      }
      for (const moldId of previousArchives) moldIds.add(moldId);
      requireInput(moldIds.size <= 100, 'machine-input');
      unlinkMolds.run(id);
      for (const moldId of moldIds) linkMold.run(id, moldId);
      return 1;
    },
    'machine-archive'({ id, archived, expectedVersion }) {
      requireInput(typeof id === 'string' && typeof archived === 'boolean', 'machine-input');
      const current = machine.get(id);
      requireInput(current && current.version === expectedVersion, 'machine-changed', 409);
      requireInput(!archived || !openWork.get(id), 'machine-open-work', 409);
      changeArchived.run(Number(archived), id);
      return 1;
    },
    'mold-archive'({ id, archived }) {
      requireInput(Number.isSafeInteger(id) && typeof archived === 'boolean' && findMold.get(id), 'machine-input');
      (archived ? archiveMold : restoreMold).run(id);
      return id;
    },
  };

  function snapshot() {
    const byMachine = Map.groupBy(links.all(), ({ machineId }) => machineId);
    return { machines: details.all().map((item) => ({ ...item, archived: Boolean(item.archived),
      moldIds: (byMachine.get(item.id) ?? []).map(({ moldId }) => moldId) })),
      molds: selectMolds.all().map((mold) => ({ ...mold, archived: Boolean(mold.archived) })),
      machineServiceLog: serviceLog.all() };
  }

  return { initialize, snapshot, actions };
}
