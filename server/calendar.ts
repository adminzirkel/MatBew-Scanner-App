/**
 * Kalender: eigene Termine (auch wiederkehrend) und Fristen aus den Daten.
 *
 * Fristen (Materialausgabelisten, Leihen, Prüfungen) werden nicht gespeichert, sondern bei jeder
 * Abfrage berechnet und je Tag zusammengefasst. Von einer Terminreihe wird nur die Regel
 * gespeichert; einzelne Termine, die abgesagt oder geändert wurden, stehen in
 * `calendar_exceptions`.
 */
import { holidaysBetween } from '../shared/holidays';
import { addDays, countBefore, describeRepeat, diffDays, isDate, isOccurrence, occurrences, type RepeatFreq, type RepeatRule } from '../shared/recurrence';
import type {
  CalendarDay,
  CalendarDueInspections,
  CalendarDueIssue,
  CalendarEditScope,
  CalendarEvent,
  CalendarEventInput,
  CalendarException,
  CalendarLink,
  CalendarOccurrence,
  CalendarRange,
  CalendarStatus,
  IssueKind,
} from '../shared/types';
import { audit, getSettings, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { todayIso } from './issues';
import { openReservationsBy } from './reservations';
import { badRequest, color, int, notFound, obj, oneOf, optDate, optId, parseJson, str } from './validate';

/** Längster abfragbarer Zeitraum (Tage). */
const MAX_RANGE_DAYS = 400;
/** Längster mehrtägiger Termin (Tage). */
const MAX_SPAN_DAYS = 31;
/** Erinnerung höchstens so viele Tage vorher. */
export const MAX_REMINDER_DAYS = 30;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const dateDe = (iso: string) => iso.split('-').reverse().join('.');
const when = (date: string, time: string | null) => `${dateDe(date)}${time ? `, ${time} Uhr` : ''}`;

interface EventRow {
  id: number;
  title: string;
  start_date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string;
  note: string;
  color: string;
  repeat_rule: string | null;
  reminder_days: number | null;
  link: string | null;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
}

interface ExceptionRow {
  event_id: number;
  occurrence: string;
  cancelled: number;
  date: string | null;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  title: string | null;
  location: string | null;
  note: string | null;
}

const EVENT_COLUMNS = `id, title, start_date, end_date, start_time, end_time, location, note, color, repeat_rule, reminder_days, link,
  created_at, created_by, updated_at, updated_by`;

function toException(r: ExceptionRow): CalendarException {
  return {
    occurrence: r.occurrence,
    cancelled: r.cancelled === 1,
    date: r.date,
    endDate: r.end_date,
    startTime: r.start_time,
    endTime: r.end_time,
    title: r.title,
    location: r.location,
    note: r.note,
  };
}

function exceptionsOf(db: DB, ids: number[]): Map<number, CalendarException[]> {
  const out = new Map<number, CalendarException[]>();
  if (!ids.length) return out;
  const rows = db
    .prepare(`SELECT * FROM calendar_exceptions WHERE event_id IN (${ids.map(() => '?').join(',')}) ORDER BY occurrence`)
    .all(...ids) as unknown as ExceptionRow[];
  for (const r of rows) out.set(r.event_id, [...(out.get(r.event_id) ?? []), toException(r)]);
  return out;
}

function toEvent(r: EventRow, exceptions: CalendarException[]): CalendarEvent {
  return {
    id: r.id,
    title: r.title,
    date: r.start_date,
    endDate: r.end_date,
    startTime: r.start_time,
    endTime: r.end_time,
    location: r.location,
    note: r.note,
    color: r.color,
    repeat: parseJson<RepeatRule | null>(r.repeat_rule, null),
    reminderDays: r.reminder_days,
    link: parseJson<CalendarLink | null>(r.link, null),
    exceptions,
    createdAt: r.created_at,
    createdBy: r.created_by,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by,
  };
}

export function getEvent(db: DB, id: number): CalendarEvent {
  const row = db.prepare(`SELECT ${EVENT_COLUMNS} FROM calendar_events WHERE id = ?`).get(id) as EventRow | undefined;
  if (!row) throw notFound('Termin nicht gefunden.');
  return toEvent(row, exceptionsOf(db, [id]).get(id) ?? []);
}

// ---------------------------------------------------------------------------
// Eingaben prüfen
// ---------------------------------------------------------------------------

function optTime(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).slice(0, 5);
  if (!TIME_RE.test(s)) throw badRequest(`${label}: Uhrzeit als SS:MM angeben.`);
  return s;
}

