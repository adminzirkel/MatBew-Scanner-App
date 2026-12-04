/**
 * Werkstatt: Geräte per Scan an eine Werkstatt abgeben (Zustand „Instandsetzung“) und den
 * Übergabebeleg hinterlegen (Foto oder PDF, in der Datenbank und damit in jeder Sicherung).
 * Rückkehr per Scan: instand gesetzt → verfügbar, nicht instandsetzbar → ausgemustert.
 */
import { materialIdent } from '../shared/materialInfo';
import type {
  MaterialStatus,
  WorkshopDocument,
  WorkshopDocumentKind,
  WorkshopItem,
  WorkshopOrder,
  WorkshopOutcome,
} from '../shared/types';
import { MATERIAL_STATUS_LABELS } from '../shared/types';
import { addMovement, audit, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { getMaterial, likePattern } from './materials';
import { assertNotReserved } from './reservations';
import { badRequest, conflict, notFound, obj, oneOf, str } from './validate';

/** Größe eines Belegs (Datei) höchstens. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_DOCUMENTS_PER_ORDER = 30;

const DOCUMENT_TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'application/pdf': { ext: 'pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};

interface ItemRow {
  id: number;
  order_id: number;
  order_number: string;
  material_id: number | null;
  material_number: string;
  material_ident: string;
  material_name: string;
  defect: string;
  returned_at: string | null;
  returned_by: string;
  outcome: WorkshopOutcome | null;
  return_note: string;
}

interface OrderRow {
  id: number;
  number: string;
  workshop: string;
  order_number: string;
  note: string;
  sent_at: string;
  sent_by: string;
  closed_at: string | null;
}

const ITEM_SELECT = `SELECT w.*, o.number AS order_number FROM workshop_items w JOIN workshop_orders o ON o.id = w.order_id`;

function toItem(r: ItemRow): WorkshopItem {
  return {
    id: r.id,
    orderId: r.order_id,
    orderNumber: r.order_number,
    materialId: r.material_id,
    materialNumber: r.material_number,
    materialIdent: r.material_ident || r.material_number,
    materialName: r.material_name,
    defect: r.defect,
    returnedAt: r.returned_at,
    returnedBy: r.returned_by,
    outcome: r.outcome,
    returnNote: r.return_note,
  };
}

function documentsOf(db: DB, orderIds: number[]): WorkshopDocument[] {
  if (!orderIds.length) return [];
  return (
    db
      .prepare(
        `SELECT id, order_id, kind, file_name, mime, size, created_at, created_by FROM workshop_documents
         WHERE order_id IN (${orderIds.map(() => '?').join(',')}) ORDER BY id`,
      )
      .all(...orderIds) as {
      id: number;
      order_id: number;
      kind: WorkshopDocumentKind;
      file_name: string;
      mime: string;
      size: number;
      created_at: string;
      created_by: string;
    }[]
  ).map((d) => ({ id: d.id, orderId: d.order_id, kind: d.kind, fileName: d.file_name, mime: d.mime, size: d.size, createdAt: d.created_at, createdBy: d.created_by }));
}

function toOrders(db: DB, rows: OrderRow[]): WorkshopOrder[] {
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? (db.prepare(`${ITEM_SELECT} WHERE w.order_id IN (${ids.map(() => '?').join(',')}) ORDER BY w.id`).all(...ids) as unknown as ItemRow[]).map(toItem)
    : [];
  const docs = documentsOf(db, ids);
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    workshop: r.workshop,
    orderNumber: r.order_number,
    note: r.note,
    sentAt: r.sent_at,
    sentBy: r.sent_by,
    closedAt: r.closed_at,
    items: items.filter((i) => i.orderId === r.id),
    documents: docs.filter((d) => d.orderId === r.id),
  }));
}

export function getWorkshopOrder(db: DB, id: number): WorkshopOrder {
  const row = db.prepare('SELECT * FROM workshop_orders WHERE id = ?').get(id) as OrderRow | undefined;
  if (!row) throw notFound('Werkstattauftrag nicht gefunden.');
  return toOrders(db, [row])[0]!;
}

export interface WorkshopFilter {
  status?: 'open' | 'closed' | 'all';
  search?: string;
  materialId?: number | null;
  limit?: number;
}

export function listWorkshopOrders(db: DB, filter: WorkshopFilter = {}): WorkshopOrder[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status === 'open') where.push('o.closed_at IS NULL');
  if (filter.status === 'closed') where.push('o.closed_at IS NOT NULL');
  if (filter.materialId) {
    where.push('o.id IN (SELECT order_id FROM workshop_items WHERE material_id = ?)');
    params.push(filter.materialId);
  }
  for (const term of (filter.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = likePattern(term);
    where.push(`(o.number LIKE ? ESCAPE '\\' OR o.workshop LIKE ? ESCAPE '\\' OR o.order_number LIKE ? ESCAPE '\\' OR o.note LIKE ? ESCAPE '\\'
      OR o.id IN (SELECT order_id FROM workshop_items WHERE material_ident LIKE ? ESCAPE '\\' OR material_name LIKE ? ESCAPE '\\' OR defect LIKE ? ESCAPE '\\'))`);
    params.push(p, p, p, p, p, p, p);
  }
  params.push(Math.min(filter.limit ?? 500, 5000));
  const rows = db
    .prepare(`SELECT o.* FROM workshop_orders o ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.closed_at IS NULL DESC, o.sent_at DESC LIMIT ?`)
    .all(...params) as unknown as OrderRow[];
  return toOrders(db, rows);
}

/** Werkstätten früherer Aufträge als Vorschläge. */
export function listWorkshops(db: DB): string[] {
  return (
    db.prepare(`SELECT workshop FROM workshop_orders WHERE workshop != '' GROUP BY workshop COLLATE NOCASE ORDER BY MAX(id) DESC LIMIT 100`).all() as {
      workshop: string;
    }[]
  ).map((r) => r.workshop);
}

/** Offener Werkstatt-Eintrag eines Geräts (für die Rückkehr per Scan). */
export function openWorkshopItem(db: DB, materialId: number): WorkshopItem | null {
  const row = db.prepare(`${ITEM_SELECT} WHERE w.material_id = ? AND w.returned_at IS NULL ORDER BY w.id DESC LIMIT 1`).get(materialId) as ItemRow | undefined;
  return row ? toItem(row) : null;
}

/** Beleg prüfen: data:-URL mit erlaubtem Typ, Inhalt passt zum Typ, Größe begrenzt. */
export function parseDocument(value: unknown): { fileName: string; mime: string; data: Buffer; kind: WorkshopDocumentKind } {
  const b = obj(value);
  const raw = typeof b.data === 'string' ? b.data : '';
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
  if (!m) throw badRequest('Ungültiger Beleg (erlaubt: PDF, JPEG, PNG, WebP).');
  const mime = m[1]!;
  const type = DOCUMENT_TYPES[mime];
  if (!type) throw badRequest('Beleg: nur PDF, JPEG, PNG oder WebP.');
  if (m[2]!.length > Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 4) throw badRequest(`Beleg zu groß (höchstens ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB).`);
  const data = Buffer.from(m[2]!, 'base64');
  if (!data.length || !type.magic(data)) throw badRequest('Der Beleg ist beschädigt oder hat nicht den angegebenen Dateityp.');
  // Dateiname ohne Pfad und Sonderzeichen, Endung passend zum Typ
  const base = str(b.fileName, { max: 150 })
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[^\p{L}\p{N} ._()+-]+/gu, '_')
    .slice(0, 100)
    .replace(/[. ]+$/, '')
    .trim();
  return { fileName: `${base || 'Beleg'}.${type.ext}`, mime, data, kind: oneOf(b.kind, ['handover', 'return'] as const, 'Art des Belegs', 'handover') };
}

