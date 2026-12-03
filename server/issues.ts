/**
 * Ausgabe und Rücknahme von Material, Bewegungsprotokoll und Übersicht.
 *
 * Eine Ausgabe entspricht einer Ausgabeliste (Vordruck Bw-2522/V-02.04): Jede Zeile hat ihren eigenen
 * Empfänger. Personen werden nicht verwaltet – Empfänger sind freie Einträge, frühere Einträge dienen
 * nur als Vorschläge. Bezeichnung, Versorgungsnummer und Datum auf der Liste sind vorbelegt und
 * lassen sich korrigieren; Mengenkorrekturen buchen den Bestand mit.
 *
 * Eine Leihe (kind = 'loan') funktioniert genauso, bekommt aber eigene Nummern (Präfix „L-“), einen
 * Leihschein statt der Ausgabeliste und braucht Entleiher und Rückgabedatum.
 */
import { sheetNumberFor } from '../shared/issueSheet';
import { formatDate as formatDateDe } from '../shared/labelLayout';
import { MATERIAL_STATUS_LABELS, type DashboardData, type Issue, type IssueKind, type IssueLine, type Material, type Movement, type MovementType, type OpenLine } from '../shared/types';
import { addMovement, audit, getSettings, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { appendMaterialComment, availableQty, getMaterial, likePattern, listMaterials } from './materials';
import { badRequest, conflict, notFound } from './validate';

interface LineRow {
  id: number;
  issue_id: number;
  material_id: number;
  material_number: string;
  material_name: string;
  serial_number: string;
  unit: string;
  quantity: number;
  returned_qty: number;
  consumed: number;
  returned_at: string | null;
  return_note: string;
  recipient: string;
  sheet_name: string;
  sheet_number: string;
  sheet_date: string;
  material_kind: string | null;
}

/** Zeilen mit der Materialart (Menge nur bei Mengenartikeln änderbar). */
const LINE_COLS = `l.*, (SELECT m.kind FROM materials m WHERE m.id = l.material_id) AS material_kind`;

interface IssueRow {
  id: number;
  number: string;
  kind: IssueKind;
  unit_name: string;
  /** Zusammenfassung der Empfänger aller Zeilen. */
  person_name: string;
  issued_at: string;
  issued_by: string;
  due_at: string | null;
  purpose: string;
  note: string;
  signed_at: string | null;
  closed_at: string | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function toLine(r: LineRow): IssueLine {
  return {
    id: r.id,
    issueId: r.issue_id,
    materialId: r.material_id,
    materialNumber: r.material_number,
    materialName: r.material_name,
    serialNumber: r.serial_number,
    unit: r.unit,
    quantity: r.quantity,
    returnedQty: r.returned_qty,
    consumed: r.consumed === 1,
    returnedAt: r.returned_at,
    returnNote: r.return_note,
    recipient: r.recipient,
    sheetName: r.sheet_name,
    sheetNumber: r.sheet_number,
    sheetDate: r.sheet_date,
    bulk: r.material_kind === 'bulk',
  };
}

function toIssue(r: IssueRow, lines: IssueLine[]): Issue {
  return {
    id: r.id,
    number: r.number,
    kind: r.kind,
    unitName: r.unit_name,
    recipients: r.person_name,
    issuedAt: r.issued_at,
    issuedBy: r.issued_by,
    dueAt: r.due_at,
    purpose: r.purpose,
    note: r.note,
    signedAt: r.signed_at,
    closedAt: r.closed_at,
    lines,
  };
}

export function lineOpenQty(l: Pick<IssueLine, 'quantity' | 'returnedQty' | 'consumed'>): number {
  return l.consumed ? 0 : r3(l.quantity - l.returnedQty);
}

export function getIssue(db: DB, id: number): Issue {
  const row = db.prepare('SELECT * FROM issues WHERE id = ?').get(id) as IssueRow | undefined;
  if (!row) throw notFound('Ausgabe nicht gefunden.');
  const lines = (db.prepare(`SELECT ${LINE_COLS} FROM issue_lines l WHERE l.issue_id = ? ORDER BY l.id`).all(id) as unknown as LineRow[]).map(toLine);
  return toIssue(row, lines);
}

export interface IssueFilter {
  status?: 'open' | 'closed' | 'all';
  kind?: IssueKind;
  search?: string;
  overdue?: boolean;
  limit?: number;
}

export function listIssues(db: DB, filter: IssueFilter = {}): Issue[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status === 'open' || filter.overdue) where.push('i.closed_at IS NULL');
  if (filter.status === 'closed') where.push('i.closed_at IS NOT NULL');
  if (filter.kind) {
    where.push('i.kind = ?');
    params.push(filter.kind);
  }
  if (filter.overdue) {
    where.push('i.due_at IS NOT NULL AND i.due_at < ?');
    params.push(todayIso());
  }
  for (const term of (filter.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(i.number LIKE ? ESCAPE '\\' OR i.person_name LIKE ? ESCAPE '\\' OR i.unit_name LIKE ? ESCAPE '\\'
      OR i.purpose LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM issue_lines l WHERE l.issue_id = i.id AND
      (l.material_number LIKE ? ESCAPE '\\' OR l.material_name LIKE ? ESCAPE '\\' OR l.serial_number LIKE ? ESCAPE '\\'
       OR l.sheet_number LIKE ? ESCAPE '\\' OR l.recipient LIKE ? ESCAPE '\\')))`);
    params.push(p, p, p, p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 500, 5000));
  const rows = db
    .prepare(`SELECT i.* FROM issues i ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.issued_at DESC LIMIT ?`)
    .all(...params) as unknown as IssueRow[];
  if (!rows.length) return [];
  const lines = db
    .prepare(`SELECT ${LINE_COLS} FROM issue_lines l WHERE l.issue_id IN (${rows.map(() => '?').join(',')}) ORDER BY l.id`)
    .all(...rows.map((r) => r.id)) as unknown as LineRow[];
  const byIssue = new Map<number, IssueLine[]>();
  for (const l of lines) {
    const list = byIssue.get(l.issue_id) ?? [];
    list.push(toLine(l));
    byIssue.set(l.issue_id, list);
  }
  return rows.map((r) => toIssue(r, byIssue.get(r.id) ?? []));
}

export function openLinesFor(db: DB, filter: { materialId?: number; search?: string; limit?: number } = {}): OpenLine[] {
  const where = ['l.consumed = 0', 'l.returned_qty < l.quantity'];
  const params: (string | number)[] = [];
  if (filter.materialId) {
    where.push('l.material_id = ?');
    params.push(filter.materialId);
  }
  for (const term of (filter.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(l.recipient LIKE ? ESCAPE '\\' OR i.number LIKE ? ESCAPE '\\' OR l.material_number LIKE ? ESCAPE '\\'
      OR l.material_name LIKE ? ESCAPE '\\' OR l.sheet_number LIKE ? ESCAPE '\\' OR i.purpose LIKE ? ESCAPE '\\')`);
    params.push(p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 5000, 20000));
  const rows = db
    .prepare(
      `SELECT ${LINE_COLS}, i.number AS issue_number, i.kind AS issue_kind, i.issued_at, i.due_at
       FROM issue_lines l JOIN issues i ON i.id = l.issue_id WHERE ${where.join(' AND ')}
       ORDER BY (i.due_at IS NULL), i.due_at, i.issued_at, l.id LIMIT ?`,
    )
    .all(...params) as unknown as (LineRow & { issue_number: string; issue_kind: IssueKind; issued_at: string; due_at: string | null })[];
  return rows.map((r) => ({ ...toLine(r), issueNumber: r.issue_number, issueKind: r.issue_kind, issuedAt: r.issued_at, dueAt: r.due_at }));
}