function reqDate(value: unknown, label: string): string {
  const d = optDate(value, label);
  if (!d || !isDate(d)) throw badRequest(`${label} fehlt oder ist ungültig.`);
  return d;
}

export function parseRepeat(value: unknown, start: string): RepeatRule | null {
  if (value === null || value === undefined || value === '') return null;
  const b = obj(value);
  const freq = oneOf<RepeatFreq>(b.freq, ['daily', 'weekly', 'monthly', 'yearly'], 'Wiederholung');
  const rule: RepeatRule = { freq, interval: int(b.interval, 'Wiederholung alle …', { min: 1, max: 99, fallback: 1 }) };
  if (freq === 'weekly') {
    const days = Array.isArray(b.weekdays) ? b.weekdays.map((d) => int(d, 'Wochentag', { min: 1, max: 7 })) : [];
    rule.weekdays = [...new Set(days)].sort((x, y) => x - y);
    if (!rule.weekdays.length) throw badRequest('Bitte mindestens einen Wochentag wählen.');
  }
  if (freq === 'monthly') rule.monthly = oneOf(b.monthly, ['day', 'weekday'] as const, 'Monatlich', 'day');
  const until = optDate(b.until, 'Wiederholung bis');
  if (until) {
    if (until < start) throw badRequest('Wiederholung bis: liegt vor dem ersten Termin.');
    rule.until = until;
  }
  if (b.count !== undefined && b.count !== null && b.count !== '') rule.count = int(b.count, 'Anzahl der Termine', { min: 1, max: 999 });
  if (rule.until && rule.count) throw badRequest('Ende der Wiederholung: entweder ein Datum oder eine Anzahl.');
  if (!occurrences(start, rule, start, addDays(start, 3660)).length) throw badRequest('Die Wiederholung ergibt keinen Termin.');
  return rule;
}

function exists(db: DB, table: string, id: number | null): boolean {
  return id === null || !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
}

function parseLink(db: DB, value: unknown): CalendarLink | null {
  if (value === null || value === undefined || value === '') return null;
  const b = obj(value);
  const type = oneOf(b.type, ['inspection', 'stocktake'] as const, 'Verknüpfung');
  if (type === 'inspection') {
    const typeId = optId(b.typeId);
    if (!typeId || !exists(db, 'inspection_types', typeId)) throw badRequest('Verknüpfung: Prüfart unbekannt.');
    const vehicleId = optId(b.vehicleId);
    const categoryId = optId(b.categoryId);
    if (!exists(db, 'vehicles', vehicleId)) throw badRequest('Verknüpfung: Fahrzeug unbekannt.');
    if (!exists(db, 'categories', categoryId)) throw badRequest('Verknüpfung: Kategorie unbekannt.');
    return { type, typeId, vehicleId, categoryId };
  }
  const locationId = optId(b.locationId);
  if (!exists(db, 'locations', locationId)) throw badRequest('Verknüpfung: Lagerort unbekannt.');
  return { type, locationId };
}

