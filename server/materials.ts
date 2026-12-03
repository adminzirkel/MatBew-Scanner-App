/**
 * Material: anlegen, ändern, QR-Codes, Bestand, Zustand, Prüfungen, Suche per Scan.
 */
import { randomBytes } from 'node:crypto';
import { addInterval, intervalLabel } from '../shared/materialInfo';
import { codeFromRandom, normalizeScan, parseMaterialCode } from '../shared/qrCode';
import type {
  CodeHistoryEntry,
  IntervalUnit,
  Material,
  MaterialDetail,
  MaterialInput,
  MaterialInspection,
  MaterialInspectionInput,
  MaterialKind,
  MaterialStatus,
  ScanLookup,
} from '../shared/types';
import { MATERIAL_STATUS_LABELS } from '../shared/types';
import { addMovement, audit, formatNumber, getSettings, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { listMovements, openLinesFor } from './issues';
import {
  badRequest,
  bool,
  conflict,
  int,
  notFound,
  obj,
  oneOf,
  optDate,
  optId,
  optImage,
  optNum,
  parseJson,
  str,
} from './validate';

interface MaterialRow {
  id: number;
  seq: number;
  number: string;
  code: string;
  name: string;
  kind: MaterialKind;
  quantity: number;
  unit: string;
  consumable: number;
  min_quantity: number | null;
  category_id: number | null;
  location_id: number | null;
  vehicle_id: number | null;
  accessories: string;
  manufacturer: string;
  model: string;
  serial_number: string;
  supply_number: string;
  next_inspection: string | null;
  description: string;
  notes: string;
  status: MaterialStatus;
  custom: string;
  label_printed_at: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
  issued_qty: number;
  loaned_qty: number;
  has_photo: number;
}

/**
 * Ausgegebene Menge, nächste Prüfung und Foto-Kennzeichen werden gleich mit abgefragt.
 * (Die alten Spalten purchase_date, price und inspection_due bleiben ungenutzt in der Tabelle.)
 */
export const MATERIAL_SELECT = `
  SELECT m.*,
    (SELECT MIN(mi.next_due) FROM material_inspections mi WHERE mi.material_id = m.id) AS next_inspection,
    COALESCE((SELECT SUM(l.quantity - l.returned_qty) FROM issue_lines l
              WHERE l.material_id = m.id AND l.consumed = 0 AND l.returned_qty < l.quantity), 0) AS issued_qty,
    COALESCE((SELECT SUM(l.quantity - l.returned_qty) FROM issue_lines l JOIN issues i ON i.id = l.issue_id
              WHERE l.material_id = m.id AND i.kind = 'loan' AND l.consumed = 0 AND l.returned_qty < l.quantity), 0) AS loaned_qty,
    EXISTS (SELECT 1 FROM material_photos p WHERE p.material_id = m.id) AS has_photo
  FROM materials m`;

export function toMaterial(row: MaterialRow): Material {
  return {
    id: row.id,
    number: row.number,
    code: row.code,
    name: row.name,
    kind: row.kind,
    quantity: row.quantity,
    unit: row.unit,
    consumable: row.consumable === 1,
    minQuantity: row.min_quantity,
    categoryId: row.category_id,
    locationId: row.location_id,
    vehicleId: row.vehicle_id ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serial_number,
    supplyNumber: row.supply_number,
    inspectionDue: row.next_inspection ?? null,
    accessories: parseJson<Record<string, number>>(row.accessories, {}),
    description: row.description,
    notes: row.notes,
    status: row.status,
    custom: parseJson<Record<string, string>>(row.custom, {}),
    hasPhoto: row.has_photo === 1,
    issuedQty: Math.round(row.issued_qty * 1000) / 1000,
    loanedQty: Math.round(row.loaned_qty * 1000) / 1000,
    labelPrintedAt: row.label_printed_at,
    lastSeenAt: row.last_seen_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getMaterial(db: DB, id: number): Material {
  const row = db.prepare(`${MATERIAL_SELECT} WHERE m.id = ?`).get(id) as MaterialRow | undefined;
  if (!row) throw notFound('Material nicht gefunden.');
  return toMaterial(row);
}

export function availableQty(m: Material): number {
  return Math.max(0, Math.round((m.quantity - m.issuedQty) * 1000) / 1000);
}

export interface MaterialFilter {
  search?: string;
  status?: string;
  categoryId?: number | null;
  locationId?: number | null;
  vehicleId?: number | null;
  ids?: number[];
  limit?: number;
}

/** Suchbegriff → LIKE-Muster (Platzhalter % und _ im Begriff werden entschärft). */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function listMaterials(db: DB, filter: MaterialFilter = {}): Material[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const search = (filter.search ?? '').trim();
  if (search) {
    const terms = search.split(/\s+/).slice(0, 5);
    for (const term of terms) {
      const p = likePattern(term);
      where.push(`(m.number LIKE ? ESCAPE '\\' OR m.name LIKE ? ESCAPE '\\' OR m.serial_number LIKE ? ESCAPE '\\'
        OR m.supply_number LIKE ? ESCAPE '\\' OR m.manufacturer LIKE ? ESCAPE '\\' OR m.model LIKE ? ESCAPE '\\'
        OR m.description LIKE ? ESCAPE '\\' OR m.notes LIKE ? ESCAPE '\\' OR m.custom LIKE ? ESCAPE '\\' OR m.code = ?)`);
      params.push(p, p, p, p, p, p, p, p, p, term.toUpperCase());
    }
  }
  if (filter.categoryId) {
    where.push('m.category_id = ?');
    params.push(filter.categoryId);
  }
  if (filter.locationId) {
    where.push('m.location_id = ?');
    params.push(filter.locationId);
  }
  if (filter.vehicleId) {
    where.push('m.vehicle_id = ?');
    params.push(filter.vehicleId);
  }
  if (filter.ids?.length) {
    where.push(`m.id IN (${filter.ids.map(() => '?').join(',')})`);
    params.push(...filter.ids);
  }
  const status = filter.status ?? '';
  if (status === 'all') {
    // alles
  } else if (status === 'retired') {
    where.push(`m.status = 'retired'`);
  } else if (status === 'repair' || status === 'defect' || status === 'unavailable') {
    where.push(`m.status = 'repair'`);
  } else if (!filter.ids?.length) {
    where.push(`m.status != 'retired'`);
  }
  const sql = `${MATERIAL_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.seq DESC LIMIT ?`;
  params.push(Math.min(filter.limit ?? 5000, 20000));
  let rows = (db.prepare(sql).all(...params) as unknown as MaterialRow[]).map(toMaterial);
  if (status === 'available') rows = rows.filter((m) => m.status === 'active' && availableQty(m) > 0);
  // Ausgegeben (MAL) bzw. verliehen – ein Mengenartikel kann in beiden Listen stehen
  if (status === 'issued') rows = rows.filter((m) => m.issuedQty - m.loanedQty > 0);
  if (status === 'loan') rows = rows.filter((m) => m.loanedQty > 0);
  return rows;
}

// ---------------------------------------------------------------------------
// QR-Codes
// ---------------------------------------------------------------------------

/** Neuen, noch nie vergebenen Code erzeugen und im Verzeichnis eintragen. */
export function allocateCode(db: DB, materialId: number | null, random: (n: number) => Uint8Array = randomBytes): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = codeFromRandom(random(16));
    const used = db.prepare('SELECT 1 FROM codes WHERE code = ?').get(code);
    if (used) continue;
    db.prepare('INSERT INTO codes (code, material_id, created_at) VALUES (?, ?, ?)').run(code, materialId, nowIso());
    return code;
  }
  throw new Error('Es konnte kein freier QR-Code erzeugt werden.');
}

export function codeHistory(db: DB, materialId: number): CodeHistoryEntry[] {
  return (
    db.prepare('SELECT code, created_at, retired_at FROM codes WHERE material_id = ? ORDER BY created_at DESC').all(materialId) as {
      code: string;
      created_at: string;
      retired_at: string | null;
    }[]
  ).map((r) => ({ code: r.code, createdAt: r.created_at, retiredAt: r.retired_at }));
}

// ---------------------------------------------------------------------------
// Anlegen / Ändern
// ---------------------------------------------------------------------------

/** Eingaben prüfen (Anlegen und Ändern). */
export function parseMaterialInput(db: DB, body: unknown): MaterialInput {
  const b = obj(body);
  const kind = oneOf(b.kind, ['single', 'bulk'] as const, 'Art', 'single');
  const quantity = kind === 'single' ? 1 : optNum(b.quantity, 'Bestand', { min: 0, max: 1e9 }) ?? 0;
  const categoryId = optId(b.categoryId);
  const locationId = optId(b.locationId);
  if (categoryId && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw badRequest('Kategorie unbekannt.');
  if (locationId && !db.prepare('SELECT 1 FROM locations WHERE id = ?').get(locationId)) throw badRequest('Lagerort unbekannt.');
  const vehicleId = optId(b.vehicleId);
  if (vehicleId && !db.prepare('SELECT 1 FROM vehicles WHERE id = ?').get(vehicleId)) throw badRequest('Fahrzeug unbekannt.');

  // Zubehör nur für Zubehörarten der gewählten Kategorie
  const accessories: Record<string, number> = {};
  if (categoryId) {
    const rawAcc = obj(b.accessories);
    const types = db.prepare('SELECT id, name FROM accessory_types WHERE category_id = ?').all(categoryId) as { id: number; name: string }[];
    for (const t of types) {
      const v = rawAcc[String(t.id)];
      if (v === undefined || v === null || v === '') continue;
      accessories[String(t.id)] = int(v, t.name, { min: 0, max: 99 });
    }
  }

  const fields = db.prepare('SELECT key, type, options FROM field_defs').all() as { key: string; type: string; options: string }[];
  const rawCustom = obj(b.custom);
  const custom: Record<string, string> = {};
  for (const f of fields) {
    const v = str(rawCustom[f.key], { max: 1000 });
    if (!v) continue;
    if (f.type === 'number' && optNum(v, f.key) === null) continue;
    if (f.type === 'date' && !optDate(v, f.key)) continue;
    custom[f.key] = f.type === 'checkbox' ? (bool(v) ? '1' : '0') : v;
  }

  return {
    name: str(b.name, { required: 'Bezeichnung', max: 200 }),
    kind,
    quantity,
    unit: str(b.unit, { max: 30 }) || 'EA',
    consumable: kind === 'bulk' && bool(b.consumable),
    minQuantity: kind === 'bulk' ? optNum(b.minQuantity, 'Mindestbestand', { min: 0, max: 1e9 }) : null,
    categoryId,
    locationId,
    vehicleId,
    manufacturer: str(b.manufacturer, { max: 200 }),
    model: str(b.model, { max: 200 }),
    serialNumber: kind === 'single' ? str(b.serialNumber, { max: 200 }) : '',
    supplyNumber: str(b.supplyNumber, { max: 200 }),
    accessories,
    inspections: b.inspections === undefined ? undefined : parseInspections(db, b.inspections),
    description: str(b.description, { max: 4000, trim: false }).trim(),
    notes: str(b.notes, { max: 4000, trim: false }).trim(),
    status: parseStatusValue(b.status),
    custom,
  };
}

function parseInspections(db: DB, value: unknown): MaterialInspectionInput[] {
  if (!Array.isArray(value)) throw badRequest('Prüfungen: Liste erwartet.');
  const types = new Map(
    (db.prepare('SELECT id, name, interval_value, interval_unit FROM inspection_types').all() as {
      id: number;
      name: string;
      interval_value: number;
      interval_unit: IntervalUnit;
    }[]).map((t) => [t.id, t]),
  );
  const seen = new Set<number>();
  const out: MaterialInspectionInput[] = [];
  for (const raw of value.slice(0, 50)) {
    const r = obj(raw);
    const typeId = optId(r.typeId);
    const type = typeId ? types.get(typeId) : undefined;
    if (!type) throw badRequest('Prüfart unbekannt.');
    if (seen.has(type.id)) continue;
    seen.add(type.id);
    const lastDone = optDate(r.lastDone, `${type.name}: zuletzt geprüft`);
    let nextDue = optDate(r.nextDue, `${type.name}: nächste Prüfung`);
    if (!nextDue && lastDone) nextDue = addInterval(lastDone, type.interval_value, type.interval_unit);
    out.push({ typeId: type.id, lastDone, nextDue });
  }
  return out;
}

/** Prüfungen eines Materials (mit Name und Frist der Prüfart), fälligste zuerst. */
export function listInspections(db: DB, materialId: number): MaterialInspection[] {
  return (
    db
      .prepare(
        `SELECT mi.id, mi.type_id, t.name, t.interval_value, t.interval_unit, mi.last_done, mi.next_due
         FROM material_inspections mi JOIN inspection_types t ON t.id = mi.type_id
         WHERE mi.material_id = ? ORDER BY mi.next_due IS NULL, mi.next_due, t.name COLLATE NOCASE`,
      )
      .all(materialId) as {
      id: number;
      type_id: number;
      name: string;
      interval_value: number;
      interval_unit: IntervalUnit;
      last_done: string | null;
      next_due: string | null;
    }[]
  ).map((r) => ({
    id: r.id,
    typeId: r.type_id,
    name: r.name,
    intervalValue: r.interval_value,
    intervalUnit: r.interval_unit,
    lastDone: r.last_done,
    nextDue: r.next_due,
  }));
}

/** Prüfungen setzen (ersetzt die bisherigen). */
function writeInspections(db: DB, materialId: number, inspections: MaterialInspectionInput[]): void {
  db.prepare(`DELETE FROM material_inspections WHERE material_id = ? AND type_id NOT IN (${inspections.map(() => '?').join(',') || 'NULL'})`).run(
    materialId,
    ...inspections.map((i) => i.typeId),
  );
  const upsert = db.prepare(
    `INSERT INTO material_inspections (material_id, type_id, last_done, next_due) VALUES (?, ?, ?, ?)
     ON CONFLICT(material_id, type_id) DO UPDATE SET last_done = excluded.last_done, next_due = excluded.next_due`,
  );
  for (const i of inspections) upsert.run(materialId, i.typeId, i.lastDone, i.nextDue);
}

/** Vorgabe beim Anlegen ohne Angabe: alle Prüfarten, die der Kategorie zugeordnet sind (noch ohne Termin). */
function defaultInspections(db: DB, categoryId: number | null): MaterialInspectionInput[] {
  if (!categoryId) return [];
  return (db.prepare('SELECT id, category_ids FROM inspection_types').all() as { id: number; category_ids: string }[])
    .filter((t) => parseJson<number[]>(t.category_ids, []).includes(categoryId))
    .map((t) => ({ typeId: t.id, lastDone: null, nextDue: null }));
}

/**
 * Prüfung durchgeführt: Datum eintragen, nächste Prüfung aus der Frist berechnen
 * (oder ausdrücklich angegeben) und im Verlauf vermerken.
 */
export function recordInspection(ctx: Ctx, materialId: number, typeId: number, body: unknown): MaterialInspection[] {
  const b = obj(body);
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, materialId);
    const type = ctx.db.prepare('SELECT id, name, interval_value, interval_unit FROM inspection_types WHERE id = ?').get(typeId) as
      | { id: number; name: string; interval_value: number; interval_unit: IntervalUnit }
      | undefined;
    if (!type) throw notFound('Prüfart nicht gefunden.');
    const date = optDate(b.date, 'Prüfdatum') ?? nowIso().slice(0, 10);
    const nextDue = optDate(b.nextDue, 'Nächste Prüfung') ?? addInterval(date, type.interval_value, type.interval_unit);
    if (nextDue <= date) throw badRequest('Die nächste Prüfung muss nach dem Prüfdatum liegen.');
    const note = str(b.note, { max: 500 });
    ctx.db
      .prepare(
        `INSERT INTO material_inspections (material_id, type_id, last_done, next_due) VALUES (?, ?, ?, ?)
         ON CONFLICT(material_id, type_id) DO UPDATE SET last_done = excluded.last_done, next_due = excluded.next_due`,
      )
      .run(materialId, typeId, date, nextDue);
    ctx.db.prepare('UPDATE materials SET updated_at = ? WHERE id = ?').run(nowIso(), materialId);
    const [y, mo, d] = nextDue.split('-');
    addMovement(ctx, {
      type: 'inspection',
      materialId,
      materialNumber: m.number,
      materialName: m.name,
      quantity: 0,
      note: [`${type.name} am ${date.split('-').reverse().join('.')} (Frist ${intervalLabel(type.interval_value, type.interval_unit)}, nächste ${d}.${mo}.${y})`, note]
        .filter(Boolean)
        .join(' – '),
    });
    audit(ctx, 'inspection', 'material', materialId, `${m.number}: ${type.name} durchgeführt`);
    return listInspections(ctx.db, materialId);
  });
}