function insertDocument(ctx: Ctx, orderId: number, doc: ReturnType<typeof parseDocument>, at: string): number {
  const count = (ctx.db.prepare('SELECT COUNT(*) AS n FROM workshop_documents WHERE order_id = ?').get(orderId) as { n: number }).n;
  if (count >= MAX_DOCUMENTS_PER_ORDER) throw conflict(`Höchstens ${MAX_DOCUMENTS_PER_ORDER} Belege je Auftrag.`);
  return Number(
    ctx.db
      .prepare('INSERT INTO workshop_documents (order_id, kind, file_name, mime, size, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(orderId, doc.kind, doc.fileName, doc.mime, doc.data.length, doc.data, at, ctx.userName).lastInsertRowid,
  );
}

export interface WorkshopSendInput {
  workshop: string;
  orderNumber: string;
  note: string;
  items: { materialId: number; defect: string }[];
  documents: ReturnType<typeof parseDocument>[];
}

export function parseSendInput(body: unknown): WorkshopSendInput {
  const b = obj(body);
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 500).map((x) => {
    const o = obj(x);
    const id = Number(o.materialId);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('Ungültiges Material.');
    return { materialId: id, defect: str(o.defect, { max: 500 }) };
  });
  return {
    workshop: str(b.workshop, { max: 200 }),
    orderNumber: str(b.orderNumber, { max: 100 }),
    note: str(b.note, { max: 2000 }),
    items,
    documents: (Array.isArray(b.documents) ? b.documents : []).slice(0, MAX_DOCUMENTS_PER_ORDER).map(parseDocument),
  };
}