export function parseEventInput(db: DB, body: unknown): CalendarEventInput {
  const b = obj(body);
  const date = reqDate(b.date, 'Datum');
  const endDate = optDate(b.endDate, 'Bis');
  if (endDate && endDate < date) throw badRequest('Bis: liegt vor dem Beginn.');
  if (endDate && diffDays(date, endDate) > MAX_SPAN_DAYS) throw badRequest(`Ein Termin dauert höchstens ${MAX_SPAN_DAYS + 1} Tage.`);
  const startTime = optTime(b.startTime, 'Beginn');
  const endTime = startTime ? optTime(b.endTime, 'Ende') : null;
  if (startTime && endTime && (!endDate || endDate === date) && endTime < startTime) throw badRequest('Ende: liegt vor dem Beginn.');
  const reminder = b.reminderDays;
  return {
    title: str(b.title, { required: 'Titel', max: 200 }),
    date,
    endDate: endDate && endDate !== date ? endDate : null,
    startTime,
    endTime,
    location: str(b.location, { max: 200 }),
    note: str(b.note, { max: 2000 }),
    color: color(b.color),
    repeat: parseRepeat(b.repeat, date),
    reminderDays: reminder === null || reminder === undefined || reminder === '' ? null : int(reminder, 'Erinnerung', { min: 0, max: MAX_REMINDER_DAYS }),
    link: parseLink(db, b.link),
  };
}

// ---------------------------------------------------------------------------
// Termine berechnen
// ---------------------------------------------------------------------------

const duration = (e: { date: string; endDate: string | null }) => (e.endDate ? diffDays(e.date, e.endDate) : 0);

function occurrenceOf(e: CalendarEvent, occurrence: string, ex: CalendarException | undefined): CalendarOccurrence {
  const changed = !!ex && !ex.cancelled && ex.date !== null;
  const date = changed ? ex.date! : occurrence;
  return {
    eventId: e.id,
    occurrence,
    date,
    endDate: changed ? (ex.endDate ?? ex.date!) : addDays(occurrence, duration(e)),
    startTime: changed ? ex.startTime : e.startTime,
    endTime: changed ? ex.endTime : e.endTime,
    title: changed ? (ex.title ?? e.title) : e.title,
    location: changed ? (ex.location ?? e.location) : e.location,
    note: changed ? (ex.note ?? e.note) : e.note,
    color: e.color,
    recurring: !!e.repeat,
    changed,
    repeatText: e.repeat ? describeRepeat(e.date, e.repeat) : '',
    reminderDays: e.reminderDays,
    link: e.link,
  };
}

/** Alle Termine eines Eintrags, die den Zeitraum berühren (auch mehrtägige und verschobene). */
export function expandEvent(e: CalendarEvent, from: string, to: string): CalendarOccurrence[] {
  const exMap = new Map(e.exceptions.map((x) => [x.occurrence, x]));
  const seen = new Set<string>();
  const out: CalendarOccurrence[] = [];
  const consider = (occ: string) => {
    if (seen.has(occ)) return;
    seen.add(occ);
    const ex = exMap.get(occ);
    if (ex?.cancelled) return;
    const o = occurrenceOf(e, occ, ex);
    if (o.endDate >= from && o.date <= to) out.push(o);
  };
  for (const occ of occurrences(e.date, e.repeat, addDays(from, -duration(e)), to)) consider(occ);
  // verschobene Termine, deren ursprünglicher Tag außerhalb des Zeitraums liegt
  for (const ex of e.exceptions) if (ex.date && !ex.cancelled && isOccurrence(e.date, e.repeat, ex.occurrence)) consider(ex.occurrence);
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
}

/** Letzter Tag, an dem ein Termin der Reihe liegen kann (null = ohne Ende). */
function lastDateOf(e: CalendarEvent): string | null {
  const span = duration(e);
  let last: string | null;
  if (!e.repeat) last = addDays(e.date, span);
  else if (e.repeat.until) last = addDays(e.repeat.until, span);
  else if (e.repeat.count) last = addDays(occurrences(e.date, e.repeat, e.date, '9999-12-31').pop() ?? e.date, span);
  else last = null;
  if (last === null) return null;
  for (const ex of e.exceptions) if (ex.date && !ex.cancelled && (ex.endDate ?? ex.date) > last) last = ex.endDate ?? ex.date;
  return last;
}

function refreshLastDate(db: DB, id: number): void {
  db.prepare('UPDATE calendar_events SET last_date = ? WHERE id = ?').run(lastDateOf(getEvent(db, id)), id);
}

