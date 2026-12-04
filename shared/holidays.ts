/**
 * Gesetzliche Feiertage in Deutschland, ohne Internet berechnet (Ostern nach der Gaußschen
 * Osterformel). Regionale Feiertage je Bundesland; Feiertage, die nur in einzelnen Gemeinden gelten
 * (z. B. Augsburger Friedensfest), fehlen.
 */
import { addDays, isoWeekday } from './recurrence';

export const HOLIDAY_REGIONS = {
  '': 'Keine Feiertage anzeigen',
  DE: 'Nur bundesweite Feiertage',
  BW: 'Baden-Württemberg',
  BY: 'Bayern',
  BE: 'Berlin',
  BB: 'Brandenburg',
  HB: 'Bremen',
  HH: 'Hamburg',
  HE: 'Hessen',
  MV: 'Mecklenburg-Vorpommern',
  NI: 'Niedersachsen',
  NW: 'Nordrhein-Westfalen',
  RP: 'Rheinland-Pfalz',
  SL: 'Saarland',
  SN: 'Sachsen',
  ST: 'Sachsen-Anhalt',
  SH: 'Schleswig-Holstein',
  TH: 'Thüringen',
} as const;

export type HolidayRegion = keyof typeof HOLIDAY_REGIONS;

export function isHolidayRegion(value: unknown): value is HolidayRegion {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(HOLIDAY_REGIONS, value);
}

export interface Holiday {
  date: string;
  name: string;
}

/** Ostersonntag (gregorianischer Kalender). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Feiertage eines Jahres für eine Region, nach Datum sortiert. */
export function holidaysOf(year: number, region: HolidayRegion): Holiday[] {
  if (!region) return [];
  const easter = easterSunday(year);
  const fixed = (mmdd: string) => `${year}-${mmdd}`;
  const isIn = (...states: string[]) => states.includes(region);
  const list: Holiday[] = [
    { date: fixed('01-01'), name: 'Neujahr' },
    { date: addDays(easter, -2), name: 'Karfreitag' },
    { date: addDays(easter, 1), name: 'Ostermontag' },
    { date: fixed('05-01'), name: 'Tag der Arbeit' },
    { date: addDays(easter, 39), name: 'Christi Himmelfahrt' },
    { date: addDays(easter, 50), name: 'Pfingstmontag' },
    { date: fixed('10-03'), name: 'Tag der Deutschen Einheit' },
    { date: fixed('12-25'), name: '1. Weihnachtstag' },
    { date: fixed('12-26'), name: '2. Weihnachtstag' },
  ];
  if (isIn('BW', 'BY', 'ST')) list.push({ date: fixed('01-06'), name: 'Heilige Drei Könige' });
  if ((isIn('BE') && year >= 2019) || (isIn('MV') && year >= 2023)) list.push({ date: fixed('03-08'), name: 'Internationaler Frauentag' });
  if (isIn('BB')) {
    list.push({ date: easter, name: 'Ostersonntag' });
    list.push({ date: addDays(easter, 49), name: 'Pfingstsonntag' });
  }
  if (isIn('BW', 'BY', 'HE', 'NW', 'RP', 'SL')) list.push({ date: addDays(easter, 60), name: 'Fronleichnam' });
  if (isIn('BY', 'SL')) list.push({ date: fixed('08-15'), name: 'Mariä Himmelfahrt' });
  if (isIn('TH') && year >= 2019) list.push({ date: fixed('09-20'), name: 'Weltkindertag' });
  if (isIn('BB', 'MV', 'SN', 'ST', 'TH') || (isIn('HB', 'HH', 'NI', 'SH') && year >= 2018)) list.push({ date: fixed('10-31'), name: 'Reformationstag' });
  if (isIn('BW', 'BY', 'NW', 'RP', 'SL')) list.push({ date: fixed('11-01'), name: 'Allerheiligen' });
  if (isIn('SN')) {
    // Mittwoch vor dem 23. November
    const nov22 = fixed('11-22');
    list.push({ date: addDays(nov22, -((isoWeekday(nov22) - 3 + 7) % 7)), name: 'Buß- und Bettag' });
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

/** Feiertage im Zeitraum, je Tag. */
export function holidaysBetween(from: string, to: string, region: HolidayRegion): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!region || to < from) return out;
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    for (const h of holidaysOf(year, region)) {
      if (h.date < from || h.date > to) continue;
      out.set(h.date, [...(out.get(h.date) ?? []), h.name]);
    }
  }
  return out;
}
