/**
 * Ausgabe und Rücknahme von Material, Bewegungsprotokoll und Übersicht.
 */
import type { DashboardData, Issue, IssueLine, Material, Movement, MovementType, OpenLine } from '../shared/types';
import { addMovement, audit, getSettings, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { availableQty, getMaterial, likePattern, listMaterials } from './materials';
import { getPerson, personName } from './persons';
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
}

interface IssueRow {
  id: number;
  number: string;
  person_id: number | null;
  person_name: string;
  person_unit: string;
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
  };
}

function toIssue(r: IssueRow, lines: IssueLine[]): Issue {
  return {
    id: r.id,
    number: r.number,
    personId: r.person_id,
    personName: r.person_name,
    personUnit: r.person_unit,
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
  const lines = (db.prepare('SELECT * FROM issue_lines WHERE issue_id = ? ORDER BY id').all(id) as unknown as LineRow[]).map(toLine);
  return toIssue(row, lines);
}

export interface IssueFilter {
  status?: 'open' | 'closed' | 'all';
  search?: string;
  personId?: number | null;
  overdue?: boolean;
  limit?: number;
}

export function listIssues(db: DB, filter: IssueFilter = {}): Issue[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status === 'open' || filter.overdue) where.push('i.closed_at IS NULL');
  if (filter.status === 'closed') where.push('i.closed_at IS NOT NULL');
  if (filter.personId) {
    where.push('i.person_id = ?');
    params.push(filter.personId);
  }
  if (filter.overdue) {
    where.push('i.due_at IS NOT NULL AND i.due_at < ?');
    params.push(todayIso());
  }
  for (const term of (filter.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(i.number LIKE ? ESCAPE '\\' OR i.person_name LIKE ? ESCAPE '\\' OR i.person_unit LIKE ? ESCAPE '\\'
      OR i.purpose LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM issue_lines l WHERE l.issue_id = i.id AND
      (l.material_number LIKE ? ESCAPE '\\' OR l.material_name LIKE ? ESCAPE '\\' OR l.serial_number LIKE ? ESCAPE '\\')))`);
    params.push(p, p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 500, 5000));
  const rows = db
    .prepare(`SELECT i.* FROM issues i ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.issued_at DESC LIMIT ?`)
    .all(...params) as unknown as IssueRow[];
  if (!rows.length) return [];
  const lines = db
    .prepare(`SELECT * FROM issue_lines WHERE issue_id IN (${rows.map(() => '?').join(',')}) ORDER BY id`)
    .all(...rows.map((r) => r.id)) as unknown as LineRow[];
  const byIssue = new Map<number, IssueLine[]>();
  for (const l of lines) {
    const list = byIssue.get(l.issue_id) ?? [];
    list.push(toLine(l));
    byIssue.set(l.issue_id, list);
  }
  return rows.map((r) => toIssue(r, byIssue.get(r.id) ?? []));
}

export function openLinesFor(db: DB, filter: { materialId?: number; personId?: number; limit?: number } = {}): OpenLine[] {
  const where = ['l.consumed = 0', 'l.returned_qty < l.quantity'];
  const params: number[] = [];
  if (filter.materialId) {
    where.push('l.material_id = ?');
    params.push(filter.materialId);
  }
  if (filter.personId) {
    where.push('i.person_id = ?');
    params.push(filter.personId);
  }
  params.push(Math.min(filter.limit ?? 5000, 20000));
  const rows = db
    .prepare(
      `SELECT l.*, i.number AS issue_number, i.person_id, i.person_name, i.person_unit, i.issued_at, i.due_at
       FROM issue_lines l JOIN issues i ON i.id = l.issue_id WHERE ${where.join(' AND ')}
       ORDER BY (i.due_at IS NULL), i.due_at, i.issued_at LIMIT ?`,
    )
    .all(...params) as unknown as (LineRow & {
    issue_number: string;
    person_id: number | null;
    person_name: string;
    person_unit: string;
    issued_at: string;
    due_at: string | null;
  })[];
  return rows.map((r) => ({
    ...toLine(r),
    issueNumber: r.issue_number,
    personId: r.person_id,
    personName: r.person_name,
    personUnit: r.person_unit,
    issuedAt: r.issued_at,
    dueAt: r.due_at,
  }));
}

export function todayIso(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Ausgabe
// ---------------------------------------------------------------------------

export interface IssueInput {
  personId: number;
  dueAt: string | null;
  purpose: string;
  note: string;
  lines: { materialId: number; quantity: number }[];
}

export function createIssue(ctx: Ctx, input: IssueInput): Issue {
  if (!input.lines.length) throw badRequest('Bitte mindestens ein Material hinzufügen.');
  if (input.lines.length > 500) throw badRequest('Zu viele Positionen (höchstens 500).');
  return transaction(ctx.db, () => {
    const person = getPerson(ctx.db, input.personId);
    if (!person.active) throw conflict('Diese Person ist deaktiviert.');
    // gleiche Materialien zusammenfassen
    const merged = new Map<number, number>();
    for (const l of input.lines) merged.set(l.materialId, r3((merged.get(l.materialId) ?? 0) + l.quantity));

    const materials: { m: Material; qty: number }[] = [];
    for (const [materialId, qty] of merged) {
      const m = getMaterial(ctx.db, materialId);
      if (m.status !== 'active') throw conflict(`${m.number} „${m.name}“ ist nicht einsatzbereit und kann nicht ausgegeben werden.`);
      if (!(qty > 0)) throw badRequest(`${m.number}: Menge muss größer als 0 sein.`);
      if (m.kind === 'single') {
        if (qty !== 1) throw badRequest(`${m.number} ist ein Einzelstück (Menge 1).`);
        if (m.issuedQty > 0) {
          const holder = openLinesFor(ctx.db, { materialId })[0];
          throw conflict(`${m.number} „${m.name}“ ist bereits ausgegeben${holder ? ` an ${holder.personName} (${holder.issueNumber})` : ''}.`);
        }
      } else if (qty > availableQty(m)) {
        throw conflict(`${m.number} „${m.name}“: nur ${availableQty(m)} ${m.unit} verfügbar.`);
      }
      materials.push({ m, qty });
    }

    const settings = getSettings(ctx.db);
    const at = nowIso();
    const year = at.slice(0, 4);
    const seq = nextCounter(ctx, `issue-${year}`);
    const number = `${settings.issuePrefix}${year}-${String(seq).padStart(4, '0')}`;
    const name = personName(person);
    const result = ctx.db
      .prepare(
        `INSERT INTO issues (number, person_id, person_name, person_unit, issued_at, issued_by, due_at, purpose, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(number, person.id, name, person.unit, at, ctx.userName, input.dueAt, input.purpose, input.note);
    const issueId = Number(result.lastInsertRowid);
    const insertLine = ctx.db.prepare(
      `INSERT INTO issue_lines (issue_id, material_id, material_number, material_name, serial_number, unit, quantity, consumed, returned_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const { m, qty } of materials) {
      insertLine.run(issueId, m.id, m.number, m.name, m.serialNumber, m.unit, qty, m.consumable ? 1 : 0, m.consumable ? at : null);
      if (m.consumable) {
        ctx.db.prepare('UPDATE materials SET quantity = quantity - ?, updated_at = ? WHERE id = ?').run(qty, at, m.id);
      }
      addMovement(ctx, {
        type: m.consumable ? 'consume' : 'issue',
        materialId: m.id,
        materialNumber: m.number,
        materialName: m.name,
        quantity: qty,
        personId: person.id,
        personName: name,
        issueId,
        issueNumber: number,
        at,
      });
    }
    // Nur Verbrauchsmaterial → Vorgang ist sofort abgeschlossen
    if (materials.every(({ m }) => m.consumable)) {
      ctx.db.prepare('UPDATE issues SET closed_at = ? WHERE id = ?').run(at, issueId);
    }
    audit(ctx, 'issue', 'issue', issueId, `${number}: ${materials.length} Position(en) an ${name}`);
    return getIssue(ctx.db, issueId);
  });
}

export function updateIssue(ctx: Ctx, id: number, patch: { dueAt?: string | null; purpose?: string; note?: string; signed?: boolean }): Issue {
  return transaction(ctx.db, () => {
    const issue = getIssue(ctx.db, id);
    ctx.db.prepare('UPDATE issues SET due_at = ?, purpose = ?, note = ?, signed_at = ? WHERE id = ?').run(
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
      const row = ctx.db.prepare('SELECT * FROM issue_lines WHERE id = ?').get(item.lineId) as LineRow | undefined;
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
      const issue = ctx.db.prepare('SELECT number, person_id, person_name FROM issues WHERE id = ?').get(line.issueId) as {
        number: string;
        person_id: number | null;
        person_name: string;
      };
      addMovement(ctx, {
        type: 'return',
        materialId: line.materialId,
        materialNumber: line.materialNumber,
        materialName: line.materialName,
        quantity: qty,
        personId: issue.person_id,
        personName: issue.person_name,
        issueId: line.issueId,
        issueNumber: issue.number,
        note: [item.defect ? 'Mangel gemeldet' : '', note].filter(Boolean).join(' – '),
        at,
      });
      if (item.defect) {
        const m = getMaterial(ctx.db, line.materialId);
        if (m.status === 'active') {
          ctx.db.prepare(`UPDATE materials SET status = 'defect', updated_at = ? WHERE id = ?`).run(at, m.id);
          addMovement(ctx, {
            type: 'status',
            materialId: m.id,
            materialNumber: m.number,
            materialName: m.name,
            quantity: 0,
            note: ['Einsatzbereit → Defekt (bei Rücknahme)', note].filter(Boolean).join(' – '),
            at,
          });
        }
      }
      touched.add(line.issueId);
      returned += 1;
    }
    for (const issueId of touched) {
      const stillOpen = ctx.db
        .prepare('SELECT 1 FROM issue_lines WHERE issue_id = ? AND consumed = 0 AND returned_qty < quantity LIMIT 1')
        .get(issueId);
      if (!stillOpen) ctx.db.prepare('UPDATE issues SET closed_at = ? WHERE id = ? AND closed_at IS NULL').run(at, issueId);
    }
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
  person_id: number | null;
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
    personId: r.person_id,
    personName: r.person_name,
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
  personId?: number | null;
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
  if (filter.personId) {
    where.push('person_id = ?');
    params.push(filter.personId);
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
      m.status === 'defect' ||
      m.status === 'repair' ||
      (m.inspectionDue && m.inspectionDue <= inspectionLimit) ||
      (m.minQuantity !== null && m.kind === 'bulk' && m.quantity <= m.minQuantity),
  );
  const overdueIssues = new Set(openLines.filter((l) => l.dueAt && l.dueAt < today).map((l) => l.issueId));
  return {
    totals: {
      materials: materials.length,
      available: materials.filter((m) => m.status === 'active' && availableQty(m) > 0).length,
      issued: materials.filter((m) => m.issuedQty > 0).length,
      overdue: overdueIssues.size,
      unavailable: materials.filter((m) => m.status === 'defect' || m.status === 'repair').length,
      inspectionDue: materials.filter((m) => m.inspectionDue && m.inspectionDue <= inspectionLimit).length,
      lowStock: materials.filter((m) => m.minQuantity !== null && m.kind === 'bulk' && m.quantity <= m.minQuantity).length,
      openIssues: (db.prepare('SELECT COUNT(*) AS n FROM issues WHERE closed_at IS NULL').get() as { n: number }).n,
    },
    openLines: openLines.slice(0, 200),
    recent: listMovements(db, { limit: 15 }),
    attention: attention.slice(0, 50),
  };
}