/** Ein Material anlegen (ohne Protokolleintrag – den schreibt der Aufrufer). */
export function insertMaterial(ctx: Ctx, input: MaterialInput): number {
  const settings = getSettings(ctx.db);
  const seq = nextCounter(ctx, 'material');
  const number = formatNumber(settings.numberPrefix, settings.numberDigits, seq);
  if (ctx.db.prepare('SELECT 1 FROM materials WHERE number = ?').get(number)) {
    throw conflict(`Die Materialnummer ${number} ist bereits vergeben. Bitte Nummernkreis prüfen.`);
  }
  const code = allocateCode(ctx.db, null);
  const at = nowIso();
  const result = ctx.db
    .prepare(
      `INSERT INTO materials (seq, number, code, name, kind, quantity, unit, consumable, min_quantity, category_id, location_id,
        vehicle_id, accessories, manufacturer, model, serial_number, supply_number, description, notes, status,
        custom, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      seq,
      number,
      code,
      input.name,
      input.kind,
      input.quantity,
      input.unit,
      input.consumable ? 1 : 0,
      input.minQuantity,
      input.categoryId,
      input.locationId,
      input.vehicleId,
      JSON.stringify(input.accessories),
      input.manufacturer,
      input.model,
      input.serialNumber,
      input.supplyNumber,
      input.description,
      input.notes,
      input.status,
      JSON.stringify(input.custom),
      at,
      at,
    );
  const id = Number(result.lastInsertRowid);
  ctx.db.prepare('UPDATE codes SET material_id = ? WHERE code = ?').run(id, code);
  writeInspections(ctx.db, id, input.inspections ?? defaultInspections(ctx.db, input.categoryId));
  addMovement(ctx, {
    type: 'create',
    materialId: id,
    materialNumber: number,
    materialName: input.name,
    quantity: input.quantity,
    at,
  });
  return id;
}

/** Material anlegen – auf Wunsch gleich mehrfach (gleiche Daten, eigene Nummern und QR-Codes). */
export function createMaterials(ctx: Ctx, input: MaterialInput, count = 1): Material[] {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw badRequest('Anzahl: 1 bis 500.');
  const ids = transaction(ctx.db, () => {
    const created: number[] = [];
    for (let i = 0; i < count; i++) {
      // Seriennummern sind je Stück verschieden – nur beim ersten übernehmen
      created.push(insertMaterial(ctx, i === 0 ? input : { ...input, serialNumber: '' }));
    }
    const first = getMaterial(ctx.db, created[0]!);
    audit(ctx, 'create', 'material', first.id, count > 1 ? `${count}× „${input.name}“ angelegt (ab ${first.number})` : `${first.number} „${input.name}“ angelegt`);
    return created;
  });
  return ids.map((id) => getMaterial(ctx.db, id));
}

export function updateMaterial(ctx: Ctx, id: number, input: MaterialInput): Material {
  return transaction(ctx.db, () => {
    const before = getMaterial(ctx.db, id);
    if (before.kind !== input.kind && before.issuedQty > 0) {
      throw conflict('Die Art kann nicht geändert werden, solange Material ausgegeben ist.');
    }
    if (input.status === 'retired' && before.issuedQty > 0) throw conflict('Ausgegebenes Material kann nicht ausgemustert werden.');
    if (input.kind === 'bulk' && input.quantity < before.issuedQty) {
      throw conflict(`Der Bestand kann nicht unter die ausgegebene Menge (${before.issuedQty}) gesetzt werden.`);
    }
    ctx.db
      .prepare(
        `UPDATE materials SET name = ?, kind = ?, quantity = ?, unit = ?, consumable = ?, min_quantity = ?, category_id = ?,
          location_id = ?, vehicle_id = ?, accessories = ?, manufacturer = ?, model = ?, serial_number = ?, supply_number = ?,
          description = ?, notes = ?, status = ?, custom = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        input.name,
        input.kind,
        input.quantity,
        input.unit,
        input.consumable ? 1 : 0,
        input.minQuantity,
        input.categoryId,
        input.locationId,
        input.vehicleId,
        JSON.stringify(input.accessories),
        input.manufacturer,
        input.model,
        input.serialNumber,
        input.supplyNumber,
        input.description,
        input.notes,
        input.status,
        JSON.stringify(input.custom),
        nowIso(),
        id,
      );
    if (input.inspections) writeInspections(ctx.db, id, input.inspections);
    if (input.quantity !== before.quantity) {
      addMovement(ctx, {
        type: 'adjust',
        materialId: id,
        materialNumber: before.number,
        materialName: input.name,
        quantity: input.quantity - before.quantity,
        note: `Bestand ${before.quantity} → ${input.quantity}`,
      });
    }
    if (input.status !== before.status) {
      addMovement(ctx, {
        type: 'status',
        materialId: id,
        materialNumber: before.number,
        materialName: input.name,
        quantity: 0,
        note: `${MATERIAL_STATUS_LABELS[before.status]} → ${MATERIAL_STATUS_LABELS[input.status]}`,
      });
    }
    audit(ctx, 'update', 'material', id, `${before.number} „${input.name}“ geändert`);
    return getMaterial(ctx.db, id);
  });
}

