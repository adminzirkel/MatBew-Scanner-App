/**
 * CSV-Import von Material (Erstbefüllung aus vorhandenen Listen).
 *
 * Die Oberfläche liest die Datei und ordnet die Spalten zu; hier werden die Werte umgewandelt
 * (deutsche Datums- und Zahlenformate, „ja/nein“, Kategorien, Lagerorte und Fahrzeuge nach Namen), mit den
 * normalen Eingabeprüfungen geprüft und Dubletten erkannt. Importiert wird in einer Transaktion –
 * ganz oder gar nicht. Materialnummern und QR-Codes vergibt MatBew immer neu.
 */
import type { ImportCheckResult, ImportResult, ImportRow, ImportRowResult } from '../shared/importSpec';
import { MAX_IMPORT_ROWS } from '../shared/importSpec';
import type { MaterialInput } from '../shared/types';
import { audit, type Ctx } from './common';
import { transaction, type DB } from './db';
import { insertMaterial, parseMaterialInput } from './materials';
import { badRequest } from './validate';

const pad = (n: string | number) => String(n).padStart(2, '0');

/** „15.03.2024“, „1.3.24“ oder „2024-03-15“ → ISO-Datum. */
export function parseDateDe(value: string, label: string): string | null {
  const v = value.trim();
  if (!v) return null;
  let y: number;
  let m: number;
  let d: number;
  let match = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(v);
  if (match) {
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
    if (match[3]!.length === 2) y += y < 70 ? 2000 : 1900;
  } else if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v))) {
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else {
    throw badRequest(`${label}: „${v}“ ist kein Datum (TT.MM.JJJJ).`);
  }
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCMonth() + 1 !== m || date.getUTCDate() !== d) throw badRequest(`${label}: „${v}“ gibt es nicht.`);
  return iso;
}

/** „1.234,56 €“ → „1234.56“ (Text für die normale Zahlenprüfung). */
export function normalizeNumberDe(value: string): string {
  let v = value.trim().replace(/\s|€|eur/gi, '');
  if (!v) return '';
  if (v.includes(',') && v.includes('.')) v = v.replace(/\./g, '').replace(',', '.');
  else if (v.includes(',')) v = v.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, '');
  return v;
}

export function parseBoolDe(value: string): boolean {
  return /^(ja|j|x|1|true|wahr|yes|y)$/i.test(value.trim());
}

/** Art aus der Datei; „Satz“ bzw. „SE“ ist ein Einzelstück mit der Einheit SE. */
function parseKind(value: string, quantity: string): { kind: 'single' | 'bulk'; set?: boolean } {
  const v = value.trim().toLowerCase();
  if (!v) return { kind: quantity && Number(quantity) !== 1 ? 'bulk' : 'single' };
  if (/^(satz|sätze|saetze|se)\b/.test(v)) return { kind: 'single', set: true };
  if (/^(einzel|single|stück$|einzelstück|ea\b)/.test(v)) return { kind: 'single' };
  if (/^(menge|bulk|mengenartikel|verbrauch)/.test(v)) return { kind: 'bulk' };
  throw badRequest(`Art: „${value}“ unbekannt (Einzelstück, Satz oder Mengenartikel).`);
}

function parseStatus(value: string): string {
  const v = value.trim().toLowerCase();
  if (!v || /^(einsatzbereit|aktiv|ok|in ordnung|verfügbar|vorhanden)/.test(v)) return 'active';
  if (/^(defekt|instandsetzung|inst\b)|reparatur|wartung/.test(v)) return 'repair';
  if (/^(ausgemustert|ausgesondert|entsorgt)/.test(v)) return 'retired';
  throw badRequest(`Zustand: „${value}“ unbekannt (Verfügbar, Instandsetzung, Ausgemustert).`);
}

function cleanRows(raw: unknown): ImportRow[] {
  if (!Array.isArray(raw)) throw badRequest('Keine Zeilen zum Importieren.');
  if (raw.length > MAX_IMPORT_ROWS) throw badRequest(`Höchstens ${MAX_IMPORT_ROWS} Zeilen auf einmal.`);
  return raw.map((r) => {
    const row: ImportRow = {};
    if (r && typeof r === 'object') {
      for (const [k, v] of Object.entries(r as Record<string, unknown>)) {
        if (typeof k === 'string' && k.length <= 100 && v !== null && v !== undefined) row[k] = String(v).slice(0, 4000).trim();
      }
    }
    return row;
  });
}

