/**
 * Vormerkungen: Ausgabe oder Leihe für einen späteren Tag.
 *
 * Vorgemerktes Material bleibt im Bestand und verfügbar (es liegt ja noch in der Kammer), wird aber
 * überall als vorgemerkt angezeigt. Erst am Ausgabetag entsteht daraus die Ausgabeliste bzw. Leihe
 * (`createIssue` mit `reservationId`); dabei darf ein Gerät durch ein gleichartiges ersetzt werden.
 *
 * Zeitraum einer Vormerkung: geplanter Ausgabetag bis Rückgabedatum (ohne Rückgabedatum nur der
 * Ausgabetag). Eine nicht ausgegebene Vormerkung gilt bis heute weiter, bis sie ausgegeben oder
 * storniert wird.
 * - Zwei Vormerkungen für dasselbe Gerät dürfen sich nicht überschneiden (Mengenartikel: höchstens
 *   der Bestand).
 * - Wer vorgemerktes Material normal ausgibt, wird gewarnt und muss bestätigen (`issueConflicts`).
 */
import { sheetNumberFor } from '../shared/issueSheet';
import { formatDate as formatDateDe } from '../shared/labelLayout';
import { materialIdent } from '../shared/materialInfo';
import type {
  AccessoryQty,
  CalendarReservation,
  Issue,
  IssueKind,
  Material,
  Reservation,
  ReservationConflict,
  ReservationInput,
  ReservationLine,
  ReservationLineInput,
  ReservationsDue,
  ReservationStatus,
} from '../shared/types';
import { audit, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { buildAccessories, todayIso } from './issues';
import { availableQty, getMaterial, likePattern } from './materials';
import { badRequest, conflict, notFound, parseJson } from './validate';

export const RESERVATION_PREFIX = 'VM-';

interface ReservationRow {
  id: number;
  number: string;
  kind: IssueKind;
  planned_date: string;
  return_date: string | null;
  unit_name: string;
  purpose: string;
  note: string;
  recipients: string;
  status: ReservationStatus;
  issue_id: number | null;
  issue_number: string | null;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  closed_at: string | null;
  closed_by: string;
}

interface LineRow {
  id: number;
  reservation_id: number;
  material_id: number | null;
  material_name: string;
  material_ident: string;
  unit: string;
  quantity: number;
  recipient: string;
  sheet_name: string;
  sheet_number: string;
  accessories: string;
}

const SELECT = `SELECT r.*, (SELECT i.number FROM issues i WHERE i.id = r.issue_id) AS issue_number FROM reservations r`;

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function toLine(r: LineRow): ReservationLine {
  return {
    id: r.id,
    materialId: r.material_id,
    materialName: r.material_name,
    materialIdent: r.material_ident,
    unit: r.unit,
    quantity: r.quantity,
    recipient: r.recipient,
    sheetName: r.sheet_name,
    sheetNumber: r.sheet_number,
    accessories: parseJson<AccessoryQty[]>(r.accessories, []),
  };
}

function toReservation(r: ReservationRow, lines: ReservationLine[]): Reservation {
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    plannedDate: r.planned_date,
    returnDate: r.return_date,
    unitName: r.unit_name,
    purpose: r.purpose,
    note: r.note,
    recipients: r.recipients,
    status: r.status,
    issueId: r.issue_id,
    issueNumber: r.issue_number ?? '',
    lines,
    createdAt: r.created_at,
    createdBy: r.created_by,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by,
    closedAt: r.closed_at,
    closedBy: r.closed_by,
  };
}

function linesOf(db: DB, ids: number[]): Map<number, ReservationLine[]> {
  const out = new Map<number, ReservationLine[]>(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(`SELECT * FROM reservation_lines WHERE reservation_id IN (${chunk.map(() => '?').join(',')}) ORDER BY id`)
      .all(...chunk) as unknown as LineRow[];
    for (const r of rows) out.get(r.reservation_id)?.push(toLine(r));
  }
  return out;
}

export function getReservation(db: DB, id: number): Reservation {
  const row = db.prepare(`${SELECT} WHERE r.id = ?`).get(id) as ReservationRow | undefined;
  if (!row) throw notFound('Vormerkung nicht gefunden.');
  return toReservation(row, linesOf(db, [id]).get(id)!);
}

export interface ReservationFilter {
  status?: ReservationStatus | 'all';
  search?: string;
  materialId?: number | null;
  limit?: number;
}

