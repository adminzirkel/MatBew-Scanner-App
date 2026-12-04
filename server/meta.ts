/**
 * Stammdaten: Kategorien (mit Zubehör), Lagerorte, Fahrzeuge, Prüfarten, Zusatzfelder,
 * Etikettenlayouts, Einstellungen.
 */
import { LABEL_PRESETS, MAX_LABEL_MM, RESERVED_KEYS, sanitizeElements, slugKey } from '../shared/labelLayout';
import type { AccessoryType, AppSettings, Category, FieldDef, FieldType, InspectionType, IntervalUnit, LabelLayout, Location, Meta, Vehicle } from '../shared/types';
import { isHolidayRegion, type HolidayRegion } from '../shared/holidays';
import { audit, DEFAULT_SETTINGS, getSettings, saveSettings, type Ctx } from './common';
import { nowIso, transaction, type DB } from './db';
import { badRequest, bool, color, conflict, int, notFound, num, obj, oneOf, optImage, optNum, parseJson, str } from './validate';

// ---------------------------------------------------------------------------
// Kategorien und Lagerorte
// ---------------------------------------------------------------------------

export function listCategories(db: DB): Category[] {
  return db.prepare('SELECT id, name, color FROM categories ORDER BY name COLLATE NOCASE').all() as unknown as Category[];
}

export function listLocations(db: DB): Location[] {
  return db.prepare('SELECT id, name, note FROM locations ORDER BY name COLLATE NOCASE').all() as unknown as Location[];
}

export function listVehicles(db: DB): Vehicle[] {
  return db.prepare('SELECT id, name, note FROM vehicles ORDER BY name COLLATE NOCASE').all() as unknown as Vehicle[];
}

function uniqueName(db: DB, table: 'categories' | 'locations' | 'vehicles' | 'inspection_types', name: string, exceptId: number): void {
  if (db.prepare(`SELECT 1 FROM ${table} WHERE name = ? AND id != ?`).get(name, exceptId)) throw conflict(`„${name}“ gibt es bereits.`);
}

export function saveCategory(ctx: Ctx, id: number | null, body: unknown): Category {
  const b = obj(body);
  const name = str(b.name, { required: 'Name', max: 100 });
  const c = color(b.color);
  uniqueName(ctx.db, 'categories', name, id ?? 0);
  if (id) {
    if (!ctx.db.prepare('UPDATE categories SET name = ?, color = ? WHERE id = ?').run(name, c, id).changes) throw notFound();
  } else {
    id = Number(ctx.db.prepare('INSERT INTO categories (name, color) VALUES (?, ?)').run(name, c).lastInsertRowid);
  }
  audit(ctx, 'save', 'category', id, `Kategorie „${name}“ gespeichert`);
  return { id, name, color: c };
}

export function saveLocation(ctx: Ctx, id: number | null, body: unknown): Location {
  const b = obj(body);
  const name = str(b.name, { required: 'Name', max: 100 });
  const note = str(b.note, { max: 500 });
  uniqueName(ctx.db, 'locations', name, id ?? 0);
  if (id) {
    if (!ctx.db.prepare('UPDATE locations SET name = ?, note = ? WHERE id = ?').run(name, note, id).changes) throw notFound();
  } else {
    id = Number(ctx.db.prepare('INSERT INTO locations (name, note) VALUES (?, ?)').run(name, note).lastInsertRowid);
  }
  audit(ctx, 'save', 'location', id, `Lagerort „${name}“ gespeichert`);
  return { id, name, note };
}

export function saveVehicle(ctx: Ctx, id: number | null, body: unknown): Vehicle {
  const b = obj(body);
  const name = str(b.name, { required: 'Name', max: 100 });
  const note = str(b.note, { max: 500 });
  uniqueName(ctx.db, 'vehicles', name, id ?? 0);
  if (id) {
    if (!ctx.db.prepare('UPDATE vehicles SET name = ?, note = ? WHERE id = ?').run(name, note, id).changes) throw notFound();
  } else {
    id = Number(ctx.db.prepare('INSERT INTO vehicles (name, note) VALUES (?, ?)').run(name, note).lastInsertRowid);
  }
  audit(ctx, 'save', 'vehicle', id, `Fahrzeug „${name}“ gespeichert`);
  return { id, name, note };
}

