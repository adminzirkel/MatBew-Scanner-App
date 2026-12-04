/**
 * Hilfen für die Kalenderansicht: Monatsraster, Filter und Texte. Alle Daten sind Kalendertage
 * „JJJJ-MM-TT“ (Ortszeit).
 */
import { addDays, addMonths, daysInMonth, isoWeek, isoWeekday, MONTH_NAMES, WEEKDAY_NAMES, weekStart } from '../../shared/recurrence';
import type { CalendarDay, CalendarLink, CalendarOccurrence, CalendarRange, Meta } from '../../shared/types';

/** Farben für Termine (gut lesbar im hellen und dunklen Layout und im Druck). */
export const EVENT_COLORS = [
  { value: '#2563eb', label: 'Blau' },
  { value: '#0d9488', label: 'Türkis' },
  { value: '#16a34a', label: 'Grün' },
  { value: '#ca8a04', label: 'Gelb' },
  { value: '#ea580c', label: 'Orange' },
  { value: '#dc2626', label: 'Rot' },
  { value: '#db2777', label: 'Pink' },
  { value: '#7c3aed', label: 'Violett' },
  { value: '#64748b', label: 'Grau' },
];

export const REMINDER_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Keine Erinnerung' },
  { value: 0, label: 'Am selben Tag' },
  { value: 1, label: '1 Tag vorher' },
  { value: 2, label: '2 Tage vorher' },
  { value: 3, label: '3 Tage vorher' },
  { value: 7, label: '1 Woche vorher' },
  { value: 14, label: '2 Wochen vorher' },
];

export function reminderLabel(days: number | null): string {
  return REMINDER_OPTIONS.find((o) => o.value === days)?.label ?? `${days} Tage vorher`;
}

/** Was im Kalender angezeigt wird. */
export interface CalendarFilters {
  events: boolean;
  issues: boolean;
  loans: boolean;
  reservations: boolean;
  inspections: boolean;
  holidays: boolean;
}

export const FILTER_LABELS: Record<keyof CalendarFilters, string> = {
  events: 'Termine',
  issues: 'Ausgabelisten',
  loans: 'Leihen',
  reservations: 'Vormerkungen',
  inspections: 'Prüfungen',
  holidays: 'Feiertage',
};

export const ALL_FILTERS: CalendarFilters = { events: true, issues: true, loans: true, reservations: true, inspections: true, holidays: true };

const FILTER_KEY = 'matbew.calendar.filters';

export function loadFilters(): CalendarFilters {
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    if (!raw) return ALL_FILTERS;
    const parsed = JSON.parse(raw) as Partial<CalendarFilters>;
    return { ...ALL_FILTERS, ...Object.fromEntries(Object.entries(parsed).filter(([k, v]) => k in ALL_FILTERS && typeof v === 'boolean')) };
  } catch {
    return ALL_FILTERS;
  }
}

export function saveFilters(filters: CalendarFilters): void {
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
  } catch {
    // ohne Speicher gilt die Auswahl nur bis zum Neuladen
  }
}

/** Tag mit angewendeten Filtern; Überfälliges nur am heutigen Tag. */
export interface ShownDay {
  date: string;
  holidays: string[];
  events: CalendarOccurrence[];
  issues: CalendarDay['issues'];
  loans: CalendarDay['issues'];
  reservations: CalendarDay['reservations'];
  inspections: CalendarDay['inspections'];
  overdue: {
    issues: CalendarRange['overdue']['issues'];
    loans: CalendarRange['overdue']['issues'];
    reservations: CalendarRange['overdue']['reservations'];
    inspections: CalendarRange['overdue']['inspections'];
  } | null;
}

export function applyFilters(range: CalendarRange, filters: CalendarFilters): Map<string, ShownDay> {
  const out = new Map<string, ShownDay>();
  for (const d of range.days) {
    const overdue =
      d.date === range.today
        ? {
            issues: filters.issues ? range.overdue.issues.filter((i) => i.kind !== 'loan') : [],
            loans: filters.loans ? range.overdue.issues.filter((i) => i.kind === 'loan') : [],
            reservations: filters.reservations ? (range.overdue.reservations ?? []) : [],
            inspections: filters.inspections ? range.overdue.inspections : [],
          }
        : null;
    out.set(d.date, {
      date: d.date,
      holidays: filters.holidays ? d.holidays : [],
      events: filters.events ? d.events : [],
      issues: filters.issues ? d.issues.filter((i) => i.kind !== 'loan') : [],
      loans: filters.loans ? d.issues.filter((i) => i.kind === 'loan') : [],
      reservations: filters.reservations ? (d.reservations ?? []) : [],
      inspections: filters.inspections ? d.inspections : [],
      overdue: overdue && (overdue.issues.length || overdue.loans.length || overdue.reservations.length || overdue.inspections.length) ? overdue : null,
    });
  }
  return out;
}