/** Gerät für die Werkstatt prüfen: vorhanden, nicht ausgemustert, nicht ausgegeben, nicht schon dort. */
function checkSendable(db: DB, materialId: number) {
  const m = getMaterial(db, materialId);
  const who = `${materialIdent(m)} „${m.name}“`;
  if (m.status === 'retired') throw conflict(`${who} ist ausgemustert.`);
  if (m.issuedQty > 0) throw conflict(`${who} ist ausgegeben – bitte zuerst zurücknehmen.`);
  const open = openWorkshopItem(db, materialId);
  if (open) throw conflict(`${who} ist bereits in der Werkstatt (${open.orderNumber}).`);
  return m;
}

function addItems(ctx: Ctx, orderId: number, number: string, workshop: string, items: WorkshopSendInput['items'], at: string): void {
  const seen = new Set<number>();
  const insert = ctx.db.prepare(
    'INSERT INTO workshop_items (order_id, material_id, material_number, material_ident, material_name, defect) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const item of items) {
    if (seen.has(item.materialId)) continue;
    seen.add(item.materialId);
    const m = checkSendable(ctx.db, item.materialId);
    insert.run(orderId, m.id, m.number, materialIdent(m), m.name, item.defect);
    if (m.status !== 'repair') ctx.db.prepare(`UPDATE materials SET status = 'repair', updated_at = ? WHERE id = ?`).run(at, m.id);
    else ctx.db.prepare('UPDATE materials SET updated_at = ? WHERE id = ?').run(at, m.id);
    addMovement(ctx, {
      type: 'workshop',
      materialId: m.id,
      materialNumber: m.number,
      materialName: m.name,
      quantity: 0,
      issueNumber: number,
      note: [`an Werkstatt${workshop ? ` ${workshop}` : ''} (${number})`, m.status !== 'repair' ? `${MATERIAL_STATUS_LABELS[m.status]} → ${MATERIAL_STATUS_LABELS.repair}` : '', item.defect]
        .filter(Boolean)
        .join(' – '),
      at,
    });
  }
}

