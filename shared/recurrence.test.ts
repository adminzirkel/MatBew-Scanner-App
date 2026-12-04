import { describe, expect, it } from 'vitest';
import { easterSunday, holidaysBetween, holidaysOf } from './holidays';
import { addDays, countBefore, describeRepeat, isoWeek, isoWeekday, isOccurrence, occurrences, type RepeatRule } from './recurrence';

describe('Wiederholungen', () => {
  it('rechnet Tage, Wochentage und Kalenderwochen', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // über die Zeitumstellung
    expect(isoWeekday('2026-12-08')).toBe(2); // Dienstag
    expect(isoWeek('2026-01-01')).toBe(1);
    expect(isoWeek('2027-01-01')).toBe(53);
    expect(isoWeek('2026-12-28')).toBe(53);
  });

  it('alle 2 Wochen dienstags (Prüfung der Kammer)', () => {
    const rule: RepeatRule = { freq: 'weekly', interval: 2, weekdays: [2] };
    expect(occurrences('2026-12-08', rule, '2026-12-01', '2027-01-31')).toEqual(['2026-12-08', '2026-12-22', '2027-01-05', '2027-01-19']);
    expect(isOccurrence('2026-12-08', rule, '2026-12-15')).toBe(false);
    expect(describeRepeat('2026-12-08', rule)).toBe('alle 2 Wochen am Dienstag');
  });

  it('wöchentlich an mehreren Tagen, Beginn mitten in der Woche', () => {
    const rule: RepeatRule = { freq: 'weekly', interval: 1, weekdays: [1, 3, 5] };
    // Beginn Mittwoch: der Montag davor gehört nicht dazu
    expect(occurrences('2026-12-09', rule, '2026-12-01', '2026-12-16')).toEqual(['2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16']);
    expect(describeRepeat('2026-12-09', { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] })).toBe('wöchentlich montags bis freitags');
  });

  it('täglich und alle N Tage, auch weit nach dem Beginn', () => {
    expect(occurrences('2026-01-01', { freq: 'daily', interval: 3 }, '2026-01-05', '2026-01-12')).toEqual(['2026-01-07', '2026-01-10']);
    expect(occurrences('2020-01-01', { freq: 'daily', interval: 1 }, '2026-12-04', '2026-12-05')).toEqual(['2026-12-04', '2026-12-05']);
  });

  it('monatlich am 31. und am 2. bzw. letzten Wochentag', () => {
    expect(occurrences('2026-01-31', { freq: 'monthly', interval: 1 }, '2026-01-01', '2026-04-30')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    // 8.12.2026 ist der 2. Dienstag
    expect(occurrences('2026-12-08', { freq: 'monthly', interval: 1, monthly: 'weekday' }, '2026-12-01', '2027-02-28')).toEqual([
      '2026-12-08',
      '2027-01-12',
      '2027-02-09',
    ]);
    expect(describeRepeat('2026-12-08', { freq: 'monthly', interval: 1, monthly: 'weekday' })).toBe('monatlich am 2. Dienstag');
    // 29.12.2026 ist der letzte Dienstag
    expect(occurrences('2026-12-29', { freq: 'monthly', interval: 1, monthly: 'weekday' }, '2027-01-01', '2027-03-31')).toEqual([
      '2027-01-26',
      '2027-02-23',
      '2027-03-30',
    ]);
    expect(describeRepeat('2026-12-29', { freq: 'monthly', interval: 3, monthly: 'weekday' })).toBe('alle 3 Monate am letzten Dienstag');
  });

  it('jährlich, 29. Februar in anderen Jahren am 28.', () => {
    expect(occurrences('2028-02-29', { freq: 'yearly', interval: 1 }, '2028-01-01', '2030-12-31')).toEqual(['2028-02-29', '2029-02-28', '2030-02-28']);
    expect(describeRepeat('2026-06-15', { freq: 'yearly', interval: 1, until: '2030-06-15' })).toBe('jährlich am 15. Juni, bis 15.06.2030');
  });

  it('endet an einem Tag oder nach einer Anzahl Terminen', () => {
    const weekly: RepeatRule = { freq: 'weekly', interval: 1, weekdays: [1], count: 3 };
    expect(occurrences('2026-12-07', weekly, '2026-12-01', '2027-03-01')).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']);
    expect(occurrences('2026-12-07', weekly, '2026-12-15', '2027-03-01')).toEqual(['2026-12-21']);
    expect(countBefore('2026-12-07', weekly, '2026-12-21')).toBe(2);
    expect(occurrences('2026-12-07', { freq: 'daily', interval: 1, until: '2026-12-09' }, '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);
    expect(describeRepeat('2026-12-07', weekly)).toBe('wöchentlich am Montag, 3 Termine');
  });

  it('ohne Regel nur der eine Termin', () => {
    expect(occurrences('2026-12-07', null, '2026-12-01', '2026-12-31')).toEqual(['2026-12-07']);
    expect(occurrences('2026-12-07', null, '2026-12-08', '2026-12-31')).toEqual([]);
  });
});

describe('Feiertage', () => {
  it('berechnet Ostern und bewegliche Feiertage', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2038)).toBe('2038-04-25');
    const by = holidaysOf(2026, 'BY');
    expect(by.find((h) => h.name === 'Fronleichnam')?.date).toBe('2026-06-04');
    expect(by.find((h) => h.name === 'Christi Himmelfahrt')?.date).toBe('2026-05-14');
    expect(by.some((h) => h.name === 'Reformationstag')).toBe(false);
  });

  it('kennt regionale Feiertage und den Buß- und Bettag', () => {
    expect(holidaysOf(2026, 'SN').find((h) => h.name === 'Buß- und Bettag')?.date).toBe('2026-11-18');
    expect(holidaysOf(2027, 'SN').find((h) => h.name === 'Buß- und Bettag')?.date).toBe('2027-11-17');
    expect(holidaysOf(2026, 'NI').some((h) => h.name === 'Reformationstag')).toBe(true);
    expect(holidaysOf(2026, 'DE')).toHaveLength(9);
    expect(holidaysOf(2026, '')).toEqual([]);
    expect([...holidaysBetween('2026-12-20', '2027-01-07', 'BW').entries()]).toEqual([
      ['2026-12-25', ['1. Weihnachtstag']],
      ['2026-12-26', ['2. Weihnachtstag']],
      ['2027-01-01', ['Neujahr']],
      ['2027-01-06', ['Heilige Drei Könige']],
    ]);
  });
});