export function deleteVehicle(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT name FROM vehicles WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound();
  ctx.db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
  audit(ctx, 'delete', 'vehicle', id, `Fahrzeug „${row.name}“ gelöscht`);
}

// ---------------------------------------------------------------------------
// Prüfarten (mit Frist) und Zubehör je Kategorie
// ---------------------------------------------------------------------------

export function listInspectionTypes(db: DB): InspectionType[] {
  return (
    db.prepare('SELECT * FROM inspection_types ORDER BY name COLLATE NOCASE').all() as {
      id: number;
      name: string;
      interval_value: number;
      interval_unit: IntervalUnit;
      category_ids: string;
    }[]
  ).map((r) => ({
    id: r.id,
    name: r.name,
    intervalValue: r.interval_value,
    intervalUnit: r.interval_unit,
    categoryIds: parseJson<number[]>(r.category_ids, []),
  }));
}

export function saveInspectionType(ctx: Ctx, id: number | null, body: unknown): InspectionType {
  const b = obj(body);
  const name = str(b.name, { required: 'Name', max: 100 });
  const intervalUnit = oneOf(b.intervalUnit, ['weeks', 'months'] as const, 'Einheit der Frist', 'months');
  const intervalValue = int(b.intervalValue, 'Frist', { min: 1, max: intervalUnit === 'weeks' ? 520 : 120 });
  const known = new Set((ctx.db.prepare('SELECT id FROM categories').all() as { id: number }[]).map((c) => c.id));
  const categoryIds = Array.isArray(b.categoryIds) ? [...new Set(b.categoryIds.map(Number))].filter((c) => known.has(c)) : [];
  uniqueName(ctx.db, 'inspection_types', name, id ?? 0);
  if (id) {
    const changed = ctx.db
      .prepare('UPDATE inspection_types SET name = ?, interval_value = ?, interval_unit = ?, category_ids = ? WHERE id = ?')
      .run(name, intervalValue, intervalUnit, JSON.stringify(categoryIds), id).changes;
    if (!changed) throw notFound();
  } else {
    id = Number(
      ctx.db
        .prepare('INSERT INTO inspection_types (name, interval_value, interval_unit, category_ids) VALUES (?, ?, ?, ?)')
        .run(name, intervalValue, intervalUnit, JSON.stringify(categoryIds)).lastInsertRowid,
    );
  }
  audit(ctx, 'save', 'inspection-type', id, `Prüfart „${name}“ gespeichert`);
  return listInspectionTypes(ctx.db).find((t) => t.id === id)!;
}

export function deleteInspectionType(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT name FROM inspection_types WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound();
  const used = (ctx.db.prepare('SELECT COUNT(*) AS n FROM material_inspections WHERE type_id = ?').get(id) as { n: number }).n;
  ctx.db.prepare('DELETE FROM inspection_types WHERE id = ?').run(id);
  audit(ctx, 'delete', 'inspection-type', id, `Prüfart „${row.name}“ gelöscht${used ? ` (bei ${used} Material entfernt)` : ''}`);
}

export function listAccessoryTypes(db: DB): AccessoryType[] {
  return (
    db.prepare('SELECT * FROM accessory_types ORDER BY category_id, name COLLATE NOCASE').all() as {
      id: number;
      category_id: number;
      name: string;
      short: string;
      default_qty: number;
    }[]
  ).map((r) => ({ id: r.id, categoryId: r.category_id, name: r.name, short: r.short, defaultQty: r.default_qty }));
}

