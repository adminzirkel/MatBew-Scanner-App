/**
 * Empfänger (Personen, an die Material ausgegeben wird).
 */
import type { Person, PersonInput } from '../shared/types';
import { audit, type Ctx } from './common';
import { nowIso, type DB } from './db';
import { likePattern } from './materials';
import { bool, conflict, notFound, obj, str } from './validate';

interface PersonRow {
  id: number;
  rank: string;
  first_name: string;
  last_name: string;
  unit: string;
  personnel_no: string;
  phone: string;
  email: string;
  badge: string;
  note: string;
  active: number;
  open_items: number;
}

const PERSON_SELECT = `
  SELECT p.*, COALESCE((SELECT SUM(l.quantity - l.returned_qty) FROM issue_lines l JOIN issues i ON i.id = l.issue_id
    WHERE i.person_id = p.id AND l.consumed = 0 AND l.returned_qty < l.quantity), 0) AS open_items
  FROM persons p`;

function toPerson(r: PersonRow): Person {
  return {
    id: r.id,
    rank: r.rank,
    firstName: r.first_name,
    lastName: r.last_name,
    unit: r.unit,
    personnelNo: r.personnel_no,
    phone: r.phone,
    email: r.email,
    badge: r.badge,
    note: r.note,
    active: r.active === 1,
    openItems: Math.round(r.open_items * 1000) / 1000,
  };
}

/** Anzeigename: „Hptm Max Mustermann“. */
export function personName(p: Pick<Person, 'rank' | 'firstName' | 'lastName'>): string {
  return [p.rank, p.firstName, p.lastName].filter(Boolean).join(' ');
}

export function getPerson(db: DB, id: number): Person {
  const row = db.prepare(`${PERSON_SELECT} WHERE p.id = ?`).get(id) as PersonRow | undefined;
  if (!row) throw notFound('Person nicht gefunden.');
  return toPerson(row);
}

export function listPersons(db: DB, opts: { search?: string; includeInactive?: boolean } = {}): Person[] {
  const where: string[] = [];
  const params: string[] = [];
  if (!opts.includeInactive) where.push('p.active = 1');
  for (const term of (opts.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(p.first_name LIKE ? ESCAPE '\\' OR p.last_name LIKE ? ESCAPE '\\' OR p.rank LIKE ? ESCAPE '\\'
      OR p.unit LIKE ? ESCAPE '\\' OR p.personnel_no LIKE ? ESCAPE '\\' OR p.badge LIKE ? ESCAPE '\\')`);
    params.push(p, p, p, p, p, p);
  }
  const sql = `${PERSON_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY p.last_name COLLATE NOCASE, p.first_name COLLATE NOCASE LIMIT 5000`;
  return (db.prepare(sql).all(...params) as unknown as PersonRow[]).map(toPerson);
}

export function findPersonByBadge(db: DB, badge: string): Person | null {
  const b = badge.trim();
  if (!b) return null;
  const row = db.prepare(`${PERSON_SELECT} WHERE p.active = 1 AND p.badge != '' AND (p.badge = ? OR UPPER(p.badge) = UPPER(?))`).get(b, b) as
    | PersonRow
    | undefined;
  return row ? toPerson(row) : null;
}

export function parsePersonInput(body: unknown): PersonInput {
  const b = obj(body);
  return {
    rank: str(b.rank, { max: 50 }),
    firstName: str(b.firstName, { max: 100 }),
    lastName: str(b.lastName, { required: 'Nachname', max: 100 }),
    unit: str(b.unit, { max: 200 }),
    personnelNo: str(b.personnelNo, { max: 100 }),
    phone: str(b.phone, { max: 100 }),
    email: str(b.email, { max: 200 }),
    badge: str(b.badge, { max: 200 }),
    note: str(b.note, { max: 2000 }),
    active: b.active === undefined ? true : bool(b.active),
  };
}

function checkBadge(db: DB, badge: string, exceptId: number): void {
  if (!badge) return;
  const other = db.prepare(`SELECT id FROM persons WHERE badge = ? AND id != ? AND active = 1`).get(badge, exceptId);
  if (other) throw conflict('Diese Ausweisnummer ist bereits einer anderen Person zugeordnet.');
}

/** Eine Person anlegen (ohne Protokolleintrag – den schreibt der Aufrufer). */
export function insertPerson(ctx: Ctx, input: PersonInput): number {
  checkBadge(ctx.db, input.badge, 0);
  const at = nowIso();
  const result = ctx.db
    .prepare(
      `INSERT INTO persons (rank, first_name, last_name, unit, personnel_no, phone, email, badge, note, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(input.rank, input.firstName, input.lastName, input.unit, input.personnelNo, input.phone, input.email, input.badge, input.note, at, at);
  return Number(result.lastInsertRowid);
}

export function createPerson(ctx: Ctx, input: PersonInput): Person {
  const person = getPerson(ctx.db, insertPerson(ctx, input));
  audit(ctx, 'create', 'person', person.id, `${personName(person)} angelegt`);
  return person;
}

export function updatePerson(ctx: Ctx, id: number, input: PersonInput): Person {
  const before = getPerson(ctx.db, id);
  checkBadge(ctx.db, input.badge, id);
  ctx.db
    .prepare(
      `UPDATE persons SET rank = ?, first_name = ?, last_name = ?, unit = ?, personnel_no = ?, phone = ?, email = ?, badge = ?, note = ?,
        active = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      input.rank,
      input.firstName,
      input.lastName,
      input.unit,
      input.personnelNo,
      input.phone,
      input.email,
      input.badge,
      input.note,
      input.active === false ? 0 : 1,
      nowIso(),
      id,
    );
  const person = getPerson(ctx.db, id);
  audit(ctx, 'update', 'person', id, `${personName(before)} geändert${input.active === false ? ' (deaktiviert)' : ''}`);
  return person;
}
