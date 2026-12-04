/**
 * Prüfungen: durchführen (einzeln oder per Scan), fällige Prüfungen, Prüfprotokoll.
 * Jede Prüfung steht mit Ergebnis in inspection_records; „Rückgängig“ stellt den Stand davor her.
 */
import { addInterval, intervalLabel, materialIdent } from '../shared/materialInfo';
import type {
  DueInspection,
  InspectionRecord,
  InspectionResult,
  InspectionScanResult,
  IntervalUnit,
  MaterialStatus,
} from '../shared/types';
import { MATERIAL_STATUS_LABELS } from '../shared/types';
import { addMovement, audit, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { todayIso } from './issues';
import { appendMaterialComment, getMaterial } from './materials';
import { badRequest, conflict, notFound, obj, oneOf, optDate, str } from './validate';

interface RecordRow {
  id: number;
  material_id: number | null;
  material_number: string;
  material_ident: string;
  material_name: string;
  type_id: number | null;
  type_name: string;
  done_on: string;
  result: InspectionResult;
  next_due: string | null;
  added: number;
  prev_last_done: string | null;
  prev_next_due: string | null;
  prev_status: MaterialStatus | null;
  note: string;
  user_name: string;
  at: string;
  latest: number;
}

const RECORD_SELECT = `SELECT r.*,
  r.id = (SELECT MAX(r2.id) FROM inspection_records r2 WHERE r2.material_id = r.material_id AND r2.type_id = r.type_id) AS latest
  FROM inspection_records r`;

function toRecord(r: RecordRow): InspectionRecord {
  return {
    id: r.id,
    materialId: r.material_id,
    materialNumber: r.material_number,
    materialIdent: r.material_ident || r.material_number,
    materialName: r.material_name,
    typeId: r.type_id,
    typeName: r.type_name,
    doneOn: r.done_on,
    result: r.result,
    nextDue: r.next_due,
    note: r.note,
    userName: r.user_name,
    at: r.at,
    canUndo: r.latest === 1 && r.material_id !== null && r.type_id !== null,
  };
}

function getRecord(db: DB, id: number): InspectionRecord {
  const row = db.prepare(`${RECORD_SELECT} WHERE r.id = ?`).get(id) as RecordRow | undefined;
  if (!row) throw notFound('Prüfung nicht gefunden.');
  return toRecord(row);
}

const dateDe = (iso: string) => iso.split('-').reverse().join('.');

export interface InspectionInput {
  /** Prüfdatum (JJJJ-MM-TT), fehlt: heute. */
  date?: string | null;
  /** Ausdrücklich gesetzte nächste Prüfung (sonst aus der Frist). */
  nextDue?: string | null;
  result?: InspectionResult;
  note?: string;
}

export function parseInspectionInput(body: unknown): InspectionInput {
  const b = obj(body);
  return {
    date: optDate(b.date, 'Prüfdatum'),
    nextDue: optDate(b.nextDue, 'Nächste Prüfung'),
    result: oneOf(b.result, ['passed', 'failed'] as const, 'Ergebnis', 'passed'),
    note: str(b.note, { max: 500 }),
  };
}

/**
 * Prüfung durchführen. Bestanden: Datum eintragen und die nächste Prüfung aus der Frist berechnen.
 * Nicht bestanden: Frist bleibt, das Gerät geht in die Instandsetzung, der Mangel in den Kommentar.
 * Dieselbe bestandene Prüfung am selben Tag wird nicht doppelt eingetragen.
 */
export function performInspection(ctx: Ctx, materialId: number, typeId: number, input: InspectionInput): InspectionScanResult {
  return transaction(ctx.db, () => {
    const m = getMaterial(ctx.db, materialId);
    if (m.status === 'retired') throw conflict(`${materialIdent(m)} „${m.name}“ ist ausgemustert.`);
    const type = ctx.db.prepare('SELECT id, name, interval_value, interval_unit FROM inspection_types WHERE id = ?').get(typeId) as
      | { id: number; name: string; interval_value: number; interval_unit: IntervalUnit }
      | undefined;
    if (!type) throw notFound('Prüfart nicht gefunden.');
    const at = nowIso();
    const date = input.date ?? todayIso(new Date(at));
    if (date > todayIso(new Date(at))) throw badRequest('Das Prüfdatum darf nicht in der Zukunft liegen.');
    const result = input.result ?? 'passed';
    const note = (input.note ?? '').trim();

    if (result === 'passed') {
      const same = ctx.db
        .prepare(`SELECT id FROM inspection_records WHERE material_id = ? AND type_id = ? AND done_on = ? AND result = 'passed' ORDER BY id DESC LIMIT 1`)
        .get(materialId, typeId, date) as { id: number } | undefined;
      if (same) return { record: getRecord(ctx.db, same.id), duplicate: true, added: false, material: m };
    }

    const before = ctx.db.prepare('SELECT last_done, next_due FROM material_inspections WHERE material_id = ? AND type_id = ?').get(materialId, typeId) as
      | { last_done: string | null; next_due: string | null }
      | undefined;
    let nextDue = before?.next_due ?? null;
    if (result === 'passed') {
      nextDue = input.nextDue ?? addInterval(date, type.interval_value, type.interval_unit);
      if (nextDue <= date) throw badRequest('Die nächste Prüfung muss nach dem Prüfdatum liegen.');
      ctx.db
        .prepare(
          `INSERT INTO material_inspections (material_id, type_id, last_done, next_due) VALUES (?, ?, ?, ?)
           ON CONFLICT(material_id, type_id) DO UPDATE SET last_done = excluded.last_done, next_due = excluded.next_due`,
        )
        .run(materialId, typeId, date, nextDue);
    }
    const added = result === 'passed' && !before;

    // Nicht bestanden: Instandsetzung, Mangel an den Kommentar
    let prevStatus: MaterialStatus | null = null;
    if (result === 'failed') {
      appendMaterialComment(ctx, materialId, `${dateDe(date)} ${type.name} nicht bestanden${note ? `: ${note}` : ''}`, at);
      if (m.status !== 'repair') {
        prevStatus = m.status;
        ctx.db.prepare(`UPDATE materials SET status = 'repair' WHERE id = ?`).run(materialId);
        addMovement(ctx, {
          type: 'status',
          materialId,
          materialNumber: m.number,
          materialName: m.name,
          quantity: 0,
          note: `${MATERIAL_STATUS_LABELS[m.status]} → ${MATERIAL_STATUS_LABELS.repair} – ${type.name} nicht bestanden`,
          at,
        });
      }
    }
    ctx.db.prepare('UPDATE materials SET updated_at = ? WHERE id = ?').run(at, materialId);

    const id = Number(
      ctx.db
        .prepare(
          `INSERT INTO inspection_records (material_id, material_number, material_ident, material_name, type_id, type_name, done_on, result,
             next_due, added, prev_last_done, prev_next_due, prev_status, note, user_name, at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          materialId,
          m.number,
          materialIdent(m),
          m.name,
          typeId,
          type.name,
          date,
          result,
          nextDue,
          added ? 1 : 0,
          before?.last_done ?? null,
          before?.next_due ?? null,
          prevStatus,
          note,
          ctx.userName,
          at,
        ).lastInsertRowid,
    );
    const due = nextDue ? `, nächste ${dateDe(nextDue)}` : '';
    addMovement(ctx, {
      type: 'inspection',
      materialId,
      materialNumber: m.number,
      materialName: m.name,
      quantity: 0,
      note: [
        result === 'passed'
          ? `${type.name} am ${dateDe(date)} (Frist ${intervalLabel(type.interval_value, type.interval_unit)}${due})`
          : `${type.name} am ${dateDe(date)} nicht bestanden`,
        note,
      ]
        .filter(Boolean)
        .join(' – '),
      at,
    });
    audit(ctx, 'inspection', 'material', materialId, `${materialIdent(m)}: ${type.name} ${result === 'passed' ? 'durchgeführt' : 'nicht bestanden'}`);
    return { record: getRecord(ctx.db, id), duplicate: false, added, material: getMaterial(ctx.db, materialId) };
  });
}

/** Letzte Prüfung zurücknehmen (z. B. falsches Gerät gescannt): Stand davor wiederherstellen. */
export function undoInspection(ctx: Ctx, recordId: number): void {
  transaction(ctx.db, () => {
    const row = ctx.db.prepare(`${RECORD_SELECT} WHERE r.id = ?`).get(recordId) as RecordRow | undefined;
    if (!row) throw notFound('Prüfung nicht gefunden.');
    if (row.latest !== 1 || row.material_id === null || row.type_id === null) {
      throw conflict('Nur die letzte Prüfung dieser Art an einem Gerät kann zurückgenommen werden.');
    }
    const m = getMaterial(ctx.db, row.material_id);
    const at = nowIso();
    if (row.result === 'passed') {
      if (row.added) ctx.db.prepare('DELETE FROM material_inspections WHERE material_id = ? AND type_id = ?').run(row.material_id, row.type_id);
      else
        ctx.db
          .prepare('UPDATE material_inspections SET last_done = ?, next_due = ? WHERE material_id = ? AND type_id = ?')
          .run(row.prev_last_done, row.prev_next_due, row.material_id, row.type_id);
    } else if (
      row.prev_status &&
      m.status === 'repair' &&
      m.issuedQty === 0 &&
      !ctx.db.prepare('SELECT 1 FROM workshop_items WHERE material_id = ? AND returned_at IS NULL').get(m.id)
    ) {
      ctx.db.prepare('UPDATE materials SET status = ? WHERE id = ?').run(row.prev_status, row.material_id);
      addMovement(ctx, {
        type: 'status',
        materialId: m.id,
        materialNumber: m.number,
        materialName: m.name,
        quantity: 0,
        note: `${MATERIAL_STATUS_LABELS.repair} → ${MATERIAL_STATUS_LABELS[row.prev_status]} – Prüfung zurückgenommen`,
        at,
      });
    }
    ctx.db.prepare('DELETE FROM inspection_records WHERE id = ?').run(recordId);
    ctx.db.prepare('UPDATE materials SET updated_at = ? WHERE id = ?').run(at, m.id);
    addMovement(ctx, {
      type: 'inspection',
      materialId: m.id,
      materialNumber: m.number,
      materialName: m.name,
      quantity: 0,
      note: `${row.type_name} vom ${dateDe(row.done_on)} zurückgenommen`,
      at,
    });
    audit(ctx, 'inspection-undo', 'material', m.id, `${materialIdent(m)}: ${row.type_name} vom ${dateDe(row.done_on)} zurückgenommen`);
  });
}

export interface InspectionFilter {
  typeId?: number | null;
  vehicleId?: number | null;
  categoryId?: number | null;
  locationId?: number | null;
}

/**
 * Fällige Prüfungen bis zum Stichtag (überfällige eingeschlossen) sowie Prüfungen ohne Termin
 * („noch nie geprüft“). Ohne Stichtag: alle. Ausgemustertes zählt nicht.
 */
export function dueInspections(db: DB, filter: InspectionFilter & { until?: string | null } = {}): DueInspection[] {
  const where = [`m.status != 'retired'`];
  const params: (string | number)[] = [];
  if (filter.until) {
    where.push('(mi.next_due IS NULL OR mi.next_due <= ?)');
    params.push(filter.until);
  }
  for (const [col, value] of [
    ['mi.type_id', filter.typeId],
    ['m.vehicle_id', filter.vehicleId],
    ['m.category_id', filter.categoryId],
    ['m.location_id', filter.locationId],
  ] as const) {
    if (value) {
      where.push(`${col} = ?`);
      params.push(value);
    }
  }
  const rows = db
    .prepare(
      `SELECT m.id AS material_id, m.number, m.serial_number, m.supply_number, m.name, m.category_id, m.vehicle_id, m.location_id, m.status,
         EXISTS (SELECT 1 FROM issue_lines l WHERE l.material_id = m.id AND l.consumed = 0 AND l.returned_qty < l.quantity) AS issued,
         t.id AS type_id, t.name AS type_name, t.interval_value, t.interval_unit, mi.last_done, mi.next_due
       FROM material_inspections mi JOIN materials m ON m.id = mi.material_id JOIN inspection_types t ON t.id = mi.type_id
       WHERE ${where.join(' AND ')}
       ORDER BY mi.next_due IS NOT NULL, mi.next_due, m.name COLLATE NOCASE, m.seq LIMIT 5000`,
    )
    .all(...params) as {
    material_id: number;
    number: string;
    serial_number: string;
    supply_number: string;
    name: string;
    category_id: number | null;
    vehicle_id: number | null;
    location_id: number | null;
    status: MaterialStatus;
    issued: number;
    type_id: number;
    type_name: string;
    interval_value: number;
    interval_unit: IntervalUnit;
    last_done: string | null;
    next_due: string | null;
  }[];
  return rows.map((r) => ({
    materialId: r.material_id,
    materialNumber: r.number,
    materialIdent: materialIdent({ serialNumber: r.serial_number, supplyNumber: r.supply_number, number: r.number }),
    materialName: r.name,
    categoryId: r.category_id,
    vehicleId: r.vehicle_id,
    locationId: r.location_id,
    status: r.status,
    issued: r.issued === 1,
    typeId: r.type_id,
    typeName: r.type_name,
    intervalValue: r.interval_value,
    intervalUnit: r.interval_unit,
    lastDone: r.last_done,
    nextDue: r.next_due,
  }));
}

/** Prüfprotokoll: durchgeführte Prüfungen im Zeitraum, neueste zuerst. */
export function listInspectionRecords(
  db: DB,
  filter: InspectionFilter & { from?: string | null; to?: string | null; materialId?: number | null; result?: InspectionResult | null; limit?: number } = {},
): InspectionRecord[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.from) {
    where.push('r.done_on >= ?');
    params.push(filter.from);
  }
  if (filter.to) {
    where.push('r.done_on <= ?');
    params.push(filter.to);
  }
  if (filter.result) {
    where.push('r.result = ?');
    params.push(filter.result);
  }
  for (const [col, value] of [
    ['r.type_id', filter.typeId],
    ['r.material_id', filter.materialId],
  ] as const) {
    if (value) {
      where.push(`${col} = ?`);
      params.push(value);
    }
  }
  // Fahrzeug, Kategorie, Lagerort: heutige Zuordnung des Geräts
  for (const [col, value] of [
    ['vehicle_id', filter.vehicleId],
    ['category_id', filter.categoryId],
    ['location_id', filter.locationId],
  ] as const) {
    if (value) {
      where.push(`r.material_id IN (SELECT id FROM materials WHERE ${col} = ?)`);
      params.push(value);
    }
  }
  params.push(Math.min(filter.limit ?? 5000, 20000));
  return (
    db.prepare(`${RECORD_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY r.done_on DESC, r.id DESC LIMIT ?`).all(...params) as unknown as RecordRow[]
  ).map(toRecord);
}
