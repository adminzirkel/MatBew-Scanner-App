/**
 * Wiederkehrende Termine: Gespeichert wird nur die Regel, die einzelnen Termine werden beim
 * Anzeigen berechnet. Alle Daten sind Kalendertage „JJJJ-MM-TT“ (Ortszeit). Gerechnet wird in
 * UTC, damit die Umstellung auf Sommerzeit keine Tage verschiebt.
 */

export type RepeatFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface RepeatRule {
  freq: RepeatFreq;
  /** Alle N Tage, Wochen, Monate oder Jahre. */
  interval: number;
  /** Wöchentlich: Wochentage, 1 = Montag … 7 = Sonntag. */
  weekdays?: number[];
  /** Monatlich: am selben Tag („am 15.“) oder am selben Wochentag („am 2. Dienstag“). */
  monthly?: 'day' | 'weekday';
  /** Ende: bis einschließlich diesem Tag. */
  until?: string | null;
  /** Ende: nach so vielen Terminen. */
  count?: number | null;
}

export const REPEAT_FREQ_LABELS: Record<RepeatFreq, string> = { daily: 'Täglich', weekly: 'Wöchentlich', monthly: 'Monatlich', yearly: 'Jährlich' };

export const WEEKDAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const WEEKDAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const DAY_MS = 86_400_000;

const toMs = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromMs(toMs(value)) === value;
}

export function addDays(date: string, days: number): string {
  return fromMs(toMs(date) + days * DAY_MS);
}

/** Tage von a bis b (positiv, wenn b später ist). */
export function diffDays(a: string, b: string): number {
  return Math.round((toMs(b) - toMs(a)) / DAY_MS);
}

/** Wochentag nach ISO: 1 = Montag … 7 = Sonntag. */
export function isoWeekday(date: string): number {
  return ((new Date(toMs(date)).getUTCDay() + 6) % 7) + 1;
}

/** Montag der Woche. */
export function weekStart(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}