/** Zustand aus der Schnittstelle; „defect“ (bis Version 0.2) gilt als Instandsetzung. */
export function parseStatusValue(value: unknown): MaterialStatus {
  if (value === 'defect') return 'repair';
  return oneOf(value, ['active', 'repair', 'retired'] as const, 'Zustand', 'active');
}

/**
 * Zustand ändern; optional gleich den Kommentar mitändern (z. B. Mangel bei Instandsetzung).
 * Die Bemerkung steht nur im Verlauf, der Kommentar am Material.
 */
export function setMaterialStatus(ctx: Ctx, id: number, status: MaterialStatus, note: string, comment?: string): Material {
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, id);
    const commentChanged = comment !== undefined && comment !== m.notes;
    if (m.status === status && !commentChanged) return m;
    if (status === 'retired' && m.issuedQty > 0) throw conflict('Ausgegebenes Material kann nicht ausgemustert werden.');
    const at = nowIso();
    ctx.db.prepare('UPDATE materials SET status = ?, notes = ?, updated_at = ? WHERE id = ?').run(status, commentChanged ? comment : m.notes, at, id);
    if (m.status !== status) {
      addMovement(ctx, {
        type: 'status',
        materialId: id,
        materialNumber: m.number,
        materialName: m.name,
        quantity: 0,
        note: [`${MATERIAL_STATUS_LABELS[m.status]} → ${MATERIAL_STATUS_LABELS[status]}`, note || (commentChanged ? (comment.trim().split('\n').pop() ?? '').slice(0, 300) : '')]
          .filter(Boolean)
          .join(' – '),
        at,
      });
      audit(ctx, 'status', 'material', id, `${m.number}: ${MATERIAL_STATUS_LABELS[status]}`);
    } else {
      audit(ctx, 'update', 'material', id, `${m.number}: Kommentar geändert`);
    }
    return getMaterial(ctx.db, id);
  });
}

