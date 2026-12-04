/**
 * Gemeinsame Bausteine der Dienste: Kontext (wer ändert was), Zähler, Protokolle, Einstellungen.
 */
import { isHolidayRegion } from '../shared/holidays';
import type { AppSettings, MovementType } from '../shared/types';
import { nowIso, type DB } from './db';
import { parseJson } from './validate';

/**
 * Höchststände der Zähler außerhalb der Datenbank (Datei im Datenordner). Wird eine ältere
 * Sicherung eingespielt, laufen Materialnummern trotzdem weiter – gedruckte Etiketten
 * bekommen so nie eine doppelte Nummer.
 */
export interface HighWaterStore {
  get(name: string): number;
  set(name: string, value: number): void;
}

export function memoryHighWater(): HighWaterStore {
  const values = new Map<string, number>();
  return { get: (n) => values.get(n) ?? 0, set: (n, v) => void values.set(n, v) };
}

export interface Ctx {
  db: DB;
  highWater: HighWaterStore;
  userName: string;
  client: string;
}

export function nextCounter(ctx: Ctx, name: string): number {
  const row = ctx.db.prepare('SELECT value FROM counters WHERE name = ?').get(name) as { value: number } | undefined;
  const next = Math.max(row?.value ?? 0, ctx.highWater.get(name)) + 1;
  ctx.db.prepare('INSERT INTO counters (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, next);
  ctx.highWater.set(name, next);
  return next;
}

export function audit(ctx: Ctx, action: string, entity: string, entityId: string | number, summary: string): void {
  ctx.db
    .prepare('INSERT INTO audit_log (at, user_name, action, entity, entity_id, summary, client) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(nowIso(), ctx.userName, action, entity, String(entityId), summary.slice(0, 1000), ctx.client.slice(0, 100));
}

export interface MovementInput {
  type: MovementType;
  materialId: number | null;
  materialNumber: string;
  materialName: string;
  quantity: number;
  /** Empfänger (bei Ausgabe und Rücknahme). */
  recipient?: string;
  issueId?: number | null;
  issueNumber?: string;
  note?: string;
  at?: string;
}

export function addMovement(ctx: Ctx, m: MovementInput): void {
  ctx.db
    .prepare(
      `INSERT INTO movements (at, type, material_id, material_number, material_name, quantity, person_id, person_name,
         issue_id, issue_number, user_name, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      m.at ?? nowIso(),
      m.type,
      m.materialId,
      m.materialNumber,
      m.materialName,
      m.quantity,
      null,
      (m.recipient ?? '').slice(0, 300),
      m.issueId ?? null,
      m.issueNumber ?? '',
      ctx.userName,
      (m.note ?? '').slice(0, 1000),
    );
}

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

export const DEFAULT_SETTINGS: AppSettings = {
  orgName: '',
  orgLogo: null,
  numberPrefix: 'M-',
  numberDigits: 5,
  issuePrefix: 'A-',
  loanPrefix: 'L-',
  defaultLoanDays: null,
  issueDueWeeks: 6,
  dueReminderDays: 7,
  autoLogoutMinutes: 30,
  issueSheet: {
    title: 'Materialausgabeliste',
    unitName: '',
    formCode: 'Bw-2522/V-02.04',
  },
  holidayRegion: 'DE',
};

export function getSettings(db: DB): AppSettings {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'app'`).get() as { value: string } | undefined;
  const stored = parseJson<Partial<AppSettings>>(row?.value, {});
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    holidayRegion: isHolidayRegion(stored.holidayRegion) ? stored.holidayRegion : DEFAULT_SETTINGS.holidayRegion,
    issueSheet: {
      title: stored.issueSheet?.title && stored.issueSheet.title !== 'Materialausgabe' ? stored.issueSheet.title : DEFAULT_SETTINGS.issueSheet.title,
      unitName: stored.issueSheet?.unitName ?? DEFAULT_SETTINGS.issueSheet.unitName,
      formCode: stored.issueSheet?.formCode ?? DEFAULT_SETTINGS.issueSheet.formCode,
    },
  };
}

export function saveSettings(db: DB, settings: AppSettings): void {
  db.prepare(`INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
    JSON.stringify(settings),
  );
}

export function formatNumber(prefix: string, digits: number, seq: number): string {
  return `${prefix}${String(seq).padStart(digits, '0')}`;
}
