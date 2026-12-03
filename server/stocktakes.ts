/**
 * Inventur: Bestandsaufnahme eines Lagerorts (oder aller) per Scanner.
 *
 * Beim Start wird festgehalten, welches Material zum Lagerort gehört. Während der Inventur zeigen
 * die Einträge den aktuellen Stand aus MatBew (z. B. inzwischen zurückgegebenes Material), beim
 * Abschluss wird dieser Stand eingefroren. Einzelstücke werden durch Scannen erfasst,
 * Mengenartikel gezählt. Die einzelnen Scans stehen mit Zeit und Benutzer in den Einträgen der
 * Inventur; ins Änderungsprotokoll kommen Beginn, Abschluss und Abbruch.
 */
import type {
  MaterialKind,
  MaterialStatus,
  Stocktake,
  StocktakeDetail,
  StocktakeItem,
  StocktakeItemState,
  StocktakeScanResult,
  StocktakeStatus,
  StocktakeSummary,
} from '../shared/types';
import { addMovement, audit, nextCounter, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { getMaterial, lookupScan } from './materials';
import { badRequest, conflict, notFound } from './validate';

const ISSUED_SQL = `COALESCE((SELECT SUM(l.quantity - l.returned_qty) FROM issue_lines l
  WHERE l.material_id = m.id AND l.consumed = 0 AND l.returned_qty < l.quantity), 0)`;
const ISSUED_TO_SQL = `(SELECT group_concat(DISTINCT NULLIF(l.recipient, '')) FROM issue_lines l
  WHERE l.material_id = m.id AND l.consumed = 0 AND l.returned_qty < l.quantity)`;

interface StocktakeRow {
  id: number;
  number: string;
  location_id: number | null;
  location_name: string;
  status: StocktakeStatus;
  note: string;
  result: string;
  started_at: string;
  started_by: string;
  closed_at: string | null;
  closed_by: string;
}

interface ItemRow {
  id: number;
  material_id: number | null;
  material_number: string;
  material_name: string;
  kind: MaterialKind;
  unit: string;
  in_scope: number;
  expected_qty: number;
  issued_qty: number;
  issued_to: string;
  location_name: string;
  material_status: MaterialStatus;
  counted_qty: number | null;
  scanned_at: string | null;
  scanned_by: string;
  // aktueller Stand des Materials (nur während der Inventur verwendet)
  m_id: number | null;
  m_number: string | null;
  m_ident: string | null;
  m_name: string | null;
  m_kind: MaterialKind | null;
  m_unit: string | null;
  m_quantity: number | null;
  m_status: MaterialStatus | null;
  m_location_name: string | null;
  m_issued: number | null;
  m_issued_to: string | null;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function emptySummary(): StocktakeSummary {
  return { open: 0, found: 0, missing: 0, uncounted: 0, issued: 0, 'issued-found': 0, counted: 0, difference: 0, 'wrong-location': 0, retired: 0 };
}

function itemState(i: Omit<StocktakeItem, 'state'>, open: boolean): StocktakeItemState {
  if (!i.inScope) return i.status === 'retired' ? 'retired' : 'wrong-location';
  const recorded = i.countedQty !== null;
  if (i.kind === 'single') {
    if (recorded) return i.issuedQty > 0 ? 'issued-found' : 'found';
    if (i.issuedQty > 0) return 'issued';
    return open ? 'open' : 'missing';
  }
  if (!recorded) {
    if (i.expectedQty <= 0 && i.issuedQty > 0) return 'issued';
    return open ? 'open' : 'uncounted';
  }
  return round(i.countedQty!) === round(i.expectedQty) ? 'counted' : 'difference';
}

function toItem(row: ItemRow, open: boolean): StocktakeItem {
  // Während der Inventur gilt der aktuelle Stand des Materials, danach der eingefrorene.
  const live = open && row.m_id !== null;
  const issuedQty = live ? round(row.m_issued ?? 0) : row.issued_qty;
  const base = {
    id: row.id,
    materialId: row.material_id,
    number: live ? row.m_number! : row.material_number,
    ident: row.m_ident || (live ? row.m_number! : row.material_number),
    name: live ? row.m_name! : row.material_name,
    kind: live ? row.m_kind! : row.kind,
    unit: live ? row.m_unit! : row.unit,
    inScope: row.in_scope === 1,
    expectedQty: live ? round(Math.max(0, (row.m_quantity ?? 0) - issuedQty)) : row.expected_qty,
    issuedQty,
    issuedTo: (live ? (row.m_issued_to ?? '') : row.issued_to).split(',').filter(Boolean).join(', '),
    locationName: live ? (row.m_location_name ?? '') : row.location_name,
    status: live ? row.m_status! : row.material_status,
    countedQty: row.counted_qty,
    scannedAt: row.scanned_at,
    scannedBy: row.scanned_by,
  };
  return { ...base, state: itemState(base, open) };
}

function loadItems(db: DB, stocktakeId: number, open: boolean): StocktakeItem[] {
  const rows = db
    .prepare(
      `SELECT s.*, m.id AS m_id, m.number AS m_number, COALESCE(NULLIF(m.serial_number, ''), NULLIF(m.supply_number, '')) AS m_ident, m.name AS m_name, m.kind AS m_kind, m.unit AS m_unit,
         m.quantity AS m_quantity, m.status AS m_status, loc.name AS m_location_name,
         ${open ? ISSUED_SQL : 'NULL'} AS m_issued, ${open ? ISSUED_TO_SQL : 'NULL'} AS m_issued_to
       FROM stocktake_items s
       LEFT JOIN materials m ON m.id = s.material_id
       LEFT JOIN locations loc ON loc.id = m.location_id
       WHERE s.stocktake_id = ?
       ORDER BY s.in_scope DESC, s.material_number COLLATE NOCASE`,
    )
    .all(stocktakeId) as unknown as ItemRow[];
  return rows.map((r) => toItem(r, open));
}

function summarize(items: StocktakeItem[]): StocktakeSummary {
  const s = emptySummary();
  for (const i of items) s[i.state] += 1;
  return s;
}

function toStocktake(row: StocktakeRow, items: StocktakeItem[]): Stocktake {
  return {
    id: row.id,
    number: row.number,
    locationId: row.location_id,
    locationName: row.location_name,
    status: row.status,
    note: row.note,
    result: row.result,
    startedAt: row.started_at,
    startedBy: row.started_by,
    closedAt: row.closed_at,
    closedBy: row.closed_by,
    summary: summarize(items),
  };
}

function getRow(db: DB, id: number): StocktakeRow {
  const row = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(id) as StocktakeRow | undefined;
  if (!row) throw notFound('Inventur nicht gefunden.');
  return row;
}

function openRow(db: DB, id: number): StocktakeRow {
  const row = getRow(db, id);
  if (row.status !== 'open') throw conflict(`Die Inventur ${row.number} ist bereits ${row.status === 'closed' ? 'abgeschlossen' : 'abgebrochen'}.`);
  return row;
}

export function getStocktake(db: DB, id: number): StocktakeDetail {
  const row = getRow(db, id);
  const items = loadItems(db, id, row.status === 'open');
  return { stocktake: toStocktake(row, items), items };
}

export function listStocktakes(db: DB, opts: { includeCancelled?: boolean } = {}): Stocktake[] {
  const rows = db
    .prepare(
      `SELECT * FROM stocktakes ${opts.includeCancelled ? '' : "WHERE status != 'cancelled'"}
       ORDER BY status = 'open' DESC, started_at DESC LIMIT 200`,
    )
    .all() as unknown as StocktakeRow[];
  return rows.map((r) => toStocktake(r, loadItems(db, r.id, r.status === 'open')));
}

/** Gehört das Material zum Umfang der Inventur? (Lagerort passt, nicht ausgemustert) */
function inScope(st: StocktakeRow, m: { locationId: number | null; status: MaterialStatus }): boolean {
  return m.status !== 'retired' && (st.location_id === null || m.locationId === st.location_id);
}

export function startStocktake(ctx: Ctx, locationId: number | null, note: string): StocktakeDetail {
  return transaction(ctx.db, () => {
    let locationName = '';
    if (locationId !== null) {
      const loc = ctx.db.prepare('SELECT name FROM locations WHERE id = ?').get(locationId) as { name: string } | undefined;
      if (!loc) throw badRequest('Lagerort unbekannt.');
      locationName = loc.name;
    }
    const running = ctx.db.prepare("SELECT number FROM stocktakes WHERE status = 'open' AND location_id IS ?").get(locationId) as
      | { number: string }
      | undefined;
    if (running) throw conflict(`Für ${locationName ? `„${locationName}“` : 'alle Lagerorte'} läuft bereits die Inventur ${running.number}.`);

    const seq = nextCounter(ctx, 'stocktake');
    const number = `INV-${String(seq).padStart(4, '0')}`;
    const at = nowIso();
    const id = Number(
      ctx.db
        .prepare('INSERT INTO stocktakes (number, location_id, location_name, note, started_at, started_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(number, locationId, locationName, note, at, ctx.userName).lastInsertRowid,
    );
    // Schnappschuss: alles, was zum Lagerort gehört (ohne ausgemustertes Material)
    ctx.db
      .prepare(
        `INSERT INTO stocktake_items (stocktake_id, material_id, material_number, material_name, kind, unit, in_scope,
           expected_qty, issued_qty, issued_to, location_name, material_status)
         SELECT ?, m.id, m.number, m.name, m.kind, m.unit, 1,
           MAX(0, m.quantity - ${ISSUED_SQL}), ${ISSUED_SQL}, COALESCE(${ISSUED_TO_SQL}, ''), COALESCE(loc.name, ''), m.status
         FROM materials m LEFT JOIN locations loc ON loc.id = m.location_id
         WHERE m.status != 'retired' ${locationId !== null ? 'AND m.location_id = ?' : ''}`,
      )
      .run(...(locationId !== null ? [id, locationId] : [id]));
    const count = (ctx.db.prepare('SELECT COUNT(*) AS n FROM stocktake_items WHERE stocktake_id = ?').get(id) as { n: number }).n;
    audit(ctx, 'start', 'stocktake', id, `Inventur ${number} begonnen: ${locationName || 'alle Lagerorte'} (${count} Materialien)`);
    return getStocktake(ctx.db, id);
  });
}

function findItem(db: DB, stocktakeId: number, materialId: number): StocktakeItem | null {
  const open = getRow(db, stocktakeId).status === 'open';
  return loadItems(db, stocktakeId, open).find((i) => i.materialId === materialId) ?? null;
}

/** Material erfassen: per Scan (Code, Nummer, Seriennummer …) oder Auswahl aus der Liste. */
export function scanStocktake(ctx: Ctx, id: number, input: { code?: string; materialId?: number }): StocktakeScanResult {
  return transaction(ctx.db, () => {
    const st = openRow(ctx.db, id);
    let materialId = input.materialId ?? null;
    if (!materialId) {
      const found = lookupScan(ctx.db, input.code ?? '');
      if (found.kind !== 'material') throw notFound(`Unbekannter Code: ${found.raw}`);
      materialId = found.material.id;
    }
    const m = getMaterial(ctx.db, materialId);
    let item = findItem(ctx.db, id, m.id);
    if (!item) {
      // Nicht im Schnappschuss: neu angelegt, anderer Lagerort oder ausgemustert
      ctx.db
        .prepare(
          `INSERT INTO stocktake_items (stocktake_id, material_id, material_number, material_name, kind, unit, in_scope, location_name, material_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`,
        )
        .run(id, m.id, m.number, m.name, m.kind, m.unit, inScope(st, m) ? 1 : 0, m.status);
      item = findItem(ctx.db, id, m.id)!;
    }

    const label = `${item.ident} ${item.name}`;
    const at = nowIso();
    if (item.kind === 'bulk' && item.inScope) {
      return { result: 'count', message: `${label}: bitte zählen.`, item };
    }
    if (item.countedQty !== null) return { result: 'again', message: `${label} ist schon erfasst.`, item };
    ctx.db
      .prepare('UPDATE stocktake_items SET counted_qty = ?, scanned_at = ?, scanned_by = ? WHERE id = ?')
      .run(item.kind === 'single' ? 1 : null, at, ctx.userName, item.id);
    item = findItem(ctx.db, id, m.id)!;
    if (item.state === 'retired') return { result: 'retired', message: `${label} ist ausgemustert, liegt aber hier.`, item };
    if (item.state === 'wrong-location') {
      return {
        result: 'wrong-location',
        message: item.locationName ? `${label} gehört zum Lagerort „${item.locationName}“.` : `${label} hat keinen Lagerort.`,
        item,
      };
    }
    if (item.state === 'issued-found') {
      return { result: 'issued', message: `${label} ist laut MatBew ausgegeben${item.issuedTo ? ` an ${item.issuedTo}` : ''} – bitte Rücknahme buchen.`, item };
    }
    return { result: 'found', message: `${label} erfasst.`, item };
  });
}

/** Zählung eines Mengenartikels eintragen oder einen Eintrag zurücksetzen (null). */
export function setStocktakeCount(ctx: Ctx, id: number, itemId: number, countedQty: number | null): StocktakeItem {
  return transaction(ctx.db, () => {
    openRow(ctx.db, id);
    const item = loadItems(ctx.db, id, true).find((i) => i.id === itemId);
    if (!item) throw notFound('Eintrag nicht gefunden.');
    if (countedQty !== null) {
      if (countedQty < 0) throw badRequest('Die Menge kann nicht negativ sein.');
      if (item.kind === 'single' && countedQty !== 1) throw badRequest('Einzelstücke werden gescannt (Menge 1).');
    }
    ctx.db
      .prepare('UPDATE stocktake_items SET counted_qty = ?, scanned_at = ?, scanned_by = ? WHERE id = ?')
      .run(countedQty, countedQty === null ? null : nowIso(), countedQty === null ? '' : ctx.userName, itemId);
    // Ein zurückgesetzter Eintrag, der nicht zum Umfang gehört, verschwindet wieder
    if (countedQty === null && !item.inScope) ctx.db.prepare('DELETE FROM stocktake_items WHERE id = ?').run(itemId);
    const updated = loadItems(ctx.db, id, true).find((i) => i.id === itemId);
    return updated ?? { ...item, countedQty: null, scannedAt: null, scannedBy: '' };
  });
}

/**
 * Inventur abschließen: aktuellen Stand einfrieren, auf Wunsch gezählte Mengen übernehmen und
 * falsch einsortiertes Material dem Lagerort zuordnen. Vorgefundenes Material bekommt das Datum.
 */
export function closeStocktake(ctx: Ctx, id: number, opts: { applyQuantities: boolean; applyLocations: boolean; note: string }): StocktakeDetail {
  return transaction(ctx.db, () => {
    const st = openRow(ctx.db, id);
    const items = loadItems(ctx.db, id, true);
    const at = nowIso();
    const freeze = ctx.db.prepare(
      `UPDATE stocktake_items SET material_number = ?, material_name = ?, kind = ?, unit = ?, expected_qty = ?, issued_qty = ?,
         issued_to = ?, location_name = ?, material_status = ? WHERE id = ?`,
    );
    for (const i of items) freeze.run(i.number, i.name, i.kind, i.unit, i.expectedQty, i.issuedQty, i.issuedTo, i.locationName, i.status, i.id);

    let quantities = 0;
    if (opts.applyQuantities) {
      for (const i of items.filter((x) => x.state === 'difference' && x.materialId !== null)) {
        const m = getMaterial(ctx.db, i.materialId!);
        const newQty = round(i.countedQty! + m.issuedQty);
        ctx.db.prepare('UPDATE materials SET quantity = ?, updated_at = ? WHERE id = ?').run(newQty, at, m.id);
        addMovement(ctx, {
          type: 'adjust',
          materialId: m.id,
          materialNumber: m.number,
          materialName: m.name,
          quantity: round(newQty - m.quantity),
          note: `Inventur ${st.number}: ${m.quantity} → ${newQty}`,
        });
        quantities += 1;
      }
    }

    let moved = 0;
    if (opts.applyLocations && st.location_id !== null) {
      const move = ctx.db.prepare('UPDATE materials SET location_id = ?, updated_at = ? WHERE id = ?');
      for (const i of items.filter((x) => x.state === 'wrong-location' && x.materialId !== null)) {
        move.run(st.location_id, at, i.materialId);
        moved += 1;
      }
    }

    const seen = ctx.db.prepare('UPDATE materials SET last_seen_at = ? WHERE id = ?');
    for (const i of items) if (i.scannedAt && i.materialId !== null) seen.run(i.scannedAt, i.materialId);

    const s = summarize(items.map((i) => ({ ...i, state: itemState(i, false) })));
    const parts = [
      `${s.found + s['issued-found'] + s.counted + s.difference} erfasst`,
      s.missing && `${s.missing} ${s.missing === 1 ? 'fehlt' : 'fehlen'}`,
      s.difference && `${s.difference} ${s.difference === 1 ? 'Mengenabweichung' : 'Mengenabweichungen'}${opts.applyQuantities ? ' übernommen' : ''}`,
      s['wrong-location'] && `${s['wrong-location']} am falschen Lagerort${moved ? ` (${moved} umgebucht)` : ''}`,
      s.uncounted && `${s.uncounted} nicht gezählt`,
    ].filter(Boolean);
    const result = [
      quantities ? `${quantities} ${quantities === 1 ? 'Bestand' : 'Bestände'} übernommen` : '',
      moved ? `${moved} ${moved === 1 ? 'Material' : 'Materialien'} dem Lagerort „${st.location_name}“ zugeordnet` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const note = [st.note, opts.note].filter(Boolean).join('\n');
    ctx.db
      .prepare("UPDATE stocktakes SET status = 'closed', closed_at = ?, closed_by = ?, result = ?, note = ? WHERE id = ?")
      .run(at, ctx.userName, result, note.slice(0, 2000), id);
    audit(ctx, 'close', 'stocktake', id, `Inventur ${st.number} abgeschlossen: ${parts.join(', ')}`);
    return getStocktake(ctx.db, id);
  });
}

export function cancelStocktake(ctx: Ctx, id: number): StocktakeDetail {
  return transaction(ctx.db, () => {
    const st = openRow(ctx.db, id);
    ctx.db.prepare("UPDATE stocktakes SET status = 'cancelled', closed_at = ?, closed_by = ? WHERE id = ?").run(nowIso(), ctx.userName, id);
    audit(ctx, 'cancel', 'stocktake', id, `Inventur ${st.number} abgebrochen`);
    return getStocktake(ctx.db, id);
  });
}