/** Nur den Kommentar ändern (schnell von der Materialseite aus). */
export function setMaterialComment(ctx: Ctx, id: number, comment: string): Material {
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, id);
    if (m.notes === comment) return m;
    ctx.db.prepare('UPDATE materials SET notes = ?, updated_at = ? WHERE id = ?').run(comment, nowIso(), id);
    audit(ctx, 'update', 'material', id, `${m.number}: Kommentar geändert`);
    return getMaterial(ctx.db, id);
  });
}

/** Mangel an den Kommentar anhängen (Rücknahme mit Mangel). */
export function appendMaterialComment(ctx: Ctx, id: number, text: string, at: string): void {
  const m = getMaterial(ctx.db, id);
  const next = [m.notes.trim(), text].filter(Boolean).join('\n').slice(-4000);
  ctx.db.prepare('UPDATE materials SET notes = ?, updated_at = ? WHERE id = ?').run(next, at, id);
}

/** Zugang (Menge kommt hinzu) oder Inventur (Bestand wird auf gezählte Menge gesetzt). */
export function changeStock(ctx: Ctx, id: number, mode: 'receive' | 'count', qty: number, note: string): Material {
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, id);
    if (m.kind !== 'bulk') throw badRequest('Nur bei Mengenartikeln möglich.');
    const newQty = mode === 'receive' ? m.quantity + qty : qty;
    if (mode === 'receive' && qty <= 0) throw badRequest('Menge muss größer als 0 sein.');
    if (newQty < m.issuedQty) throw conflict(`Der Bestand kann nicht unter die ausgegebene Menge (${m.issuedQty}) fallen.`);
    if (newQty < 0) throw badRequest('Bestand kann nicht negativ sein.');
    const diff = Math.round((newQty - m.quantity) * 1000) / 1000;
    ctx.db.prepare('UPDATE materials SET quantity = ?, updated_at = ? WHERE id = ?').run(newQty, nowIso(), id);
    addMovement(ctx, {
      type: mode === 'receive' ? 'receive' : 'adjust',
      materialId: id,
      materialNumber: m.number,
      materialName: m.name,
      quantity: diff,
      note: mode === 'count' ? [`Inventur: ${m.quantity} → ${newQty}`, note].filter(Boolean).join(' – ') : note,
    });
    audit(ctx, mode === 'receive' ? 'receive' : 'count', 'material', id, `${m.number}: ${diff >= 0 ? '+' : ''}${diff} ${m.unit}`);
    return getMaterial(ctx.db, id);
  });
}