function summarize(rows: ImportRowResult[]) {
  return {
    ok: rows.filter((r) => r.status === 'ok').length,
    duplicates: rows.filter((r) => r.status === 'duplicate').length,
    errors: rows.filter((r) => r.status === 'error').length,
  };
}

// ---------------------------------------------------------------------------
// Material
// ---------------------------------------------------------------------------

interface MaterialPlan {
  result: ImportRowResult;
  input: MaterialInput | null;
  category?: string;
  location?: string;
  vehicle?: string;
}

function planMaterials(
  db: DB,
  rawRows: unknown,
  createMissing: boolean,
): {
  plans: MaterialPlan[];
  missingCategories: string[];
  missingLocations: string[];
  missingVehicles: string[];
} {
  const rows = cleanRows(rawRows);
  const categories = new Map(
    (
      db.prepare('SELECT id, name FROM categories').all() as {
        id: number;
        name: string;
      }[]
    ).map((c) => [c.name.toLowerCase(), c.id]),
  );
  const locations = new Map(
    (
      db.prepare('SELECT id, name FROM locations').all() as {
        id: number;
        name: string;
      }[]
    ).map((l) => [l.name.toLowerCase(), l.id]),
  );
  const vehicles = new Map(
    (db.prepare('SELECT id, name FROM vehicles').all() as { id: number; name: string }[]).map((v) => [v.name.toLowerCase(), v.id]),
  );
  const fields = db.prepare('SELECT key, type FROM field_defs').all() as {
    key: string;
    type: string;
  }[];
  const missingCategories = new Map<string, string>();
  const missingLocations = new Map<string, string>();
  const missingVehicles = new Map<string, string>();
  const seenSerial = new Set<string>();
  const serialExists = db.prepare('SELECT number FROM materials WHERE serial_number = ? COLLATE NOCASE');

  const plans = rows.map((row, i): MaterialPlan => {
    const g = (k: string) => row[k] ?? '';
    const title = [
      g('name') || '(ohne Bezeichnung)',
      g('serialNumber') && `SN ${g('serialNumber')}`,
      g('supplyNumber') && `VersNr ${g('supplyNumber')}`,
    ]
      .filter(Boolean)
      .join(' · ');
    const result: ImportRowResult = {
      line: i + 2,
      status: 'ok',
      message: '',
      title,
    };
    try {
      const resolve = (value: string, map: Map<string, number>, missing: Map<string, string>, label: string) => {
        if (!value) return { id: null as number | null };
        const id = map.get(value.toLowerCase());
        if (id) return { id };
        if (!createMissing) throw badRequest(`${label} „${value}“ gibt es noch nicht.`);
        if (!missing.has(value.toLowerCase())) missing.set(value.toLowerCase(), value);
        return { id: null, pending: missing.get(value.toLowerCase())! };
      };
      const cat = resolve(g('category'), categories, missingCategories, 'Kategorie');
      const loc = resolve(g('location'), locations, missingLocations, 'Lagerort');
      const veh = resolve(g('vehicle'), vehicles, missingVehicles, 'Fahrzeug');
      const quantity = normalizeNumberDe(g('quantity'));
      const custom: Record<string, string> = {};
      for (const f of fields) {
        const v = g(`custom.${f.key}`);
        if (!v) continue;
        custom[f.key] =
          f.type === 'date'
            ? (parseDateDe(v, f.key) ?? '')
            : f.type === 'number'
              ? normalizeNumberDe(v)
              : f.type === 'checkbox'
                ? parseBoolDe(v)
                  ? '1'
                  : '0'
                : v;
      }
      const kind = parseKind(g('kind'), quantity);
      const input = parseMaterialInput(db, {
        name: g('name'),
        kind: kind.kind,
        quantity,
        unit: kind.set ? 'SE' : g('unit'),
        minQuantity: normalizeNumberDe(g('minQuantity')),
        consumable: parseBoolDe(g('consumable')),
        status: parseStatus(g('status')),
        categoryId: cat.id,
        locationId: loc.id,
        vehicleId: veh.id,
        manufacturer: g('manufacturer'),
        model: g('model'),
        serialNumber: g('serialNumber'),
        supplyNumber: g('supplyNumber'),
        description: g('description'),
        notes: g('notes'),
        custom,
      });
      // Dubletten: gleiche Seriennummer (in MatBew oder weiter oben in der Datei). Versorgungsnummern
      // gelten für viele gleiche Geräte und sind deshalb keine Dubletten.
      const sn = input.serialNumber.toLowerCase();
      const existingSn = sn ? (serialExists.get(input.serialNumber) as { number: string } | undefined) : undefined;
      if (existingSn)
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: `Seriennummer gibt es schon (${existingSn.number}).`,
          },
          input: null,
        };
      if (sn && seenSerial.has(sn))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Seriennummer kommt in der Datei doppelt vor.',
          },
          input: null,
        };
      if (sn) seenSerial.add(sn);
      return { result, input, category: cat.pending, location: loc.pending, vehicle: veh.pending };
    } catch (err) {
      return {
        result: { ...result, status: 'error', message: (err as Error).message },
        input: null,
      };
    }
  });
  return {
    plans,
    missingCategories: [...missingCategories.values()],
    missingLocations: [...missingLocations.values()],
    missingVehicles: [...missingVehicles.values()],
  };
}