/** Offene zuerst (nächster Ausgabetag oben), danach erledigte und stornierte (neueste oben). */
export function listReservations(db: DB, filter: ReservationFilter = {}): Reservation[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const status = filter.status ?? 'open';
  if (status !== 'all') {
    where.push('r.status = ?');
    params.push(status);
  }
  if (filter.materialId) {
    where.push('EXISTS (SELECT 1 FROM reservation_lines rl WHERE rl.reservation_id = r.id AND rl.material_id = ?)');
    params.push(filter.materialId);
  }
  const search = (filter.search ?? '').trim();
  for (const term of search ? search.split(/\s+/).slice(0, 5) : []) {
    const p = likePattern(term);
    where.push(`(r.number LIKE ? ESCAPE '\\' OR r.recipients LIKE ? ESCAPE '\\' OR r.purpose LIKE ? ESCAPE '\\' OR r.unit_name LIKE ? ESCAPE '\\'
      OR r.note LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM reservation_lines rl WHERE rl.reservation_id = r.id
        AND (rl.material_ident LIKE ? ESCAPE '\\' OR rl.material_name LIKE ? ESCAPE '\\' OR rl.recipient LIKE ? ESCAPE '\\')))`);
    params.push(p, p, p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 500, 5000));
  const rows = db
    .prepare(
      `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY (r.status <> 'open'), CASE WHEN r.status = 'open' THEN r.planned_date END, COALESCE(r.closed_at, r.created_at) DESC, r.id DESC LIMIT ?`,
    )
    .all(...params) as unknown as ReservationRow[];
  const lines = linesOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toReservation(r, lines.get(r.id) ?? []));
}

// ---------------------------------------------------------------------------
// Überschneidungen
// ---------------------------------------------------------------------------

interface OpenLineRow {
  reservation_id: number;
  number: string;
  kind: IssueKind;
  planned_date: string;
  return_date: string | null;
  recipient: string;
  quantity: number;
  material_id: number;
}

/** Offene vorgemerkte Zeilen eines Materials (ohne die Vormerkung `excludeId`). */
function openLinesFor(db: DB, materialId: number, excludeId: number | null): OpenLineRow[] {
  return db
    .prepare(
      `SELECT rl.reservation_id, r.number, r.kind, r.planned_date, r.return_date, rl.recipient, rl.quantity, rl.material_id
       FROM reservation_lines rl JOIN reservations r ON r.id = rl.reservation_id
       WHERE rl.material_id = ? AND r.status = 'open' AND r.id != ? ORDER BY r.planned_date, r.id`,
    )
    .all(materialId, excludeId ?? 0) as unknown as OpenLineRow[];
}

/** Ende des Zeitraums einer offenen Vormerkung: Rückgabe, sonst Ausgabetag; nicht ausgegeben gilt sie bis heute. */
function effectiveEnd(r: Pick<OpenLineRow, 'planned_date' | 'return_date'>, today: string): string {
  const end = r.return_date ?? r.planned_date;
  return end < today ? today : end;
}

const overlaps = (r: Pick<OpenLineRow, 'planned_date' | 'return_date'>, from: string, to: string | null, today: string) =>
  (to === null || r.planned_date <= to) && effectiveEnd(r, today) >= from;

function toConflict(r: OpenLineRow, m: Material): ReservationConflict {
  return {
    reservationId: r.reservation_id,
    number: r.number,
    kind: r.kind,
    plannedDate: r.planned_date,
    returnDate: r.return_date,
    recipient: r.recipient,
    materialId: m.id,
    materialIdent: materialIdent(m),
    materialName: m.name,
    quantity: r.quantity,
  };
}

/**
 * Vorgemerktes Material, das eine Ausgabe ab heute (bis zur Frist bzw. Rückgabe) betreffen würde.
 * Einzelstück: jede Vormerkung, deren Zeitraum in die Ausgabe fällt. Mengenartikel: nur, wenn nach der
 * Ausgabe weniger übrig bliebe, als vorgemerkt ist.
 */
export function issueConflicts(
  db: DB,
  items: { materialId: number; quantity: number }[],
  dueAt: string | null,
  excludeReservationId: number | null = null,
  today = todayIso(),
): ReservationConflict[] {
  const wanted = new Map<number, number>();
  for (const i of items) wanted.set(i.materialId, r3((wanted.get(i.materialId) ?? 0) + i.quantity));
  const out: ReservationConflict[] = [];
  for (const [materialId, qty] of wanted) {
    const rows = openLinesFor(db, materialId, excludeReservationId).filter((r) => overlaps(r, today, dueAt, today));
    if (!rows.length) continue;
    const m = getMaterial(db, materialId);
    if (m.kind === 'bulk') {
      const reserved = rows.reduce((sum, r) => sum + r.quantity, 0);
      if (availableQty(m) - qty >= reserved) continue;
    }
    out.push(...rows.map((r) => toConflict(r, m)));
  }
  return out;
}