/** Frühere Empfänger als Vorschläge (neueste zuerst). */
export function listRecipients(db: DB, limit = 300): string[] {
  return (
    db
      .prepare(
        `SELECT recipient FROM issue_lines WHERE recipient != '' GROUP BY recipient COLLATE NOCASE ORDER BY MAX(id) DESC LIMIT ?`,
      )
      .all(limit) as { recipient: string }[]
  ).map((r) => r.recipient);
}

export function todayIso(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Ausgabe
// ---------------------------------------------------------------------------

export interface LineInput {
  materialId: number;
  quantity: number;
  recipient: string;
  /** Fehlt: aus dem Material bzw. dem Tag der Ausgabe. */
  sheetName?: string;
  sheetNumber?: string;
  sheetDate?: string;
}

export interface IssueInput {
  /** Ausgabe mit Materialausgabeliste oder Leihe (Leihschein). */
  kind: IssueKind;
  unitName: string;
  dueAt: string | null;
  purpose: string;
  note: string;
  lines: LineInput[];
}

/** Prüft, ob die gewünschten Mengen ausgegeben werden können (mehrere Zeilen je Material möglich). */
function checkIssuable(ctx: Ctx, lines: LineInput[], kind: IssueKind): Map<number, Material> {
  const wanted = new Map<number, number>();
  for (const l of lines) wanted.set(l.materialId, r3((wanted.get(l.materialId) ?? 0) + l.quantity));
  const materials = new Map<number, Material>();
  for (const [materialId, qty] of wanted) {
    const m = getMaterial(ctx.db, materialId);
    if (m.status !== 'active') throw conflict(`${m.number} „${m.name}“ ist nicht verfügbar (${MATERIAL_STATUS_LABELS[m.status]}) und kann nicht ausgegeben werden.`);
    if (kind === 'loan' && m.consumable) throw badRequest(`${m.number} „${m.name}“ ist Verbrauchsmaterial und kann nicht verliehen werden.`);
    if (lines.some((l) => l.materialId === materialId && !(l.quantity > 0))) throw badRequest(`${m.number}: Menge muss größer als 0 sein.`);
    if (m.kind === 'single') {
      if (qty !== 1) throw badRequest(`${m.number} ist ein Einzelstück und kann nur einmal ausgegeben werden.`);
      if (m.issuedQty > 0) {
        const holder = openLinesFor(ctx.db, { materialId })[0];
        throw conflict(
          `${m.number} „${m.name}“ ist bereits ${m.loanedQty > 0 ? 'verliehen' : 'ausgegeben'}${holder ? ` (${holder.issueNumber}${holder.recipient ? `, ${holder.recipient}` : ''})` : ''}.`,
        );
      }
    } else if (qty > availableQty(m)) {
      throw conflict(`${m.number} „${m.name}“: nur ${availableQty(m)} ${m.unit} verfügbar.`);
    }
    materials.set(materialId, m);
  }
  return materials;
}

/** Zeilen anlegen und buchen (Bestand, Bewegungen). */
function insertLines(ctx: Ctx, issue: { id: number; number: string; kind: IssueKind }, lines: LineInput[], materials: Map<number, Material>, at: string): void {
  const insert = ctx.db.prepare(
    `INSERT INTO issue_lines (issue_id, material_id, material_number, material_name, serial_number, unit, quantity, consumed, returned_at,
       recipient, sheet_name, sheet_number, sheet_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const today = todayIso(new Date(at));
  for (const l of lines) {
    const m = materials.get(l.materialId)!;
    insert.run(
      issue.id,
      m.id,
      m.number,
      m.name,
      m.serialNumber,
      m.unit,
      l.quantity,
      m.consumable ? 1 : 0,
      m.consumable ? at : null,
      l.recipient,
      l.sheetName ?? m.name,
      l.sheetNumber ?? sheetNumberFor(m),
      l.sheetDate ?? today,
    );
    if (m.consumable) ctx.db.prepare('UPDATE materials SET quantity = quantity - ?, updated_at = ? WHERE id = ?').run(l.quantity, at, m.id);
    addMovement(ctx, {
      type: m.consumable ? 'consume' : issue.kind === 'loan' ? 'loan' : 'issue',
      materialId: m.id,
      materialNumber: m.number,
      materialName: m.name,
      quantity: l.quantity,
      recipient: l.recipient,
      issueId: issue.id,
      issueNumber: issue.number,
      at,
    });
  }
}

/** Empfänger-Zusammenfassung und Abschluss einer Ausgabe neu bestimmen. */
function refreshIssue(db: DB, issueId: number, at: string): void {
  const lines = (db.prepare(`SELECT ${LINE_COLS} FROM issue_lines l WHERE l.issue_id = ? ORDER BY l.id`).all(issueId) as unknown as LineRow[]).map(toLine);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const l of lines) {
    const key = l.recipient.toLowerCase();
    if (l.recipient && !seen.has(key)) {
      seen.add(key);
      names.push(l.recipient);
    }
  }
  const open = lines.some((l) => lineOpenQty(l) > 0);
  db.prepare(`UPDATE issues SET person_name = ?, closed_at = CASE WHEN ? THEN NULL ELSE COALESCE(closed_at, ?) END WHERE id = ?`).run(
    names.join(', ').slice(0, 500),
    open ? 1 : 0,
    at,
    issueId,
  );
}

const countLabel = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function createIssue(ctx: Ctx, input: IssueInput): Issue {
  if (!input.lines.length) throw badRequest('Bitte mindestens ein Material hinzufügen.');
  if (input.lines.length > 500) throw badRequest('Zu viele Zeilen (höchstens 500).');
  const loan = input.kind === 'loan';
  if (loan && input.lines.some((l) => !l.recipient.trim())) throw badRequest('Bitte den Entleiher angeben.');
  if (loan && !input.dueAt) throw badRequest('Bitte angeben, bis wann die Leihe zurückgegeben wird.');
  return transaction(ctx.db, () => {
    const materials = checkIssuable(ctx, input.lines, input.kind);
    const settings = getSettings(ctx.db);
    const at = nowIso();
    const year = at.slice(0, 4);
    const seq = nextCounter(ctx, `${loan ? 'loan' : 'issue'}-${year}`);
    const number = `${loan ? settings.loanPrefix : settings.issuePrefix}${year}-${String(seq).padStart(4, '0')}`;
    if (ctx.db.prepare('SELECT 1 FROM issues WHERE number = ?').get(number)) throw conflict(`Die Nummer ${number} ist schon vergeben – bitte die Präfixe unter Einstellungen prüfen.`);
    const issueId = Number(
      ctx.db
        .prepare(
          `INSERT INTO issues (number, kind, person_id, person_name, person_unit, unit_name, issued_at, issued_by, due_at, purpose, note)
           VALUES (?, ?, NULL, '', '', ?, ?, ?, ?, ?, ?)`,
        )
        .run(number, input.kind, input.unitName, at, ctx.userName, input.dueAt, input.purpose, input.note).lastInsertRowid,
    );
    insertLines(ctx, { id: issueId, number, kind: input.kind }, input.lines, materials, at);
    refreshIssue(ctx.db, issueId, at);
    const issue = getIssue(ctx.db, issueId);
    const what = loan ? `Leihe ${number}` : number;
    audit(ctx, 'issue', 'issue', issueId, `${what}: ${countLabel(input.lines.length, 'Zeile', 'Zeilen')}${issue.recipients ? ` an ${issue.recipients}` : ''}`);
    return issue;
  });
}

export function updateIssue(
  ctx: Ctx,
  id: number,
  patch: { unitName?: string; dueAt?: string | null; purpose?: string; note?: string; signed?: boolean; recipient?: string },
): Issue {
  return transaction(ctx.db, () => {
    const issue = getIssue(ctx.db, id);
    if (issue.kind === 'loan' && patch.dueAt === null) throw badRequest('Eine Leihe braucht ein Rückgabedatum.');
    // Entleiher einer Leihe: gilt für alle Zeilen
    if (patch.recipient !== undefined && patch.recipient.trim() !== issue.recipients) {
      if (issue.kind === 'loan' && !patch.recipient.trim()) throw badRequest('Bitte den Entleiher angeben.');
      ctx.db.prepare('UPDATE issue_lines SET recipient = ? WHERE issue_id = ?').run(patch.recipient.trim(), id);
      refreshIssue(ctx.db, id, nowIso());
    }
    ctx.db.prepare('UPDATE issues SET unit_name = ?, due_at = ?, purpose = ?, note = ?, signed_at = ? WHERE id = ?').run(
      patch.unitName ?? issue.unitName,
      patch.dueAt === undefined ? issue.dueAt : patch.dueAt,
      patch.purpose ?? issue.purpose,
      patch.note ?? issue.note,
      patch.signed === undefined ? issue.signedAt : patch.signed ? issue.signedAt ?? nowIso() : null,
      id,
    );
    const what = patch.signed === true ? 'Unterschrift erhalten' : patch.signed === false ? 'Unterschrift zurückgesetzt' : 'geändert';
    audit(ctx, 'update', 'issue', id, `${issue.number}: ${what}`);
    return getIssue(ctx.db, id);
  });
}

// ---------------------------------------------------------------------------
// Ausgabeliste korrigieren
// ---------------------------------------------------------------------------

export interface LinePatch {
  id: number;
  recipient?: string;
  sheetName?: string;
  sheetNumber?: string;
  sheetDate?: string;
  quantity?: number;
}

const FIELD_LABELS: Record<string, string> = {
  recipient: 'Empfänger',
  sheetName: 'Bezeichnung',
  sheetNumber: 'Versorgungsnummer',
  sheetDate: 'Datum',
  quantity: 'Menge',
};

/**
 * Zeilen einer Ausgabeliste ändern (auch mehrere auf einmal, z. B. beim Herunterziehen).
 * Texte gelten nur für die Liste; eine geänderte Menge bucht den Bestand mit.
 */
export function updateLines(ctx: Ctx, issueId: number, patches: LinePatch[]): Issue {
  if (!patches.length) throw badRequest('Keine Änderungen angegeben.');
  return transaction(ctx.db, () => {
    const issue = getIssue(ctx.db, issueId);
    const at = nowIso();
    const fields = new Set<string>();
    let changed = 0;
    for (const p of patches) {
      const line = issue.lines.find((l) => l.id === p.id);
      if (!line) throw notFound('Zeile nicht gefunden.');
      const next = {
        recipient: p.recipient ?? line.recipient,
        sheetName: p.sheetName ?? line.sheetName,
        sheetNumber: p.sheetNumber ?? line.sheetNumber,
        sheetDate: p.sheetDate ?? line.sheetDate,
      };
      let lineChanged = false;
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        if (next[key] !== line[key]) {
          fields.add(FIELD_LABELS[key]!);
          lineChanged = true;
        }
      }
      if (p.quantity !== undefined && r3(p.quantity) !== line.quantity) {
        changeQuantity(ctx, issue, line, r3(p.quantity), at);
        fields.add(FIELD_LABELS.quantity!);
        lineChanged = true;
      }
      if (!lineChanged) continue;
      ctx.db
        .prepare('UPDATE issue_lines SET recipient = ?, sheet_name = ?, sheet_number = ?, sheet_date = ? WHERE id = ?')
        .run(next.recipient, next.sheetName, next.sheetNumber, next.sheetDate, line.id);
      changed += 1;
    }
    if (changed) {
      refreshIssue(ctx.db, issueId, at);
      audit(ctx, 'update', 'issue', issueId, `${issue.number}: Ausgabeliste geändert (${countLabel(changed, 'Zeile', 'Zeilen')}: ${[...fields].join(', ')})`);
    }
    return getIssue(ctx.db, issueId);
  });
}

function changeQuantity(ctx: Ctx, issue: Issue, line: IssueLine, qty: number, at: string): void {
  const m = getMaterial(ctx.db, line.materialId);
  if (!(qty > 0)) throw badRequest(`${line.materialNumber}: Menge muss größer als 0 sein. Zum Entfernen die Zeile stornieren.`);
  if (m.kind === 'single') throw badRequest(`${line.materialNumber} ist ein Einzelstück (Menge 1).`);
  if (!line.consumed && qty < line.returnedQty) throw badRequest(`${line.materialNumber}: Es wurden bereits ${line.returnedQty} ${line.unit} zurückgegeben.`);
  const delta = r3(qty - line.quantity);
  if (delta > 0) {
    if (m.status !== 'active') throw conflict(`${m.number} „${m.name}“ ist nicht einsatzbereit.`);
    if (delta > availableQty(m)) throw conflict(`${m.number} „${m.name}“: nur ${availableQty(m)} ${m.unit} verfügbar.`);
  }
  ctx.db.prepare('UPDATE issue_lines SET quantity = ? WHERE id = ?').run(qty, line.id);
  if (line.consumed) ctx.db.prepare('UPDATE materials SET quantity = quantity - ?, updated_at = ? WHERE id = ?').run(delta, at, m.id);
  addMovement(ctx, {
    type: delta > 0 ? (line.consumed ? 'consume' : issue.kind === 'loan' ? 'loan' : 'issue') : 'return',
    materialId: m.id,
    materialNumber: m.number,
    materialName: m.name,
    quantity: Math.abs(delta),
    recipient: line.recipient,
    issueId: issue.id,
    issueNumber: issue.number,
    note: `Korrektur Ausgabeliste: Menge ${line.quantity} → ${qty}`,
    at,
  });
}

/** Material nachträglich auf eine bestehende Ausgabeliste setzen. */
export function addLines(ctx: Ctx, issueId: number, lines: LineInput[]): Issue {
  if (!lines.length) throw badRequest('Bitte mindestens ein Material hinzufügen.');
  return transaction(ctx.db, () => {
    const issue = getIssue(ctx.db, issueId);
    if (issue.lines.length + lines.length > 500) throw badRequest('Zu viele Zeilen (höchstens 500).');
    if (issue.kind === 'loan' && lines.some((l) => !l.recipient.trim())) throw badRequest('Bitte den Entleiher angeben.');
    const materials = checkIssuable(ctx, lines, issue.kind);
    const at = nowIso();
    insertLines(ctx, issue, lines, materials, at);
    refreshIssue(ctx.db, issueId, at);
    audit(ctx, 'update', 'issue', issueId, `${issue.number}: ${countLabel(lines.length, 'Zeile', 'Zeilen')} hinzugefügt`);
    return getIssue(ctx.db, issueId);
  });
}

/** Zeile stornieren (versehentlich ausgegeben): Material ist wieder verfügbar. */
export function removeLine(ctx: Ctx, issueId: number, lineId: number): Issue {
  return transaction(ctx.db, () => {
    const issue = getIssue(ctx.db, issueId);
    const line = issue.lines.find((l) => l.id === lineId);
    if (!line) throw notFound('Zeile nicht gefunden.');
    if (line.returnedQty > 0) throw conflict(`${line.materialNumber} wurde schon (teilweise) zurückgegeben und kann nicht storniert werden.`);
    if (issue.lines.length === 1) throw conflict('Die Liste braucht mindestens eine Zeile.');
    const at = nowIso();
    const m = getMaterial(ctx.db, line.materialId);
    if (line.consumed) ctx.db.prepare('UPDATE materials SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(line.quantity, at, m.id);
    ctx.db.prepare('DELETE FROM issue_lines WHERE id = ?').run(line.id);
    addMovement(ctx, {
      type: 'return',
      materialId: m.id,
      materialNumber: m.number,
      materialName: m.name,
      quantity: line.quantity,
      recipient: line.recipient,
      issueId: issue.id,
      issueNumber: issue.number,
      note: 'Storno: Zeile von der Ausgabeliste entfernt',
      at,
    });
    refreshIssue(ctx.db, issueId, at);
    audit(ctx, 'update', 'issue', issueId, `${issue.number}: Zeile storniert (${line.materialNumber} ${line.materialName})`);
    return getIssue(ctx.db, issueId);
  });
}

// ---------------------------------------------------------------------------
// Rücknahme
// ---------------------------------------------------------------------------

export interface ReturnInput {
  lineId: number;
  /** Fehlt: alles Offene dieser Position. */
  quantity?: number | null;
  note?: string;
  /** Material nach der Rückgabe als defekt markieren. */
  defect?: boolean;
}

export function returnLines(ctx: Ctx, items: ReturnInput[]): { issues: Issue[]; returned: number } {
  if (!items.length) throw badRequest('Keine Positionen angegeben.');
  return transaction(ctx.db, () => {
    const at = nowIso();
    const touched = new Set<number>();
    let returned = 0;
    for (const item of items) {
      const row = ctx.db.prepare(`SELECT ${LINE_COLS} FROM issue_lines l WHERE l.id = ?`).get(item.lineId) as LineRow | undefined;
      if (!row) throw notFound('Ausgabeposition nicht gefunden.');
      const line = toLine(row);
      const open = lineOpenQty(line);
      if (open <= 0) throw conflict(`${line.materialNumber} wurde bereits vollständig zurückgegeben.`);
      const qty = item.quantity === undefined || item.quantity === null ? open : r3(item.quantity);
      if (!(qty > 0) || qty > open) throw badRequest(`${line.materialNumber}: Rückgabemenge 0 < Menge ≤ ${open}.`);
      const note = (item.note ?? '').trim().slice(0, 1000);
      ctx.db
        .prepare('UPDATE issue_lines SET returned_qty = returned_qty + ?, returned_at = ?, return_note = ? WHERE id = ?')
        .run(qty, at, [line.returnNote, note].filter(Boolean).join(' | ').slice(0, 2000), line.id);
      const issue = ctx.db.prepare('SELECT number FROM issues WHERE id = ?').get(line.issueId) as { number: string };
      addMovement(ctx, {
        type: 'return',
        materialId: line.materialId,
        materialNumber: line.materialNumber,
        materialName: line.materialName,
        quantity: qty,
        recipient: line.recipient,
        issueId: line.issueId,
        issueNumber: issue.number,
        note: [item.defect ? 'Mangel gemeldet' : '', note].filter(Boolean).join(' – '),
        at,
      });
      if (item.defect) {
        // Mangel: Material in die Instandsetzung, Beschreibung in den Kommentar am Material
        const m = getMaterial(ctx.db, line.materialId);
        appendMaterialComment(ctx, m.id, `${formatDateDe(todayIso(new Date(at)))} Rücknahme ${issue.number}${line.recipient ? ` (${line.recipient})` : ''}: ${note || 'Mangel gemeldet'}`, at);
        if (m.status === 'active') {
          ctx.db.prepare(`UPDATE materials SET status = 'repair', updated_at = ? WHERE id = ?`).run(at, m.id);
          addMovement(ctx, {
            type: 'status',
            materialId: m.id,
            materialNumber: m.number,
            materialName: m.name,
            quantity: 0,
            note: ['Verfügbar → Instandsetzung (bei Rücknahme)', note].filter(Boolean).join(' – '),
            at,
          });
        }
      }
      touched.add(line.issueId);
      returned += 1;
    }
    for (const issueId of touched) refreshIssue(ctx.db, issueId, at);
    const issues = [...touched].map((id) => getIssue(ctx.db, id));
    audit(ctx, 'return', 'issue', issues.length === 1 ? issues[0]!.id : '', `${returned} Position(en) zurückgenommen (${issues.map((i) => i.number).join(', ')})`);
    return { issues, returned };
  });
}

// ---------------------------------------------------------------------------
// Bewegungen und Übersicht
// ---------------------------------------------------------------------------

interface MovementRow {
  id: number;
  at: string;
  type: MovementType;
  material_id: number | null;
  material_number: string;
  material_name: string;
  quantity: number;
  person_name: string;
  issue_id: number | null;
  issue_number: string;
  user_name: string;
  note: string;
}

function toMovement(r: MovementRow): Movement {
  return {
    id: r.id,
    at: r.at,
    type: r.type,
    materialId: r.material_id,
    materialNumber: r.material_number,
    materialName: r.material_name,
    quantity: r.quantity,
    recipient: r.person_name,
    issueId: r.issue_id,
    issueNumber: r.issue_number,
    userName: r.user_name,
    note: r.note,
  };
}

export interface MovementFilter {
  from?: string | null;
  to?: string | null;
  types?: MovementType[];
  search?: string;
  materialId?: number | null;
  limit?: number;
}

export function listMovements(db: DB, filter: MovementFilter = {}): Movement[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.from) {
    where.push('at >= ?');
    params.push(filter.from);
  }
  if (filter.to) {
    where.push('at < ?');
    params.push(filter.to);
  }
  if (filter.types?.length) {
    where.push(`type IN (${filter.types.map(() => '?').join(',')})`);
    params.push(...filter.types);
  }
  if (filter.materialId) {
    where.push('material_id = ?');
    params.push(filter.materialId);
  }
  for (const term of (filter.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(material_number LIKE ? ESCAPE '\\' OR material_name LIKE ? ESCAPE '\\' OR person_name LIKE ? ESCAPE '\\'
      OR issue_number LIKE ? ESCAPE '\\' OR user_name LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')`);
    params.push(p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 1000, 50000));
  return (
    db
      .prepare(`SELECT * FROM movements ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT ?`)
      .all(...params) as unknown as MovementRow[]
  ).map(toMovement);
}