/** Neuer QR-Code (z. B. Etikett verloren): alter Code bleibt im Verzeichnis und gilt als „ersetzt“. */
export function reissueCode(ctx: Ctx, id: number): Material {
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, id);
    const at = nowIso();
    ctx.db.prepare('UPDATE codes SET retired_at = ? WHERE code = ?').run(at, m.code);
    const code = allocateCode(ctx.db, id);
    ctx.db.prepare('UPDATE materials SET code = ?, label_printed_at = NULL, updated_at = ? WHERE id = ?').run(code, at, id);
    addMovement(ctx, { type: 'code', materialId: id, materialNumber: m.number, materialName: m.name, quantity: 0, note: `Alter Code ${m.code} ersetzt` });
    audit(ctx, 'new-code', 'material', id, `${m.number}: neuer QR-Code`);
    return getMaterial(ctx.db, id);
  });
}

export function markLabelsPrinted(ctx: Ctx, ids: number[]): void {
  if (!ids.length) return;
  transaction(ctx.db, () => {
    const at = nowIso();
    const stmt = ctx.db.prepare('UPDATE materials SET label_printed_at = ? WHERE id = ?');
    for (const id of ids) stmt.run(at, id);
    audit(ctx, 'labels', 'material', ids.length === 1 ? ids[0]! : '', `${ids.length} Etikett(en) gedruckt`);
  });
}