function eventsBetween(db: DB, from: string, to: string): CalendarEvent[] {
  const rows = db
    .prepare(
      `SELECT ${EVENT_COLUMNS} FROM calendar_events
       WHERE (last_date IS NULL OR last_date >= ?)
         AND (start_date <= ? OR id IN (SELECT event_id FROM calendar_exceptions WHERE date IS NOT NULL AND date <= ?))`,
    )
    .all(from, to, to) as unknown as EventRow[];
  const ex = exceptionsOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toEvent(r, ex.get(r.id) ?? []));
}

/** Termine im Zeitraum, nach Beginn sortiert (ganztägige zuerst). */
export function occurrencesBetween(db: DB, from: string, to: string): CalendarOccurrence[] {
  return eventsBetween(db, from, to)
    .flatMap((e) => expandEvent(e, from, to))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(a.startTime !== null) - Number(b.startTime !== null) ||
        (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
        a.title.localeCompare(b.title, 'de'),
    );
}

function checkRange(from: string, to: string): void {
  if (!isDate(from) || !isDate(to)) throw badRequest('Zeitraum ungültig.');
  if (to < from) throw badRequest('Zeitraum: Ende liegt vor dem Beginn.');
  if (diffDays(from, to) > MAX_RANGE_DAYS) throw badRequest(`Zeitraum höchstens ${MAX_RANGE_DAYS} Tage.`);
}

interface DueIssueRow {
  id: number;
  number: string;
  kind: IssueKind;
  person_name: string;
  due_at: string;
  open_lines: number;
}

function openIssuesDue(db: DB, where: string, params: string[]): DueIssueRow[] {
  return (
    db
      .prepare(
        `SELECT i.id, i.number, i.kind, i.person_name, i.due_at,
           (SELECT COUNT(*) FROM issue_lines l WHERE l.issue_id = i.id AND l.consumed = 0 AND l.returned_qty < l.quantity) AS open_lines
         FROM issues i WHERE i.closed_at IS NULL AND i.due_at IS NOT NULL AND ${where} ORDER BY i.due_at, i.id`,
      )
      .all(...params) as unknown as DueIssueRow[]
  ).filter((r) => r.open_lines > 0);
}

const dueIssue = (r: DueIssueRow): CalendarDueIssue => ({ id: r.id, number: r.number, kind: r.kind, recipients: r.person_name, openLines: r.open_lines });