/** Abgabe an die Werkstatt: neuer Auftrag mit Geräten und Übergabebeleg(en). */
export function sendToWorkshop(ctx: Ctx, input: WorkshopSendInput): WorkshopOrder {
  if (!input.items.length) throw badRequest('Bitte mindestens ein Gerät scannen.');
  return transaction(ctx.db, () => {
    // erst alle Geräte prüfen, damit keine Nummer verloren geht
    for (const item of input.items) checkSendable(ctx.db, item.materialId);
    const at = nowIso();
    const year = at.slice(0, 4);
    const number = `W-${year}-${String(nextCounter(ctx, `workshop-${year}`)).padStart(4, '0')}`;
    if (ctx.db.prepare('SELECT 1 FROM workshop_orders WHERE number = ?').get(number)) throw conflict(`Die Nummer ${number} ist schon vergeben.`);
    const id = Number(
      ctx.db
        .prepare('INSERT INTO workshop_orders (number, workshop, order_number, note, sent_at, sent_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(number, input.workshop, input.orderNumber, input.note, at, ctx.userName).lastInsertRowid,
    );
    addItems(ctx, id, number, input.workshop, input.items, at);
    for (const doc of input.documents) insertDocument(ctx, id, { ...doc, kind: 'handover' }, at);
    const n = input.items.length;
    audit(ctx, 'workshop-send', 'workshop', id, `${number}: ${n} ${n === 1 ? 'Gerät' : 'Geräte'} an Werkstatt${input.workshop ? ` ${input.workshop}` : ''}`);
    return getWorkshopOrder(ctx.db, id);
  });
}

/** Weitere Geräte zu einem offenen Auftrag. */
export function addToWorkshopOrder(ctx: Ctx, orderId: number, items: WorkshopSendInput['items']): WorkshopOrder {
  if (!items.length) throw badRequest('Bitte mindestens ein Gerät angeben.');
  return transaction(ctx.db, () => {
    const order = getWorkshopOrder(ctx.db, orderId);
    const at = nowIso();
    addItems(ctx, orderId, order.number, order.workshop, items, at);
    ctx.db.prepare('UPDATE workshop_orders SET closed_at = NULL WHERE id = ?').run(orderId);
    audit(ctx, 'workshop-send', 'workshop', orderId, `${order.number}: ${items.length} weitere(s) Gerät(e)`);
    return getWorkshopOrder(ctx.db, orderId);
  });
}

export function updateWorkshopOrder(ctx: Ctx, orderId: number, body: unknown): WorkshopOrder {
  const b = obj(body);
  return transaction(ctx.db, () => {
    const order = getWorkshopOrder(ctx.db, orderId);
    ctx.db
      .prepare('UPDATE workshop_orders SET workshop = ?, order_number = ?, note = ? WHERE id = ?')
      .run(
        b.workshop === undefined ? order.workshop : str(b.workshop, { max: 200 }),
        b.orderNumber === undefined ? order.orderNumber : str(b.orderNumber, { max: 100 }),
        b.note === undefined ? order.note : str(b.note, { max: 2000 }),
        orderId,
      );
    audit(ctx, 'update', 'workshop', orderId, `${order.number} geändert`);
    return getWorkshopOrder(ctx.db, orderId);
  });
}

function refreshOrder(db: DB, orderId: number, at: string): void {
  const open = (db.prepare('SELECT COUNT(*) AS n FROM workshop_items WHERE order_id = ? AND returned_at IS NULL').get(orderId) as { n: number }).n;
  db.prepare('UPDATE workshop_orders SET closed_at = ? WHERE id = ?').run(open ? null : at, orderId);
}

export interface WorkshopReturnInput {
  itemId: number;
  outcome: 'repaired' | 'retired';
  note: string;
}

export function parseReturnInput(body: unknown): WorkshopReturnInput[] {
  const b = obj(body);
  return (Array.isArray(b.items) ? b.items : []).slice(0, 500).map((x) => {
    const o = obj(x);
    const id = Number(o.itemId);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('Ungültiger Eintrag.');
    return { itemId: id, outcome: oneOf(o.outcome, ['repaired', 'retired'] as const, 'Ergebnis', 'repaired'), note: str(o.note, { max: 500 }) };
  });
}

/** Rückkehr aus der Werkstatt: instand gesetzt → verfügbar, nicht instandsetzbar → ausgemustert. */
export function returnFromWorkshop(ctx: Ctx, items: WorkshopReturnInput[]): WorkshopOrder[] {
  if (!items.length) throw badRequest('Bitte mindestens ein Gerät scannen.');
  return transaction(ctx.db, () => {
    const at = nowIso();
    const touched = new Set<number>();
    for (const input of items) {
      const row = ctx.db.prepare(`${ITEM_SELECT} WHERE w.id = ?`).get(input.itemId) as ItemRow | undefined;
      if (!row) throw notFound('Werkstatt-Eintrag nicht gefunden.');
      const item = toItem(row);
      if (item.returnedAt) throw conflict(`${item.materialIdent} ist bereits aus der Werkstatt zurück.`);
      ctx.db
        .prepare('UPDATE workshop_items SET returned_at = ?, returned_by = ?, outcome = ?, return_note = ? WHERE id = ?')
        .run(at, ctx.userName, input.outcome, input.note, item.id);
      touched.add(item.orderId);
      if (!item.materialId) continue;
      const m = getMaterial(ctx.db, item.materialId);
      const status: MaterialStatus = input.outcome === 'retired' ? 'retired' : 'active';
      if (status === 'retired' && m.issuedQty > 0) throw conflict(`${item.materialIdent} ist ausgegeben und kann nicht ausgemustert werden.`);
      if (status === 'retired' && m.status !== 'retired') assertNotReserved(ctx.db, m.id, 'ausgemustert');
      if (m.status !== status) ctx.db.prepare('UPDATE materials SET status = ?, updated_at = ? WHERE id = ?').run(status, at, m.id);
      addMovement(ctx, {
        type: 'workshop',
        materialId: m.id,
        materialNumber: m.number,
        materialName: m.name,
        quantity: 0,
        issueNumber: item.orderNumber,
        note: [
          `zurück aus der Werkstatt (${item.orderNumber}): ${input.outcome === 'retired' ? 'nicht instandsetzbar' : 'instand gesetzt'}`,
          m.status !== status ? `${MATERIAL_STATUS_LABELS[m.status]} → ${MATERIAL_STATUS_LABELS[status]}` : '',
          input.note,
        ]
          .filter(Boolean)
          .join(' – '),
        at,
      });
    }
    for (const orderId of touched) refreshOrder(ctx.db, orderId, at);
    audit(ctx, 'workshop-return', 'workshop', touched.size === 1 ? [...touched][0]! : '', `${items.length} Gerät(e) aus der Werkstatt zurück`);
    return [...touched].map((id) => getWorkshopOrder(ctx.db, id));
  });
}

/**
 * Zustand wurde außerhalb der Werkstatt-Rückkehr geändert (z. B. im Materialformular auf „Verfügbar“):
 * offene Werkstatt-Einträge des Geräts gelten dann als erledigt.
 */
export function releaseWorkshopItems(db: DB, materialId: number, status: MaterialStatus, userName: string, at: string): void {
  if (status === 'repair') return;
  const open = db.prepare('SELECT id, order_id FROM workshop_items WHERE material_id = ? AND returned_at IS NULL').all(materialId) as { id: number; order_id: number }[];
  for (const item of open) {
    db.prepare(`UPDATE workshop_items SET returned_at = ?, returned_by = ?, outcome = 'other', return_note = ? WHERE id = ?`).run(
      at,
      userName,
      `Zustand geändert: ${MATERIAL_STATUS_LABELS[status]}`,
      item.id,
    );
    refreshOrder(db, item.order_id, at);
  }
}

export function addWorkshopDocument(ctx: Ctx, orderId: number, body: unknown): WorkshopDocument {
  const doc = parseDocument(body);
  return transaction(ctx.db, () => {
    const order = getWorkshopOrder(ctx.db, orderId);
    const id = insertDocument(ctx, orderId, doc, nowIso());
    audit(ctx, 'workshop-document', 'workshop', orderId, `${order.number}: Beleg „${doc.fileName}“ hinzugefügt`);
    return documentsOf(ctx.db, [orderId]).find((d) => d.id === id)!;
  });
}

/** Inhalt eines Belegs als data:-URL. */
export function getWorkshopDocument(db: DB, id: number): WorkshopDocument & { data: string } {
  const row = db.prepare('SELECT order_id, mime, data FROM workshop_documents WHERE id = ?').get(id) as
    | { order_id: number; mime: string; data: Uint8Array }
    | undefined;
  if (!row) throw notFound('Beleg nicht gefunden.');
  const meta = documentsOf(db, [row.order_id]).find((d) => d.id === id)!;
  return { ...meta, data: `data:${row.mime};base64,${Buffer.from(row.data).toString('base64')}` };
}

export function deleteWorkshopDocument(ctx: Ctx, id: number): void {
  transaction(ctx.db, () => {
    const row = ctx.db.prepare('SELECT d.order_id, d.file_name, o.number FROM workshop_documents d JOIN workshop_orders o ON o.id = d.order_id WHERE d.id = ?').get(id) as
      | { order_id: number; file_name: string; number: string }
      | undefined;
    if (!row) throw notFound('Beleg nicht gefunden.');
    ctx.db.prepare('DELETE FROM workshop_documents WHERE id = ?').run(id);
    audit(ctx, 'workshop-document-delete', 'workshop', row.order_id, `${row.number}: Beleg „${row.file_name}“ gelöscht`);
  });
}
