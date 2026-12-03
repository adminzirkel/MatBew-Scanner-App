/**
 * CSV-Import von Material und Personen (Erstbefüllung aus vorhandenen Listen).
 *
 * Die Oberfläche liest die Datei und ordnet die Spalten zu; hier werden die Werte umgewandelt
 * (deutsche Datums- und Zahlenformate, „ja/nein“, Kategorien und Lagerorte nach Namen), mit den
 * normalen Eingabeprüfungen geprüft und Dubletten erkannt. Importiert wird in einer Transaktion –
 * ganz oder gar nicht. Materialnummern und QR-Codes vergibt MatBew immer neu.
 */
import type { ImportCheckResult, ImportResult, ImportRow, ImportRowResult } from '../shared/importSpec';
import { MAX_IMPORT_ROWS } from '../shared/importSpec';
import type { MaterialInput, PersonInput } from '../shared/types';
import { audit, type Ctx } from './common';
import { transaction, type DB } from './db';
import { insertMaterial, parseMaterialInput } from './materials';
import { insertPerson, parsePersonInput } from './persons';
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

function parseKind(value: string, quantity: string): 'single' | 'bulk' {
  const v = value.trim().toLowerCase();
  if (!v) return quantity && Number(quantity) !== 1 ? 'bulk' : 'single';
  if (/^(einzel|single|stück$|einzelstück)/.test(v)) return 'single';
  if (/^(menge|bulk|mengenartikel|verbrauch)/.test(v)) return 'bulk';
  throw badRequest(`Art: „${value}“ unbekannt (Einzelstück oder Mengenartikel).`);
}

function parseStatus(value: string): string {
  const v = value.trim().toLowerCase();
  if (!v || /^(einsatzbereit|aktiv|ok|in ordnung|verfügbar|vorhanden)/.test(v)) return 'active';
  if (/^defekt/.test(v)) return 'defect';
  if (/reparatur|wartung/.test(v)) return 'repair';
  if (/^(ausgemustert|ausgesondert|entsorgt)/.test(v)) return 'retired';
  throw badRequest(`Zustand: „${value}“ unbekannt (Einsatzbereit, Defekt, In Reparatur, Ausgemustert).`);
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
}

function planMaterials(
  db: DB,
  rawRows: unknown,
  createMissing: boolean,
): {
  plans: MaterialPlan[];
  missingCategories: string[];
  missingLocations: string[];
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
  const fields = db.prepare('SELECT key, type FROM field_defs').all() as {
    key: string;
    type: string;
  }[];
  const missingCategories = new Map<string, string>();
  const missingLocations = new Map<string, string>();
  const seenSerial = new Set<string>();
  const seenInventory = new Set<string>();
  const serialExists = db.prepare('SELECT number FROM materials WHERE serial_number = ? COLLATE NOCASE');
  const inventoryExists = db.prepare('SELECT number FROM materials WHERE inventory_number = ? COLLATE NOCASE');

  const plans = rows.map((row, i): MaterialPlan => {
    const g = (k: string) => row[k] ?? '';
    const title = [
      g('name') || '(ohne Bezeichnung)',
      g('serialNumber') && `SN ${g('serialNumber')}`,
      g('inventoryNumber') && `Inv. ${g('inventoryNumber')}`,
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
      const input = parseMaterialInput(db, {
        name: g('name'),
        kind: parseKind(g('kind'), quantity),
        quantity,
        unit: g('unit'),
        minQuantity: normalizeNumberDe(g('minQuantity')),
        consumable: parseBoolDe(g('consumable')),
        status: parseStatus(g('status')),
        categoryId: cat.id,
        locationId: loc.id,
        manufacturer: g('manufacturer'),
        model: g('model'),
        serialNumber: g('serialNumber'),
        inventoryNumber: g('inventoryNumber'),
        purchaseDate: parseDateDe(g('purchaseDate'), 'Kaufdatum'),
        price: normalizeNumberDe(g('price')),
        inspectionDue: parseDateDe(g('inspectionDue'), 'Nächste Prüfung'),
        description: g('description'),
        notes: g('notes'),
        custom,
      });
      // Dubletten: gleiche Seriennummer oder Inventarnummer (in MatBew oder weiter oben in der Datei)
      const sn = input.serialNumber.toLowerCase();
      const inv = input.inventoryNumber.toLowerCase();
      const existingSn = sn ? (serialExists.get(input.serialNumber) as { number: string } | undefined) : undefined;
      const existingInv = inv ? (inventoryExists.get(input.inventoryNumber) as { number: string } | undefined) : undefined;
      if (existingSn)
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: `Seriennummer gibt es schon (${existingSn.number}).`,
          },
          input: null,
        };
      if (existingInv)
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: `Inventarnummer gibt es schon (${existingInv.number}).`,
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
      if (inv && seenInventory.has(inv))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Inventarnummer kommt in der Datei doppelt vor.',
          },
          input: null,
        };
      if (sn) seenSerial.add(sn);
      if (inv) seenInventory.add(inv);
      return { result, input, category: cat.pending, location: loc.pending };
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
  };
}

export function checkMaterialImport(db: DB, rows: unknown, createMissing: boolean): ImportCheckResult {
  const { plans, missingCategories, missingLocations } = planMaterials(db, rows, createMissing);
  const results = plans.map((p) => p.result);
  return {
    rows: results,
    ...summarize(results),
    missingCategories,
    missingLocations,
  };
}