/** Kalender eines Zeitraums: Termine, Feiertage und Fristen je Tag, Überfälliges am heutigen Tag. */
export function calendarRange(db: DB, from: string, to: string, today = todayIso()): CalendarRange {
  checkRange(from, to);
  const days = new Map<string, CalendarDay>();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { date: d, holidays: [], events: [], issues: [], inspections: [], reservations: [] });

  for (const [date, names] of holidaysBetween(from, to, getSettings(db).holidayRegion)) days.get(date)!.holidays = names;

  for (const o of occurrencesBetween(db, from, to)) {
    for (let d = o.date < from ? from : o.date; d <= o.endDate && d <= to; d = addDays(d, 1)) days.get(d)!.events.push(o);
  }

  // Fristen ab heute; was vorher fällig war und noch offen ist, steht als „Überfällig“ am heutigen Tag
  const start = from > today ? from : today;
  if (start <= to) {
    for (const r of openIssuesDue(db, 'i.due_at BETWEEN ? AND ?', [start, to])) days.get(r.due_at)?.issues.push(dueIssue(r));
    for (const r of openReservationsBy(db, 'r.planned_date BETWEEN ? AND ?', [start, to])) days.get(r.plannedDate)?.reservations.push(r);
    const rows = db
      .prepare(
        `SELECT mi.next_due, t.id AS type_id, t.name AS type_name, COUNT(*) AS n
         FROM material_inspections mi JOIN materials m ON m.id = mi.material_id JOIN inspection_types t ON t.id = mi.type_id
         WHERE m.status != 'retired' AND mi.next_due BETWEEN ? AND ?
         GROUP BY mi.next_due, t.id ORDER BY mi.next_due, t.name COLLATE NOCASE`,
      )
      .all(start, to) as { next_due: string; type_id: number; type_name: string; n: number }[];
    for (const r of rows) days.get(r.next_due)?.inspections.push({ typeId: r.type_id, typeName: r.type_name, count: r.n });
  }

  const overdue: CalendarRange['overdue'] = { issues: [], inspections: [], reservations: [] };
  if (today >= from && today <= to) {
    overdue.issues = openIssuesDue(db, 'i.due_at < ?', [today]).map((r) => ({ ...dueIssue(r), dueAt: r.due_at }));
    overdue.reservations = openReservationsBy(db, 'r.planned_date < ?', [today]);
    overdue.inspections = (
      db
        .prepare(
          `SELECT t.id AS type_id, t.name AS type_name, COUNT(*) AS n, SUM(mi.next_due IS NULL) AS never
           FROM material_inspections mi JOIN materials m ON m.id = mi.material_id JOIN inspection_types t ON t.id = mi.type_id
           WHERE m.status != 'retired' AND (mi.next_due IS NULL OR mi.next_due < ?)
           GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
        )
        .all(today) as { type_id: number; type_name: string; n: number; never: number }[]
    ).map((r): CalendarDueInspections & { never: number } => ({ typeId: r.type_id, typeName: r.type_name, count: r.n, never: r.never }));
  }

  return { from, to, today, days: [...days.values()], overdue };
}

/** Heutige Termine und Erinnerungen an kommende (Kopfleiste und Startseite). */
export function calendarStatus(db: DB, today = todayIso()): CalendarStatus {
  const upcoming = occurrencesBetween(db, today, addDays(today, MAX_REMINDER_DAYS));
  return {
    today: upcoming.filter((o) => o.date <= today),
    reminders: upcoming.filter((o) => o.date > today && o.reminderDays !== null && diffDays(today, o.date) <= o.reminderDays),
  };
}

// ---------------------------------------------------------------------------
// Ändern
// ---------------------------------------------------------------------------

function insertEvent(ctx: Ctx, input: CalendarEventInput, at: string): number {
  const id = Number(
    ctx.db
      .prepare(
        `INSERT INTO calendar_events (title, start_date, end_date, start_time, end_time, location, note, color, repeat_rule, reminder_days, link,
           created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.title,
        input.date,
        input.endDate,
        input.startTime,
        input.endTime,
        input.location,
        input.note,
        input.color,
        input.repeat ? JSON.stringify(input.repeat) : null,
        input.reminderDays,
        input.link ? JSON.stringify(input.link) : null,
        at,
        ctx.userName,
        at,
        ctx.userName,
      ).lastInsertRowid,
  );
  refreshLastDate(ctx.db, id);
  return id;
}

function writeEvent(ctx: Ctx, id: number, input: CalendarEventInput, at: string): void {
  ctx.db
    .prepare(
      `UPDATE calendar_events SET title = ?, start_date = ?, end_date = ?, start_time = ?, end_time = ?, location = ?, note = ?, color = ?,
         repeat_rule = ?, reminder_days = ?, link = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
    )
    .run(
      input.title,
      input.date,
      input.endDate,
      input.startTime,
      input.endTime,
      input.location,
      input.note,
      input.color,
      input.repeat ? JSON.stringify(input.repeat) : null,
      input.reminderDays,
      input.link ? JSON.stringify(input.link) : null,
      at,
      ctx.userName,
      id,
    );
  refreshLastDate(ctx.db, id);
}

const inputOf = (e: CalendarEvent): CalendarEventInput => ({
  title: e.title,
  date: e.date,
  endDate: e.endDate,
  startTime: e.startTime,
  endTime: e.endTime,
  location: e.location,
  note: e.note,
  color: e.color,
  repeat: e.repeat,
  reminderDays: e.reminderDays,
  link: e.link,
});

/** Reihe vor einem Tag enden lassen; einzelne Änderungen ab diesem Tag entfallen. */
function endSeriesBefore(ctx: Ctx, e: CalendarEvent, occurrence: string, at: string): void {
  const rule = { ...e.repeat! };
  if (rule.count) rule.count = countBefore(e.date, e.repeat!, occurrence);
  else rule.until = addDays(occurrence, -1);
  ctx.db.prepare('DELETE FROM calendar_exceptions WHERE event_id = ? AND occurrence >= ?').run(e.id, occurrence);
  writeEvent(ctx, e.id, { ...inputOf(e), repeat: rule }, at);
}

function scopeAndOccurrence(e: CalendarEvent, scopeValue: unknown, occurrenceValue: unknown): { scope: CalendarEditScope; occurrence: string | null } {
  const scope = e.repeat ? oneOf<CalendarEditScope>(scopeValue, ['this', 'following', 'all'], 'Umfang', 'all') : 'all';
  const occurrence = optDate(occurrenceValue, 'Termin');
  if (scope !== 'all' || occurrence) {
    if (!occurrence) throw badRequest('Termin fehlt.');
    if (e.repeat && !isOccurrence(e.date, e.repeat, occurrence)) throw notFound('Dieser Termin gehört nicht zur Reihe.');
  }
  return { scope, occurrence };
}

export function createEvent(ctx: Ctx, body: unknown): CalendarEvent {
  const input = parseEventInput(ctx.db, body);
  return transaction(ctx.db, () => {
    const id = insertEvent(ctx, input, nowIso());
    audit(
      ctx,
      'create',
      'calendar',
      id,
      `Termin „${input.title}“ am ${when(input.date, input.startTime)} angelegt${input.repeat ? ` (${describeRepeat(input.date, input.repeat)})` : ''}`,
    );
    return getEvent(ctx.db, id);
  });
}

/**
 * Termin ändern. Bei Reihen gilt die Änderung für diesen Termin, diesen und alle folgenden oder
 * die ganze Reihe. Liefert den geänderten bzw. bei „folgende“ den neuen Eintrag.
 */
export function updateEvent(ctx: Ctx, id: number, body: unknown): CalendarEvent {
  const b = obj(body);
  const input = parseEventInput(ctx.db, b);
  return transaction(ctx.db, () => {
    const e = getEvent(ctx.db, id);
    const { scope, occurrence } = scopeAndOccurrence(e, b.scope, b.occurrence);
    const at = nowIso();

    if (scope === 'this') {
      const span = input.endDate ? diffDays(input.date, input.endDate) : 0;
      ctx.db
        .prepare(
          `INSERT INTO calendar_exceptions (event_id, occurrence, cancelled, date, end_date, start_time, end_time, title, location, note)
           VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(event_id, occurrence) DO UPDATE SET cancelled = 0, date = excluded.date, end_date = excluded.end_date,
             start_time = excluded.start_time, end_time = excluded.end_time, title = excluded.title, location = excluded.location, note = excluded.note`,
        )
        .run(id, occurrence!, input.date, span ? addDays(input.date, span) : null, input.startTime, input.endTime, input.title, input.location, input.note);
      ctx.db.prepare('UPDATE calendar_events SET updated_at = ?, updated_by = ? WHERE id = ?').run(at, ctx.userName, id);
      refreshLastDate(ctx.db, id);
      const moved = input.date !== occurrence ? `, verschoben auf ${when(input.date, input.startTime)}` : '';
      audit(ctx, 'update', 'calendar', id, `Termin „${e.title}“ am ${dateDe(occurrence!)} einzeln geändert${moved}`);
      return getEvent(ctx.db, id);
    }

    if (scope === 'following' && occurrence! > e.date) {
      // alte Reihe endet vor diesem Termin, ab hier gilt eine neue Reihe
      const before = countBefore(e.date, e.repeat!, occurrence!);
      const next = { ...input };
      if (next.repeat?.count && e.repeat!.count && next.repeat.count === e.repeat!.count)
        next.repeat = { ...next.repeat, count: Math.max(1, e.repeat!.count - before) };
      endSeriesBefore(ctx, e, occurrence!, at);
      const newId = insertEvent(ctx, next, at);
      audit(
        ctx,
        'update',
        'calendar',
        newId,
        `Terminreihe „${e.title}“ ab ${dateDe(occurrence!)} geändert${next.title !== e.title ? ` (neu: „${next.title}“)` : ''}`,
      );
      return getEvent(ctx.db, newId);
    }

    // ganze Reihe bzw. einzelner Termin: vom gewählten Termin aus verschoben → Beginn mitverschieben
    const next = { ...input };
    if (occurrence && e.repeat) {
      const shift = diffDays(occurrence, input.date);
      next.date = addDays(e.date, shift);
      next.endDate = input.endDate ? addDays(next.date, diffDays(input.date, input.endDate)) : null;
      if (next.repeat?.until && next.repeat.until < next.date) throw badRequest('Wiederholung bis: liegt vor dem ersten Termin.');
    }
    const ruleChanged = next.date !== e.date || JSON.stringify(next.repeat) !== JSON.stringify(e.repeat);
    if (ruleChanged) ctx.db.prepare('DELETE FROM calendar_exceptions WHERE event_id = ?').run(id);
    writeEvent(ctx, id, next, at);
    audit(
      ctx,
      'update',
      'calendar',
      id,
      `Termin${e.repeat || next.repeat ? 'reihe' : ''} „${next.title}“ geändert${next.date !== e.date ? ` (jetzt ab ${when(next.date, next.startTime)})` : ''}`,
    );
    return getEvent(ctx.db, id);
  });
}

/** Termin löschen bzw. bei Reihen: diesen Termin absagen, die Reihe ab hier beenden oder ganz löschen. */
export function deleteEvent(ctx: Ctx, id: number, scopeValue: unknown, occurrenceValue: unknown): void {
  transaction(ctx.db, () => {
    const e = getEvent(ctx.db, id);
    const { scope, occurrence } = scopeAndOccurrence(e, scopeValue, occurrenceValue);
    const at = nowIso();
    if (scope === 'this') {
      ctx.db
        .prepare(
          `INSERT INTO calendar_exceptions (event_id, occurrence, cancelled) VALUES (?, ?, 1)
           ON CONFLICT(event_id, occurrence) DO UPDATE SET cancelled = 1, date = NULL, end_date = NULL, start_time = NULL, end_time = NULL,
             title = NULL, location = NULL, note = NULL`,
        )
        .run(id, occurrence!);
      ctx.db.prepare('UPDATE calendar_events SET updated_at = ?, updated_by = ? WHERE id = ?').run(at, ctx.userName, id);
      refreshLastDate(ctx.db, id);
      audit(ctx, 'delete', 'calendar', id, `Termin „${e.title}“ am ${dateDe(occurrence!)} abgesagt`);
      return;
    }
    if (scope === 'following' && occurrence! > e.date) {
      endSeriesBefore(ctx, e, occurrence!, at);
      audit(ctx, 'delete', 'calendar', id, `Terminreihe „${e.title}“ ab ${dateDe(occurrence!)} beendet`);
      return;
    }
    ctx.db.prepare('DELETE FROM calendar_events WHERE id = ?').run(id);
    audit(ctx, 'delete', 'calendar', id, `Termin${e.repeat ? 'reihe' : ''} „${e.title}“ gelöscht`);
  });
}

/** Abgesagten Termin einer Reihe wiederherstellen. */
export function restoreOccurrence(ctx: Ctx, id: number, occurrenceValue: unknown): CalendarEvent {
  return transaction(ctx.db, () => {
    const e = getEvent(ctx.db, id);
    const occurrence = optDate(occurrenceValue, 'Termin');
    if (!occurrence || !e.exceptions.some((x) => x.occurrence === occurrence)) throw notFound('Kein geänderter Termin an diesem Tag.');
    ctx.db.prepare('DELETE FROM calendar_exceptions WHERE event_id = ? AND occurrence = ?').run(id, occurrence);
    refreshLastDate(ctx.db, id);
    audit(ctx, 'update', 'calendar', id, `Termin „${e.title}“ am ${dateDe(occurrence)} wie in der Reihe wiederhergestellt`);
    return getEvent(ctx.db, id);
  });
}