/** „SN-1 ist vorgemerkt: VM-2026-0001 ab 14.12.2026 (Muster)“ */
export function conflictText(list: ReservationConflict[]): string {
  const parts = list.slice(0, 5).map((c) => `${c.materialIdent} „${c.materialName}“: ${c.number} ab ${formatDateDe(c.plannedDate)}${c.recipient ? ` (${c.recipient})` : ''}`);
  return `Vorgemerkt – ${parts.join('; ')}${list.length > 5 ? ` und ${list.length - 5} weitere` : ''}.`;
}

/** Vor der Ausgabe: vorgemerktes Material nur nach Bestätigung (`ignore`). */
export function checkIssueConflicts(
  db: DB,
  items: { materialId: number; quantity: number }[],
  dueAt: string | null,
  excludeReservationId: number | null,
  ignore: boolean,
): void {
  if (ignore) return;
  const list = issueConflicts(db, items, dueAt, excludeReservationId);
  if (list.length) throw conflict(`${conflictText(list)} Trotzdem ausgeben? Dann bitte bestätigen.`);
}

/** Ausmustern und Löschen nur, wenn das Material nicht vorgemerkt ist. */
export function assertNotReserved(db: DB, materialId: number, action: string): void {
  const r = openLinesFor(db, materialId, null)[0];
  if (r) {
    throw conflict(
      `Das Material ist vorgemerkt (${r.number} ab ${formatDateDe(r.planned_date)}) und kann nicht ${action} werden. Bitte zuerst die Vormerkung ändern oder stornieren.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Anlegen, ändern, stornieren
// ---------------------------------------------------------------------------

function validate(ctx: Ctx, input: ReservationInput, excludeId: number | null, today: string): Map<number, Material> {
  if (!input.lines.length) throw badRequest('Bitte mindestens ein Material hinzufügen.');
  if (input.lines.length > 500) throw badRequest('Zu viele Zeilen (höchstens 500).');
  if (input.plannedDate < today) throw badRequest('Der Ausgabetag liegt in der Vergangenheit.');
  const loan = input.kind === 'loan';
  if (loan && !input.returnDate) throw badRequest('Bitte angeben, bis wann die Leihe zurückgegeben wird.');
  if (input.returnDate && input.returnDate < input.plannedDate) throw badRequest('Das Rückgabedatum liegt vor dem Ausgabetag.');
  if (loan && input.lines.some((l) => !l.recipient.trim())) throw badRequest('Bitte den Entleiher angeben.');

  const wanted = new Map<number, number>();
  for (const l of input.lines) wanted.set(l.materialId, r3((wanted.get(l.materialId) ?? 0) + l.quantity));
  const materials = new Map<number, Material>();
  for (const [materialId, qty] of wanted) {
    const m = getMaterial(ctx.db, materialId);
    const who = `${materialIdent(m)} „${m.name}“`;
    if (m.status === 'retired') throw conflict(`${who} ist ausgemustert und kann nicht vorgemerkt werden.`);
    if (loan && m.consumable) throw badRequest(`${who} ist Verbrauchsmaterial und kann nicht verliehen werden.`);
    if (input.lines.some((l) => l.materialId === materialId && !(l.quantity > 0))) throw badRequest(`${who}: Menge muss größer als 0 sein.`);
    const others = openLinesFor(ctx.db, materialId, excludeId).filter((r) => overlaps(r, input.plannedDate, input.returnDate ?? input.plannedDate, today));
    if (m.kind === 'single') {
      if (qty !== 1) throw badRequest(`${who} ist ein Einzelstück und kann nur einmal vorgemerkt werden.`);
      const o = others[0];
      if (o) {
        throw conflict(
          `${who} ist für diesen Zeitraum schon vorgemerkt (${o.number} ab ${formatDateDe(o.planned_date)}${o.return_date ? ` bis ${formatDateDe(o.return_date)}` : ''}${o.recipient ? `, ${o.recipient}` : ''}).`,
        );
      }
    } else {
      const reserved = others.reduce((sum, r) => sum + r.quantity, 0);
      if (reserved + qty > m.quantity) {
        throw conflict(`${who}: im Zeitraum sind nur noch ${r3(Math.max(0, m.quantity - reserved))} ${m.unit} frei (${r3(reserved)} schon vorgemerkt).`);
      }
    }
    materials.set(materialId, m);
  }
  return materials;
}

function recipientsOf(lines: Pick<ReservationLineInput, 'recipient'>[]): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const l of lines) {
    const name = l.recipient.trim();
    const key = name.toLocaleLowerCase('de');
    if (name && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names.join(', ').slice(0, 500);
}

function insertLines(ctx: Ctx, reservationId: number, input: ReservationInput, materials: Map<number, Material>): void {
  const insert = ctx.db.prepare(
    `INSERT INTO reservation_lines (reservation_id, material_id, material_name, material_ident, unit, quantity, recipient, sheet_name, sheet_number, accessories)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of input.lines) {
    const m = materials.get(l.materialId)!;
    // Zubehör wie bei der Ausgabe prüfen (Zubehörart der Kategorie, höchstens so viel wie am Gerät)
    const accessories = m.consumable ? [] : buildAccessories(ctx.db, m, l.quantity, l.accessories).map((a) => ({ typeId: a.typeId, qty: a.qty }));
    insert.run(
      reservationId,
      m.id,
      m.name,
      materialIdent(m),
      m.unit,
      l.quantity,
      l.recipient.trim(),
      l.sheetName?.trim() || m.name,
      l.sheetNumber?.trim() || sheetNumberFor(m),
      JSON.stringify(accessories),
    );
  }
}

const countLabel = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describe(r: Pick<Reservation, 'number' | 'kind' | 'plannedDate' | 'recipients'>, lines: number): string {
  return `${r.kind === 'loan' ? 'Leihe vorgemerkt' : 'Ausgabe vorgemerkt'}: ${r.number} für ${formatDateDe(r.plannedDate)}, ${countLabel(lines, 'Zeile', 'Zeilen')}${
    r.recipients ? ` an ${r.recipients}` : ''
  }`;
}

export function createReservation(ctx: Ctx, input: ReservationInput): Reservation {
  return transaction(ctx.db, () => {
    const today = todayIso();
    const materials = validate(ctx, input, null, today);
    const at = nowIso();
    const year = at.slice(0, 4);
    const number = `${RESERVATION_PREFIX}${year}-${String(nextCounter(ctx, `reservation-${year}`)).padStart(4, '0')}`;
    if (ctx.db.prepare('SELECT 1 FROM reservations WHERE number = ?').get(number)) throw conflict(`Die Nummer ${number} ist schon vergeben.`);
    const recipients = recipientsOf(input.lines);
    const id = Number(
      ctx.db
        .prepare(
          `INSERT INTO reservations (number, kind, planned_date, return_date, unit_name, purpose, note, recipients, status,
             created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
        )
        .run(number, input.kind, input.plannedDate, input.returnDate, input.unitName, input.purpose, input.note, recipients, at, ctx.userName, at, ctx.userName)
        .lastInsertRowid,
    );
    insertLines(ctx, id, input, materials);
    audit(ctx, 'reserve', 'reservation', id, describe({ number, kind: input.kind, plannedDate: input.plannedDate, recipients }, input.lines.length));
    return getReservation(ctx.db, id);
  });
}

function openReservation(db: DB, id: number): Reservation {
  const r = getReservation(db, id);
  if (r.status === 'issued') throw conflict(`Die Vormerkung ${r.number} ist schon ausgegeben (${r.issueNumber || 'Ausgabe'}).`);
  if (r.status === 'cancelled') throw conflict(`Die Vormerkung ${r.number} ist storniert.`);
  return r;
}

/** Vormerkung ändern: Kopfangaben und alle Zeilen werden ersetzt. */
export function updateReservation(ctx: Ctx, id: number, input: ReservationInput): Reservation {
  return transaction(ctx.db, () => {
    const before = openReservation(ctx.db, id);
    if (input.kind !== before.kind) throw badRequest('Die Art der Vormerkung (Ausgabe oder Leihe) kann nicht geändert werden.');
    const today = todayIso();
    // Ein schon vergangener Ausgabetag darf stehen bleiben (nicht abgeholt), ein neuer muss ab heute sein
    const keepPast = input.plannedDate === before.plannedDate && before.plannedDate < today;
    const materials = validate(ctx, keepPast ? { ...input, plannedDate: today } : input, id, today);
    const at = nowIso();
    const recipients = recipientsOf(input.lines);
    ctx.db
      .prepare(
        `UPDATE reservations SET planned_date = ?, return_date = ?, unit_name = ?, purpose = ?, note = ?, recipients = ?, updated_at = ?, updated_by = ?
         WHERE id = ?`,
      )
      .run(input.plannedDate, input.returnDate, input.unitName, input.purpose, input.note, recipients, at, ctx.userName, id);
    ctx.db.prepare('DELETE FROM reservation_lines WHERE reservation_id = ?').run(id);
    insertLines(ctx, id, input, materials);
    const changes: string[] = [];
    if (input.plannedDate !== before.plannedDate) changes.push(`Ausgabetag ${formatDateDe(before.plannedDate)} → ${formatDateDe(input.plannedDate)}`);
    if (input.returnDate !== before.returnDate) changes.push(`Rückgabe ${input.returnDate ? formatDateDe(input.returnDate) : 'ohne'}`);
    if (input.lines.length !== before.lines.length) changes.push(countLabel(input.lines.length, 'Zeile', 'Zeilen'));
    audit(ctx, 'update', 'reservation', id, `Vormerkung ${before.number} geändert${changes.length ? `: ${changes.join(', ')}` : ''}`);
    return getReservation(ctx.db, id);
  });
}

export function cancelReservation(ctx: Ctx, id: number, reason: string): Reservation {
  return transaction(ctx.db, () => {
    const r = openReservation(ctx.db, id);
    const at = nowIso();
    ctx.db
      .prepare(`UPDATE reservations SET status = 'cancelled', closed_at = ?, closed_by = ?, note = ? WHERE id = ?`)
      .run(at, ctx.userName, reason ? [r.note, `Storniert: ${reason}`].filter(Boolean).join('\n').slice(0, 2000) : r.note, id);
    audit(ctx, 'cancel', 'reservation', id, `Vormerkung ${r.number} storniert${reason ? `: ${reason}` : ''}`);
    return getReservation(ctx.db, id);
  });
}

/** Prüft vor der Ausgabe, ob die Vormerkung noch offen ist und zur Art passt. */
export function checkReservationForIssue(db: DB, id: number, kind: IssueKind): Reservation {
  const r = openReservation(db, id);
  if (r.kind !== kind) throw badRequest(`Die Vormerkung ${r.number} ist für eine ${r.kind === 'loan' ? 'Leihe' : 'Ausgabe'}.`);
  return r;
}

/** Nach der Ausgabe (in derselben Transaktion): Vormerkung als ausgegeben abschließen. */
export function closeReservation(ctx: Ctx, reservation: Reservation, issue: Issue): void {
  const at = nowIso();
  ctx.db.prepare(`UPDATE reservations SET status = 'issued', issue_id = ?, closed_at = ?, closed_by = ? WHERE id = ?`).run(issue.id, at, ctx.userName, reservation.id);
  const issuedIds = new Set(issue.lines.map((l) => l.materialId));
  const left = reservation.lines.filter((l) => l.materialId !== null && !issuedIds.has(l.materialId)).map((l) => l.materialIdent || l.materialName);
  audit(
    ctx,
    'issue',
    'reservation',
    reservation.id,
    `Vormerkung ${reservation.number} ausgegeben als ${issue.number}${left.length ? ` (nicht ausgegeben: ${left.slice(0, 10).join(', ')}${left.length > 10 ? ' …' : ''})` : ''}`,
  );
}

// ---------------------------------------------------------------------------
// Kalender und Hinweise
// ---------------------------------------------------------------------------

interface CalendarRow {
  id: number;
  number: string;
  kind: IssueKind;
  recipients: string;
  purpose: string;
  planned_date: string;
  return_date: string | null;
  lines: number;
}

const toCalendar = (r: CalendarRow): CalendarReservation => ({
  id: r.id,
  number: r.number,
  kind: r.kind,
  recipients: r.recipients,
  purpose: r.purpose,
  lines: r.lines,
  plannedDate: r.planned_date,
  returnDate: r.return_date,
});

/** Offene Vormerkungen nach Ausgabetag (`where` über r.planned_date). */
export function openReservationsBy(db: DB, where: string, params: string[]): CalendarReservation[] {
  return (
    db
      .prepare(
        `SELECT r.id, r.number, r.kind, r.recipients, r.purpose, r.planned_date, r.return_date,
           (SELECT COUNT(*) FROM reservation_lines rl WHERE rl.reservation_id = r.id) AS lines
         FROM reservations r WHERE r.status = 'open' AND ${where} ORDER BY r.planned_date, r.id`,
      )
      .all(...params) as unknown as CalendarRow[]
  ).map(toCalendar);
}

/** Für Kopfleiste und Menü: nicht abgeholt, heute und morgen. */
export function reservationsDue(db: DB, today = todayIso()): ReservationsDue {
  return {
    overdue: openReservationsBy(db, 'r.planned_date < ?', [today]),
    today: openReservationsBy(db, 'r.planned_date = ?', [today]),
    tomorrow: openReservationsBy(db, 'r.planned_date = ?', [addDays(today, 1)]),
  };
}
