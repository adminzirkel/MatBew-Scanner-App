/**
 * Hilfen rund um Material, die Datenserver und Oberfläche gemeinsam nutzen:
 * Kennung (statt Materialnummer), Prüffristen und Zubehör.
 */
import type { AccessoryType, IntervalUnit, Material } from './types';

/**
 * Kennung eines Materials für Etikett und Anzeige: Seriennummer, sonst Versorgungsnummer.
 * Fehlen beide, bleibt die interne Materialnummer, damit nie eine leere Kennung entsteht.
 */
export function materialIdent(m: Pick<Material, 'serialNumber' | 'supplyNumber' | 'number'>): string {
  return m.serialNumber || m.supplyNumber || m.number;
}

/**
 * Kennung mit Materialnummer, wenn die Kennung nicht eindeutig ist (`identShared`),
 * z. B. „5820-12-345-6789 · M-00042“ für Etiketten.
 */
export function materialIdentFull(m: Pick<Material, 'serialNumber' | 'supplyNumber' | 'number'> & { identShared?: boolean }): string {
  return m.identShared ? `${materialIdent(m)} · ${m.number}` : materialIdent(m);
}

/** Einheit eines Einzelstücks: Einzelstück (EA) oder Satz (SE). */
export function singleUnit(unit: string): 'EA' | 'SE' {
  return /^(se|satz|sätze|saetze)$/i.test(unit.trim()) ? 'SE' : 'EA';
}

/** Art für die Anzeige: „Einzelstück (EA)“, „Satz (SE)“ oder „Mengenartikel“. */
export function kindLabel(m: Pick<Material, 'kind' | 'unit'>): string {
  if (m.kind === 'bulk') return 'Mengenartikel';
  return m.unit === 'SE' ? 'Satz (SE)' : 'Einzelstück (EA)';
}

/** Art der Kennung für Beschriftungen, z. B. „SN“ oder „VersNr“. */
export function identLabel(m: Pick<Material, 'serialNumber' | 'supplyNumber'>): string {
  return m.serialNumber ? 'SN' : m.supplyNumber ? 'VersNr' : 'Nr.';
}

export const INTERVAL_UNIT_LABELS: Record<IntervalUnit, [string, string]> = {
  weeks: ['Woche', 'Wochen'],
  months: ['Monat', 'Monate'],
};

/** „alle 6 Monate“ → „6 Monate“, „1 Woche“. */
export function intervalLabel(value: number, unit: IntervalUnit): string {
  const [one, many] = INTERVAL_UNIT_LABELS[unit];
  return `${value} ${value === 1 ? one : many}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Frist auf ein Datum (JJJJ-MM-TT) aufschlagen. Monate enden höchstens am Monatsletzten
 * (31.01. + 1 Monat = 28./29.02.).
 */
export function addInterval(date: string, value: number, unit: IntervalUnit): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Ungültiges Datum: ${date}`);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  if (unit === 'weeks') return new Date(Date.UTC(y, mo, d + value * 7)).toISOString().slice(0, 10);
  const total = mo + value;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

/** Zubehörarten, die zur Kategorie eines Materials gehören. */
export function accessoryTypesFor(types: AccessoryType[], categoryId: number | null): AccessoryType[] {
  return categoryId ? types.filter((t) => t.categoryId === categoryId) : [];
}

/** Anzahl eines Zubehörs am Gerät (ohne Eintrag: Standardanzahl der Zubehörart). */
export function accessoryCount(m: Pick<Material, 'accessories'>, type: AccessoryType): number {
  const v = m.accessories[String(type.id)];
  return typeof v === 'number' ? v : type.defaultQty;
}