export function dashboard(db: DB, today = todayIso()): DashboardData {
  const materials = listMaterials(db, { status: 'all' }).filter((m) => m.status !== 'retired');
  const openLines = openLinesFor(db);
  const inspectionLimit = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
  const attention = materials.filter(
    (m) =>
      m.status === 'repair' ||
      (m.inspectionDue && m.inspectionDue <= inspectionLimit) ||
      (m.minQuantity !== null && m.kind === 'bulk' && m.quantity <= m.minQuantity),
  );
  const overdueIssues = new Set(openLines.filter((l) => l.dueAt && l.dueAt < today).map((l) => l.issueId));
  return {
    totals: {
      materials: materials.length,
      available: materials.filter((m) => m.status === 'active' && availableQty(m) > 0).length,
      issued: materials.filter((m) => m.issuedQty - m.loanedQty > 0).length,
      loaned: materials.filter((m) => m.loanedQty > 0).length,
      overdue: overdueIssues.size,
      unavailable: materials.filter((m) => m.status === 'repair').length,
      inspectionDue: materials.filter((m) => m.inspectionDue && m.inspectionDue <= inspectionLimit).length,
      lowStock: materials.filter((m) => m.minQuantity !== null && m.kind === 'bulk' && m.quantity <= m.minQuantity).length,
      openIssues: (db.prepare('SELECT COUNT(*) AS n FROM issues WHERE closed_at IS NULL').get() as { n: number }).n,
    },
    openLines: openLines.slice(0, 200),
    recent: listMovements(db, { limit: 15 }),
    attention: attention.slice(0, 50),
  };
}