/** Kalenderwoche nach ISO 8601. */
export function isoWeek(date: string): number {
  const thursday = addDays(date, 4 - isoWeekday(date));
  const jan1 = `${thursday.slice(0, 4)}-01-01`;
  return Math.floor(diffDays(jan1, thursday) / 7) + 1;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const ymd = (year: number, month: number, day: number) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Erster Tag des Monats, um n Monate verschoben. */
export function addMonths(date: string, months: number): string {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  return ymd(Math.floor(total / 12), (total % 12) + 1, 1);
}

/** Der n-te Wochentag im Monat (n = 5: der letzte). */
function nthWeekday(year: number, month: number, weekday: number, nth: number): string {
  if (nth >= 5) {
    const last = ymd(year, month, daysInMonth(year, month));
    return addDays(last, -((isoWeekday(last) - weekday + 7) % 7));
  }
  const first = ymd(year, month, 1);
  return addDays(first, ((weekday - isoWeekday(first) + 7) % 7) + (nth - 1) * 7);
}

/** Welcher Wochentag im Monat (1. bis 4., 5 = letzter). */
export function weekdayPosition(date: string): number {
  return Math.ceil(Number(date.slice(8, 10)) / 7);
}

const MAX_STEPS = 200_000;

/**
 * Beginn aller Termine einer Reihe im Zeitraum [from, to], aufsteigend. Ohne Regel ist es nur der
 * erste Termin. Termine vor dem Beginn der Reihe gibt es nicht; „count“ zählt ab dem Beginn.
 */
export function occurrences(start: string, rule: RepeatRule | null | undefined, from: string, to: string): string[] {
  if (to < from || to < start) return [];
  if (!rule) return start >= from && start <= to ? [start] : [];
  const until = rule.until && rule.until < to ? rule.until : to;
  const count = rule.count ?? Infinity;
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  const out: string[] = [];
  const emit = (date: string, index: number): boolean => {
    if (index >= count || date > until) return false;
    if (date >= from) out.push(date);
    return true;
  };

  switch (rule.freq) {
    case 'daily': {
      // direkt zum ersten Termin im Zeitraum springen
      let k = from > start ? Math.ceil(diffDays(start, from) / interval) : 0;
      for (let steps = 0; steps < MAX_STEPS; steps++, k++) if (!emit(addDays(start, k * interval), k)) break;
      break;
    }
    case 'weekly': {
      const days = [...new Set(rule.weekdays?.length ? rule.weekdays : [isoWeekday(start)])].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
      const monday = weekStart(start);
      let index = 0;
      outer: for (let w = 0; w < MAX_STEPS; w += interval) {
        for (const d of days) {
          const date = addDays(monday, w * 7 + d - 1);
          if (date < start) continue;
          if (!emit(date, index)) break outer;
          index += 1;
        }
      }
      break;
    }
    case 'monthly': {
      const day = Number(start.slice(8, 10));
      const weekday = isoWeekday(start);
      const pos = weekdayPosition(start);
      for (let k = 0, index = 0; k < MAX_STEPS; k += interval, index++) {
        const first = addMonths(start, k);
        const y = Number(first.slice(0, 4));
        const m = Number(first.slice(5, 7));
        // am 31. in kürzeren Monaten: am letzten Tag des Monats
        const date = rule.monthly === 'weekday' ? nthWeekday(y, m, weekday, pos) : ymd(y, m, Math.min(day, daysInMonth(y, m)));
        if (!emit(date, index)) break;
      }
      break;
    }
    case 'yearly': {
      const y0 = Number(start.slice(0, 4));
      const m = Number(start.slice(5, 7));
      const day = Number(start.slice(8, 10));
      for (let k = 0, index = 0; k < MAX_STEPS; k += interval, index++) {
        // 29. Februar: in anderen Jahren am 28.
        if (!emit(ymd(y0 + k, m, Math.min(day, daysInMonth(y0 + k, m))), index)) break;
      }
      break;
    }
  }
  return out;
}

/** Ist dieser Tag ein Termin der Reihe? */
export function isOccurrence(start: string, rule: RepeatRule | null | undefined, date: string): boolean {
  return occurrences(start, rule, date, date).length === 1;
}

/** Anzahl Termine der Reihe vor einem Tag (für „diesen und alle folgenden“). */
export function countBefore(start: string, rule: RepeatRule, date: string): number {
  return date <= start ? 0 : occurrences(start, rule, start, addDays(date, -1)).length;
}

const dateDe = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;

function joinDe(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}`;
}

/** Regel in Worten, z. B. „alle 2 Wochen am Dienstag, bis 31.12.2027“. */
export function describeRepeat(start: string, rule: RepeatRule | null | undefined): string {
  if (!rule) return 'einmalig';
  const n = Math.max(1, rule.interval || 1);
  let text: string;
  switch (rule.freq) {
    case 'daily':
      text = n === 1 ? 'täglich' : `alle ${n} Tage`;
      break;
    case 'weekly': {
      const days = [...new Set(rule.weekdays?.length ? rule.weekdays : [isoWeekday(start)])].sort((a, b) => a - b);
      const every = n === 1 ? 'wöchentlich' : `alle ${n} Wochen`;
      text = days.join() === '1,2,3,4,5' ? `${every} montags bis freitags` : `${every} am ${joinDe(days.map((d) => WEEKDAY_NAMES[d - 1]!))}`;
      break;
    }
    case 'monthly': {
      const every = n === 1 ? 'monatlich' : `alle ${n} Monate`;
      if (rule.monthly === 'weekday') {
        const pos = weekdayPosition(start);
        text = `${every} am ${pos >= 5 ? 'letzten' : `${pos}.`} ${WEEKDAY_NAMES[isoWeekday(start) - 1]}`;
      } else {
        text = `${every} am ${Number(start.slice(8, 10))}.`;
      }
      break;
    }
    case 'yearly':
      text = `${n === 1 ? 'jährlich' : `alle ${n} Jahre`} am ${Number(start.slice(8, 10))}. ${MONTH_NAMES[Number(start.slice(5, 7)) - 1]}`;
      break;
  }
  if (rule.until) text += `, bis ${dateDe(rule.until)}`;
  if (rule.count) text += `, ${rule.count} ${rule.count === 1 ? 'Termin' : 'Termine'}`;
  return text;
}