export function saveAccessoryType(ctx: Ctx, id: number | null, body: unknown): AccessoryType {
  const b = obj(body);
  const categoryId = int(b.categoryId, 'Kategorie', { min: 1 });
  if (!ctx.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw badRequest('Kategorie unbekannt.');
  const name = str(b.name, { required: 'Bezeichnung', max: 100 });
  const short = str(b.short, { max: 12 }) || name.slice(0, 12);
  const defaultQty = int(b.defaultQty, 'Anzahl je Gerät', { min: 0, max: 99 });
  if (ctx.db.prepare('SELECT 1 FROM accessory_types WHERE category_id = ? AND short = ? AND id != ?').get(categoryId, short, id ?? 0)) {
    throw conflict(`Das Kürzel „${short}“ gibt es in dieser Kategorie bereits.`);
  }
  if (id) {
    const changed = ctx.db
      .prepare('UPDATE accessory_types SET category_id = ?, name = ?, short = ?, default_qty = ? WHERE id = ?')
      .run(categoryId, name, short, defaultQty, id).changes;
    if (!changed) throw notFound();
  } else {
    id = Number(
      ctx.db.prepare('INSERT INTO accessory_types (category_id, name, short, default_qty) VALUES (?, ?, ?, ?)').run(categoryId, name, short, defaultQty)
        .lastInsertRowid,
    );
  }
  audit(ctx, 'save', 'accessory-type', id, `Zubehör „${name}“ (${short}) gespeichert`);
  return listAccessoryTypes(ctx.db).find((t) => t.id === id)!;
}

export function deleteAccessoryType(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT name FROM accessory_types WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound();
  ctx.db.prepare('DELETE FROM accessory_types WHERE id = ?').run(id);
  audit(ctx, 'delete', 'accessory-type', id, `Zubehör „${row.name}“ gelöscht`);
}

export function deleteCategory(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT name FROM categories WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound();
  ctx.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  audit(ctx, 'delete', 'category', id, `Kategorie „${row.name}“ gelöscht`);
}

export function deleteLocation(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT name FROM locations WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound();
  ctx.db.prepare('DELETE FROM locations WHERE id = ?').run(id);
  audit(ctx, 'delete', 'location', id, `Lagerort „${row.name}“ gelöscht`);
}

// ---------------------------------------------------------------------------
// Zusatzfelder
// ---------------------------------------------------------------------------

export function listFields(db: DB): FieldDef[] {
  return (
    db.prepare('SELECT * FROM field_defs ORDER BY sort, id').all() as {
      id: number;
      key: string;
      label: string;
      type: FieldType;
      options: string;
      sort: number;
    }[]
  ).map((r) => ({ ...r, options: parseJson<string[]>(r.options, []) }));
}

export function saveField(ctx: Ctx, id: number | null, body: unknown): FieldDef {
  const b = obj(body);
  const label = str(b.label, { required: 'Bezeichnung', max: 60 });
  const type = oneOf(b.type, ['text', 'number', 'date', 'select', 'checkbox'] as const, 'Feldtyp', 'text');
  const options = Array.isArray(b.options)
    ? [...new Set(b.options.map((o) => str(o, { max: 100 })).filter(Boolean))].slice(0, 100)
    : [];
  if (type === 'select' && options.length === 0) throw badRequest('Bitte mindestens eine Auswahlmöglichkeit angeben.');
  const sort = int(b.sort, 'Reihenfolge', { fallback: 0, min: 0, max: 10000 });
  if (id) {
    const existing = ctx.db.prepare('SELECT key FROM field_defs WHERE id = ?').get(id) as { key: string } | undefined;
    if (!existing) throw notFound();
    ctx.db.prepare('UPDATE field_defs SET label = ?, type = ?, options = ?, sort = ? WHERE id = ?').run(label, type, JSON.stringify(options), sort, id);
  } else {
    // Platzhalter-Name einmalig festlegen (bleibt beim Umbenennen gleich, damit Etiketten stimmen)
    let key = slugKey(label);
    const taken = (k: string) => RESERVED_KEYS.has(k) || Boolean(ctx.db.prepare('SELECT 1 FROM field_defs WHERE key = ?').get(k));
    for (let i = 2; taken(key); i++) key = `${slugKey(label).slice(0, 26)}_${i}`;
    id = Number(
      ctx.db.prepare('INSERT INTO field_defs (key, label, type, options, sort) VALUES (?, ?, ?, ?, ?)').run(key, label, type, JSON.stringify(options), sort)
        .lastInsertRowid,
    );
  }
  audit(ctx, 'save', 'field', id, `Zusatzfeld „${label}“ gespeichert`);
  return listFields(ctx.db).find((f) => f.id === id)!;
}

export function deleteField(ctx: Ctx, id: number): void {
  const row = ctx.db.prepare('SELECT label FROM field_defs WHERE id = ?').get(id) as { label: string } | undefined;
  if (!row) throw notFound();
  ctx.db.prepare('DELETE FROM field_defs WHERE id = ?').run(id);
  audit(ctx, 'delete', 'field', id, `Zusatzfeld „${row.label}“ gelöscht (Werte bleiben im Material gespeichert)`);
}

// ---------------------------------------------------------------------------
// Etikettenlayouts
// ---------------------------------------------------------------------------

interface LayoutRow {
  id: number;
  name: string;
  width_mm: number;
  height_mm: number;
  elements: string;
  is_default: number;
  updated_at: string;
}

function toLayout(r: LayoutRow): LabelLayout {
  return {
    id: r.id,
    name: r.name,
    widthMm: r.width_mm,
    heightMm: r.height_mm,
    elements: sanitizeElements(parseJson(r.elements, []), r.width_mm, r.height_mm),
    isDefault: r.is_default === 1,
    updatedAt: r.updated_at,
  };
}

export function listLayouts(db: DB): LabelLayout[] {
  return (db.prepare('SELECT * FROM label_layouts ORDER BY is_default DESC, name COLLATE NOCASE').all() as unknown as LayoutRow[]).map(toLayout);
}

export function saveLayout(ctx: Ctx, id: number | null, body: unknown): LabelLayout {
  const b = obj(body);
  const name = str(b.name, { required: 'Name', max: 100 });
  const widthMm = num(b.widthMm, 'Breite', { min: 10, max: MAX_LABEL_MM });
  const heightMm = num(b.heightMm, 'Höhe', { min: 10, max: MAX_LABEL_MM });
  const elements = sanitizeElements(b.elements, widthMm, heightMm);
  const json = JSON.stringify(elements);
  if (json.length > 3_000_000) throw badRequest('Layout zu groß (Bilder verkleinern).');
  const isDefault = bool(b.isDefault);
  return transaction(ctx.db, () => {
    const at = nowIso();
    if (id) {
      const changed = ctx.db
        .prepare('UPDATE label_layouts SET name = ?, width_mm = ?, height_mm = ?, elements = ?, updated_at = ? WHERE id = ?')
        .run(name, widthMm, heightMm, json, at, id).changes;
      if (!changed) throw notFound('Layout nicht gefunden.');
    } else {
      id = Number(
        ctx.db
          .prepare('INSERT INTO label_layouts (name, width_mm, height_mm, elements, is_default, updated_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run(name, widthMm, heightMm, json, at).lastInsertRowid,
      );
    }
    const noDefault = !ctx.db.prepare('SELECT 1 FROM label_layouts WHERE is_default = 1').get();
    if (isDefault || noDefault) {
      ctx.db.prepare('UPDATE label_layouts SET is_default = (id = ?)').run(id);
    }
    audit(ctx, 'save', 'label-layout', id, `Etikettenlayout „${name}“ gespeichert`);
    return toLayout(ctx.db.prepare('SELECT * FROM label_layouts WHERE id = ?').get(id) as unknown as LayoutRow);
  });
}

export function deleteLayout(ctx: Ctx, id: number): void {
  transaction(ctx.db, () => {
    const row = ctx.db.prepare('SELECT name, is_default FROM label_layouts WHERE id = ?').get(id) as { name: string; is_default: number } | undefined;
    if (!row) throw notFound();
    if ((ctx.db.prepare('SELECT COUNT(*) AS n FROM label_layouts').get() as { n: number }).n <= 1) {
      throw conflict('Das letzte Layout kann nicht gelöscht werden.');
    }
    ctx.db.prepare('DELETE FROM label_layouts WHERE id = ?').run(id);
    if (row.is_default) ctx.db.prepare('UPDATE label_layouts SET is_default = 1 WHERE id = (SELECT MIN(id) FROM label_layouts)').run();
    audit(ctx, 'delete', 'label-layout', id, `Etikettenlayout „${row.name}“ gelöscht`);
  });
}

/** Erste Einrichtung: Standard-Etikett und Beispiel-Stammdaten. */
export function seedDefaults(db: DB): void {
  if (!db.prepare('SELECT 1 FROM label_layouts LIMIT 1').get()) {
    const at = nowIso();
    LABEL_PRESETS.slice(0, 2).forEach((preset, i) => {
      const l = preset.create();
      db.prepare('INSERT INTO label_layouts (name, width_mm, height_mm, elements, is_default, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        l.name,
        l.widthMm,
        l.heightMm,
        JSON.stringify(l.elements),
        i === 0 ? 1 : 0,
        at,
      );
    });
  }
  // Kategorie „Funkgerät“ mit drei Frequenzspeichern legt Migration 6 an; weitere Kategorien legt der Nutzer selbst an.
  if (!db.prepare('SELECT 1 FROM locations LIMIT 1').get()) {
    for (const name of ['Hauptlager', 'Werkstatt']) db.prepare('INSERT INTO locations (name) VALUES (?)').run(name);
  }
}

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

export function parseSettings(body: unknown, current: AppSettings): AppSettings {
  const b = obj(body);
  const sheet = obj(b.issueSheet);
  const cs = current.issueSheet;
  const text = (v: unknown, fallback: string, max: number) => (v === undefined ? fallback : str(v, { max, trim: false }).trim());
  const prefix = b.numberPrefix === undefined ? current.numberPrefix : str(b.numberPrefix, { max: 10, trim: false });
  if (!/^[A-Za-z0-9\-_/.]*$/.test(prefix)) throw badRequest('Präfix: nur Buchstaben, Ziffern und - _ / .');
  const issuePrefix = b.issuePrefix === undefined ? current.issuePrefix : str(b.issuePrefix, { max: 10, trim: false });
  if (!/^[A-Za-z0-9\-_/.]*$/.test(issuePrefix)) throw badRequest('Präfix der Ausgaben: nur Buchstaben, Ziffern und - _ / .');
  const loanPrefix = b.loanPrefix === undefined ? current.loanPrefix : str(b.loanPrefix, { max: 10, trim: false });
  if (!/^[A-Za-z0-9\-_/.]*$/.test(loanPrefix)) throw badRequest('Präfix der Leihen: nur Buchstaben, Ziffern und - _ / .');
  if (loanPrefix === issuePrefix) throw badRequest('Ausgaben und Leihen brauchen verschiedene Präfixe.');
  return {
    orgName: text(b.orgName, current.orgName, 120),
    orgLogo: b.orgLogo === undefined ? current.orgLogo : optImage(b.orgLogo, 1_000_000),
    numberPrefix: prefix,
    numberDigits: b.numberDigits === undefined ? current.numberDigits : int(b.numberDigits, 'Stellen', { min: 1, max: 10 }),
    issuePrefix,
    loanPrefix,
    defaultLoanDays: b.defaultLoanDays === undefined ? current.defaultLoanDays : optNum(b.defaultLoanDays, 'Leihdauer', { min: 1, max: 3650 }),
    issueDueWeeks: b.issueDueWeeks === undefined ? current.issueDueWeeks : int(b.issueDueWeeks, 'Frist der Ausgabeliste', { min: 1, max: 104 }),
    dueReminderDays: b.dueReminderDays === undefined ? current.dueReminderDays : int(b.dueReminderDays, 'Erinnerung', { min: 0, max: 90 }),
    autoLogoutMinutes:
      b.autoLogoutMinutes === undefined ? current.autoLogoutMinutes : int(b.autoLogoutMinutes, 'Automatisch abmelden', { min: 0, max: 1440 }),
    issueSheet: {
      title: text(sheet.title, cs.title, 120) || DEFAULT_SETTINGS.issueSheet.title,
      unitName: text(sheet.unitName, cs.unitName, 200),
      formCode: text(sheet.formCode, cs.formCode, 60),
    },
    holidayRegion: holidayRegion(b.holidayRegion, current.holidayRegion),
  };
}

function holidayRegion(value: unknown, current: HolidayRegion): HolidayRegion {
  if (value === undefined) return current;
  if (!isHolidayRegion(value)) throw badRequest('Bundesland für Feiertage ungültig.');
  return value;
}

export function updateSettings(ctx: Ctx, body: unknown): AppSettings {
  const next = parseSettings(body, getSettings(ctx.db));
  saveSettings(ctx.db, next);
  audit(ctx, 'update', 'settings', '', 'Einstellungen geändert');
  return next;
}

export function getMeta(db: DB): Meta {
  return {
    categories: listCategories(db),
    locations: listLocations(db),
    vehicles: listVehicles(db),
    inspectionTypes: listInspectionTypes(db),
    accessoryTypes: listAccessoryTypes(db),
    fields: listFields(db),
    settings: getSettings(db),
    labelLayouts: listLayouts(db),
  };
}