export function isEmptyDay(d: ShownDay): boolean {
  return !d.holidays.length && !d.events.length && !d.issues.length && !d.loans.length && !d.reservations.length && !d.inspections.length && !d.overdue;
}

export const inspectionCount = (list: { count: number }[]) => list.reduce((sum, i) => sum + i.count, 0);

/** Zeitraum der Monatsansicht: ganze Wochen von Montag bis Sonntag. */
export function monthRange(month: string): { first: string; from: string; to: string } {
  const first = `${month}-01`;
  const last = `${month}-${String(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))).padStart(2, '0')}`;
  return { first, from: weekStart(first), to: addDays(weekStart(last), 6) };
}

export const shiftMonth = (month: string, n: number) => addMonths(`${month}-01`, n).slice(0, 7);

export function monthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/** „Dienstag, 8. Dezember 2026“ */
export function longDate(date: string): string {
  return `${WEEKDAY_NAMES[isoWeekday(date) - 1]}, ${Number(date.slice(8, 10))}. ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

/** „Di 08.12.“ */
export function shortDate(date: string): string {
  return `${WEEKDAY_NAMES[isoWeekday(date) - 1]!.slice(0, 2)} ${date.slice(8, 10)}.${date.slice(5, 7)}.`;
}

export const dateDe = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;

export { isoWeek };

/** Uhrzeit eines Termins am angezeigten Tag, z. B. „09:00–10:30 Uhr“, „ganztägig“ oder „bis 12:00 Uhr“. */
export function timeText(o: CalendarOccurrence, day?: string): string {
  const multi = o.endDate !== o.date;
  if (multi && day && day !== o.date) {
    if (day === o.endDate && o.endTime) return `bis ${o.endTime} Uhr`;
    return 'ganztägig';
  }
  if (!o.startTime) return 'ganztägig';
  if (multi && day === o.date) return `ab ${o.startTime} Uhr`;
  return o.endTime ? `${o.startTime}–${o.endTime} Uhr` : `${o.startTime} Uhr`;
}

/** Zeitraum mehrtägiger Termine: „8.–10.12.“ */
export function spanText(o: CalendarOccurrence): string {
  if (o.endDate === o.date) return '';
  return `${dateDe(o.date)} bis ${dateDe(o.endDate)}`;
}

/** Verknüpfung in Worten, z. B. „Prüfung: Sichtprüfung · HLF 1“. */
export function linkText(link: CalendarLink | null, meta: Meta): string {
  if (!link) return '';
  if (link.type === 'inspection') {
    const parts = [meta.inspectionTypes.find((t) => t.id === link.typeId)?.name ?? 'Prüfart gelöscht'];
    if (link.vehicleId) parts.push(meta.vehicles.find((v) => v.id === link.vehicleId)?.name ?? 'Fahrzeug gelöscht');
    if (link.categoryId) parts.push(meta.categories.find((c) => c.id === link.categoryId)?.name ?? 'Kategorie gelöscht');
    return `Prüfung: ${parts.join(' · ')}`;
  }
  return `Inventur: ${link.locationId ? (meta.locations.find((l) => l.id === link.locationId)?.name ?? 'Lagerort gelöscht') : 'alle Lagerorte'}`;
}

/** Ziel der Schaltfläche am verknüpften Termin. */
export function linkTarget(link: CalendarLink): { to: string; label: string } {
  if (link.type === 'inspection') {
    const q = new URLSearchParams({ ansicht: 'pruefen', pruefart: String(link.typeId) });
    if (link.vehicleId) q.set('fahrzeug', String(link.vehicleId));
    if (link.categoryId) q.set('kategorie', String(link.categoryId));
    return { to: `/pruefungen?${q.toString()}`, label: 'Jetzt prüfen' };
  }
  const q = new URLSearchParams({ neu: '1', lagerort: link.locationId ? String(link.locationId) : '' });
  return { to: `/inventur?${q.toString()}`, label: 'Inventur beginnen' };
}

export const issuesText = (n: number, loan: boolean) => (loan ? `${n} ${n === 1 ? 'Leihe' : 'Leihen'}` : `${n} ${n === 1 ? 'Ausgabeliste' : 'Ausgabelisten'}`);

export const reservationsText = (n: number) => `${n} ${n === 1 ? 'Vormerkung' : 'Vormerkungen'}`;

/** „Ausgabe · OFw Muster · 3 Zeilen“ */
export const reservationLine = (r: { kind: string; recipients: string; lines: number; purpose?: string }) =>
  [r.kind === 'loan' ? 'Leihe' : 'Ausgabe', r.recipients, r.purpose, `${r.lines} ${r.lines === 1 ? 'Zeile' : 'Zeilen'}`].filter(Boolean).join(' · ');
