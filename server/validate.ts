/**
 * Fehler und Eingabeprüfung der Schnittstelle. Alles, was von außen kommt, wird hier
 * auf Typ und Länge geprüft, bevor es in die Datenbank gelangt.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string) => new ApiError(400, msg);
export const notFound = (msg = 'Nicht gefunden.') => new ApiError(404, msg);
export const conflict = (msg: string) => new ApiError(409, msg);

type Obj = Record<string, unknown>;

export function obj(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Obj;
}

export function str(value: unknown, opts: { max?: number; required?: string; trim?: boolean } = {}): string {
  const max = opts.max ?? 500;
  let s = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  if (opts.trim !== false) s = s.trim();
  s = s.replace(/\u0000/g, '');
  if (opts.required && !s) throw badRequest(`${opts.required} fehlt.`);
  if (s.length > max) throw badRequest(`Eingabe zu lang (höchstens ${max} Zeichen).`);
  return s;
}

export function optNum(value: unknown, label: string, opts: { min?: number; max?: number } = {}): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) throw badRequest(`${label}: keine gültige Zahl.`);
  if (opts.min !== undefined && n < opts.min) throw badRequest(`${label}: mindestens ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw badRequest(`${label}: höchstens ${opts.max}.`);
  return n;
}

export function num(value: unknown, label: string, opts: { min?: number; max?: number; fallback?: number } = {}): number {
  const n = optNum(value, label, opts);
  if (n === null) {
    if (opts.fallback !== undefined) return opts.fallback;
    throw badRequest(`${label} fehlt.`);
  }
  return n;
}

export function int(value: unknown, label: string, opts: { min?: number; max?: number; fallback?: number } = {}): number {
  const n = num(value, label, opts);
  if (!Number.isInteger(n)) throw badRequest(`${label}: ganze Zahl erwartet.`);
  return n;
}

export function optId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function id(value: unknown, label = 'ID'): number {
  const n = optId(value);
  if (n === null) throw badRequest(`${label} ungültig.`);
  return n;
}

/** Kalenderdatum „JJJJ-MM-TT“ oder null. */
export function optDate(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw badRequest(`${label}: ungültiges Datum.`);
  return s;
}

export function bool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string, fallback?: T): T {
  if ((value === undefined || value === null || value === '') && fallback !== undefined) return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  throw badRequest(`${label} ungültig.`);
}

export function color(value: unknown, fallback = '#2563eb'): string {
  const s = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

/** Bild als data:-URL (PNG, JPEG, WebP, SVG) bis zur angegebenen Größe. */
export function optImage(value: unknown, maxBytes = 1_500_000): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value)) {
    throw badRequest('Ungültiges Bild (erlaubt: PNG, JPEG, WebP, SVG).');
  }
  if (value.length > maxBytes * 1.37) throw badRequest('Bild zu groß.');
  return value;
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