/** Löschen nur, solange das Material nie ausgegeben wurde – sonst ausmustern (Nachvollziehbarkeit). */
export function deleteMaterial(ctx: Ctx, id: number): void {
  transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, id);
    if (ctx.db.prepare('SELECT 1 FROM issue_lines WHERE material_id = ? LIMIT 1').get(id)) {
      throw conflict('Dieses Material wurde bereits ausgegeben und kann nur ausgemustert werden.');
    }
    // QR-Codes bleiben im Verzeichnis (werden nie wieder vergeben)
    ctx.db.prepare('UPDATE codes SET retired_at = COALESCE(retired_at, ?) WHERE material_id = ?').run(nowIso(), id);
    ctx.db.prepare('DELETE FROM materials WHERE id = ?').run(id);
    addMovement(ctx, { type: 'status', materialId: null, materialNumber: m.number, materialName: m.name, quantity: 0, note: 'Gelöscht' });
    audit(ctx, 'delete', 'material', id, `${m.number} „${m.name}“ gelöscht`);
  });
}

export function getPhoto(db: DB, id: number): string | null {
  const row = db.prepare('SELECT data FROM material_photos WHERE material_id = ?').get(id) as { data: string } | undefined;
  return row?.data ?? null;
}

export function setPhoto(ctx: Ctx, id: number, data: unknown): void {
  const m = getMaterial(ctx.db, id);
  const image = optImage(data, 1_500_000);
  if (image) {
    ctx.db
      .prepare('INSERT INTO material_photos (material_id, data) VALUES (?, ?) ON CONFLICT(material_id) DO UPDATE SET data = excluded.data')
      .run(id, image);
  } else {
    ctx.db.prepare('DELETE FROM material_photos WHERE material_id = ?').run(id);
  }
  audit(ctx, image ? 'photo' : 'photo-remove', 'material', id, `${m.number}: Foto ${image ? 'gespeichert' : 'entfernt'}`);
}