export function importMaterials(ctx: Ctx, rows: unknown, createMissing: boolean): ImportResult {
  return transaction(ctx.db, () => {
    const { plans, missingCategories, missingLocations } = planMaterials(ctx.db, rows, createMissing);
    const results = plans.map((p) => p.result);
    const needed = plans.filter((p) => p.input);
    const usedCategories = missingCategories.filter((n) => needed.some((p) => p.category === n));
    const usedLocations = missingLocations.filter((n) => needed.some((p) => p.location === n));
    const catIds = new Map<string, number>();
    const locIds = new Map<string, number>();
    for (const name of usedCategories)
      catIds.set(name, Number(ctx.db.prepare('INSERT INTO categories (name, color) VALUES (?, ?)').run(name, '#64748b').lastInsertRowid));
    for (const name of usedLocations)
      locIds.set(name, Number(ctx.db.prepare("INSERT INTO locations (name, note) VALUES (?, '')").run(name).lastInsertRowid));
    const createdIds = needed.map((p) =>
      insertMaterial(ctx, {
        ...p.input!,
        categoryId: p.category ? catIds.get(p.category)! : p.input!.categoryId,
        locationId: p.location ? locIds.get(p.location)! : p.input!.locationId,
      }),
    );
    const s = summarize(results);
    const parts = [`${createdIds.length} Materialien angelegt`];
    if (usedCategories.length) parts.push(`${usedCategories.length} Kategorien neu`);
    if (usedLocations.length) parts.push(`${usedLocations.length} Lagerorte neu`);
    if (s.duplicates + s.errors) parts.push(`${s.duplicates + s.errors} Zeilen übersprungen`);
    audit(ctx, 'import', 'material', '', `CSV-Import: ${parts.join(', ')}`);
    return {
      rows: results,
      ...s,
      missingCategories,
      missingLocations,
      createdIds,
      createdCategories: usedCategories,
      createdLocations: usedLocations,
    };
  });
}

// ---------------------------------------------------------------------------
// Personen
// ---------------------------------------------------------------------------

function planPersons(db: DB, rawRows: unknown): { result: ImportRowResult; input: PersonInput | null }[] {
  const rows = cleanRows(rawRows);
  const byPersonnelNo = db.prepare("SELECT last_name FROM persons WHERE personnel_no != '' AND personnel_no = ? COLLATE NOCASE");
  const byBadge = db.prepare("SELECT last_name FROM persons WHERE badge != '' AND badge = ? COLLATE NOCASE AND active = 1");
  const byName = db.prepare('SELECT 1 FROM persons WHERE first_name = ? COLLATE NOCASE AND last_name = ? COLLATE NOCASE AND unit = ? COLLATE NOCASE');
  const seen = new Set<string>();
  return rows.map((row, i) => {
    const g = (k: string) => row[k] ?? '';
    let firstName = g('firstName');
    let lastName = g('lastName');
    // „Mustermann, Max“ in einer Spalte
    if (!firstName && lastName.includes(',')) {
      const [last, ...rest] = lastName.split(',');
      lastName = last!.trim();
      firstName = rest.join(',').trim();
    }
    const title = [g('rank'), firstName, lastName].filter(Boolean).join(' ') || '(ohne Namen)';
    const result: ImportRowResult = {
      line: i + 2,
      status: 'ok',
      message: '',
      title: g('unit') ? `${title} · ${g('unit')}` : title,
    };
    try {
      const input = parsePersonInput({ ...row, firstName, lastName });
      const keys = [
        input.personnelNo && `p:${input.personnelNo.toLowerCase()}`,
        input.badge && `b:${input.badge.toLowerCase()}`,
        !input.personnelNo && `n:${input.firstName.toLowerCase()}|${input.lastName.toLowerCase()}|${input.unit.toLowerCase()}`,
      ].filter(Boolean) as string[];
      if (input.personnelNo && byPersonnelNo.get(input.personnelNo))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Personalnummer gibt es schon.',
          },
          input: null,
        };
      if (input.badge && byBadge.get(input.badge))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Ausweisnummer gibt es schon.',
          },
          input: null,
        };
      if (!input.personnelNo && byName.get(input.firstName, input.lastName, input.unit))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Person gibt es schon.',
          },
          input: null,
        };
      if (keys.some((k) => seen.has(k)))
        return {
          result: {
            ...result,
            status: 'duplicate',
            message: 'Kommt in der Datei doppelt vor.',
          },
          input: null,
        };
      keys.forEach((k) => seen.add(k));
      return { result, input };
    } catch (err) {
      return {
        result: { ...result, status: 'error', message: (err as Error).message },
        input: null,
      };
    }
  });
}

export function checkPersonImport(db: DB, rows: unknown): ImportCheckResult {
  const results = planPersons(db, rows).map((p) => p.result);
  return {
    rows: results,
    ...summarize(results),
    missingCategories: [],
    missingLocations: [],
  };
}

export function importPersons(ctx: Ctx, rows: unknown): ImportResult {
  return transaction(ctx.db, () => {
    const plans = planPersons(ctx.db, rows);
    const results = plans.map((p) => p.result);
    const createdIds = plans.filter((p) => p.input).map((p) => insertPerson(ctx, p.input!));
    const s = summarize(results);
    const skipped = s.duplicates + s.errors;
    audit(ctx, 'import', 'person', '', `CSV-Import: ${createdIds.length} Personen angelegt${skipped ? `, ${skipped} Zeilen übersprungen` : ''}`);
    return {
      rows: results,
      ...s,
      missingCategories: [],
      missingLocations: [],
      createdIds,
      createdCategories: [],
      createdLocations: [],
    };
  });
}