export function checkMaterialImport(db: DB, rows: unknown, createMissing: boolean): ImportCheckResult {
  const { plans, missingCategories, missingLocations, missingVehicles } = planMaterials(db, rows, createMissing);
  const results = plans.map((p) => p.result);
  return {
    rows: results,
    ...summarize(results),
    missingCategories,
    missingLocations,
    missingVehicles,
  };
}

export function importMaterials(ctx: Ctx, rows: unknown, createMissing: boolean): ImportResult {
  return transaction(ctx.db, () => {
    const { plans, missingCategories, missingLocations, missingVehicles } = planMaterials(ctx.db, rows, createMissing);
    const results = plans.map((p) => p.result);
    const needed = plans.filter((p) => p.input);
    const usedCategories = missingCategories.filter((n) => needed.some((p) => p.category === n));
    const usedLocations = missingLocations.filter((n) => needed.some((p) => p.location === n));
    const usedVehicles = missingVehicles.filter((n) => needed.some((p) => p.vehicle === n));
    const catIds = new Map<string, number>();
    const locIds = new Map<string, number>();
    const vehIds = new Map<string, number>();
    for (const name of usedCategories)
      catIds.set(name, Number(ctx.db.prepare('INSERT INTO categories (name, color) VALUES (?, ?)').run(name, '#64748b').lastInsertRowid));
    for (const name of usedLocations)
      locIds.set(name, Number(ctx.db.prepare("INSERT INTO locations (name, note) VALUES (?, '')").run(name).lastInsertRowid));
    for (const name of usedVehicles)
      vehIds.set(name, Number(ctx.db.prepare("INSERT INTO vehicles (name, note) VALUES (?, '')").run(name).lastInsertRowid));
    const createdIds = needed.map((p) =>
      insertMaterial(ctx, {
        ...p.input!,
        categoryId: p.category ? catIds.get(p.category)! : p.input!.categoryId,
        locationId: p.location ? locIds.get(p.location)! : p.input!.locationId,
        vehicleId: p.vehicle ? vehIds.get(p.vehicle)! : p.input!.vehicleId,
        // Prüfungen der neuen Kategorie (falls neu angelegt) gibt es noch nicht
        inspections: p.category ? [] : p.input!.inspections,
      }),
    );
    const s = summarize(results);
    const parts = [`${createdIds.length} Materialien angelegt`];
    if (usedCategories.length) parts.push(`${usedCategories.length} Kategorien neu`);
    if (usedLocations.length) parts.push(`${usedLocations.length} Lagerorte neu`);
    if (usedVehicles.length) parts.push(`${usedVehicles.length} Fahrzeuge neu`);
    if (s.duplicates + s.errors) parts.push(`${s.duplicates + s.errors} Zeilen übersprungen`);
    audit(ctx, 'import', 'material', '', `CSV-Import: ${parts.join(', ')}`);
    return {
      rows: results,
      ...s,
      missingCategories,
      missingLocations,
      missingVehicles,
      createdIds,
      createdCategories: usedCategories,
      createdLocations: usedLocations,
      createdVehicles: usedVehicles,
    };
  });
}