export function materialDetail(db: DB, id: number): MaterialDetail {
  return {
    material: getMaterial(db, id),
    inspections: listInspections(db, id),
    openLines: openLinesFor(db, { materialId: id }),
    movements: listMovements(db, { materialId: id, limit: 200 }),
    codes: codeHistory(db, id),
  };
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

/** Gescannten Text zuordnen: QR-Code, alter QR-Code, Materialnummer, Seriennummer, eindeutige Versorgungsnummer. */
export function lookupScan(db: DB, raw: string): ScanLookup {
  const code = parseMaterialCode(raw);
  if (code) {
    const row = db.prepare('SELECT material_id, retired_at FROM codes WHERE code = ?').get(code) as
      | { material_id: number | null; retired_at: string | null }
      | undefined;
    if (row?.material_id && db.prepare('SELECT 1 FROM materials WHERE id = ?').get(row.material_id)) {
      return { kind: 'material', material: getMaterial(db, row.material_id), via: row.retired_at ? 'old-code' : 'code' };
    }
  }
  const text = normalizeScan(raw);
  if (!text) return { kind: 'unknown', raw };
  const byNumber = db.prepare('SELECT id FROM materials WHERE UPPER(number) = ?').get(text) as { id: number } | undefined;
  if (byNumber) return { kind: 'material', material: getMaterial(db, byNumber.id), via: 'number' };
  const original = raw.trim();
  const bySerial = db
    .prepare(`SELECT id FROM materials WHERE serial_number != '' AND (serial_number = ? OR UPPER(serial_number) = ?) ORDER BY status = 'retired', seq DESC`)
    .get(original, text) as { id: number } | undefined;
  if (bySerial) return { kind: 'material', material: getMaterial(db, bySerial.id), via: 'serial' };
  // Versorgungsnummern gelten oft für viele gleiche Geräte: nur zuordnen, wenn sie eindeutig ist
  const bySupply = db
    .prepare(`SELECT id FROM materials WHERE supply_number != '' AND status != 'retired' AND (supply_number = ? OR UPPER(supply_number) = ?) LIMIT 2`)
    .all(original, text) as { id: number }[];
  if (bySupply.length === 1) return { kind: 'material', material: getMaterial(db, bySupply[0]!.id), via: 'supply' };
  return { kind: 'unknown', raw: original.slice(0, 200) };
}
