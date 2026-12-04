import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, isoWeekday } from '../shared/recurrence';
import type { AppSettings, AuditEntry, CalendarEvent, CalendarRange, CalendarStatus, InspectionType, Issue, LoginResult, Material } from '../shared/types';
import { Core } from './core';
import { todayIso } from './issues';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res = await core.handle({ method, path: p, body, token, client: 'test' });
  if (res.status !== 200) throw Object.assign(new Error((res.body as { error: string }).error), { status: res.status });
  return res.body as T;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-calendar-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function setup(): Promise<string> {
  return (
    await call<LoginResult>('POST', '/setup', {
      orgName: 'Testorganisation',
      admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
    })
  ).token;
}

const today = todayIso();
const range = (t: string, from: string, to: string) => call<CalendarRange>('GET', `/calendar?from=${from}&to=${to}`, undefined, t);
/** Titel der Termine je Tag (nur Tage mit Terminen). */
const titles = (r: CalendarRange) => Object.fromEntries(r.days.filter((d) => d.events.length).map((d) => [d.date, d.events.map((e) => e.title)]));

const base = { endDate: null, startTime: null, endTime: null, location: '', note: '', color: '#2563eb', reminderDays: null, link: null };

describe('Kalender', () => {
  it('legt eine Reihe „alle 2 Wochen“ an, ändert und sagt einzelne Termine ab', async () => {
    const t = await setup();
    const start = addDays(today, 1);
    const wd = isoWeekday(start);
    const event = await call<CalendarEvent>(
      'POST',
      '/calendar/events',
      {
        ...base,
        title: 'Prüfung der Kammer',
        date: start,
        startTime: '09:00',
        endTime: '10:30',
        location: 'Kammer 1',
        reminderDays: 1,
        repeat: { freq: 'weekly', interval: 2, weekdays: [wd] },
      },
      t,
    );
    const [d0, d1, d2, d3] = [0, 14, 28, 42].map((n) => addDays(start, n)) as [string, string, string, string];
    expect(titles(await range(t, today, addDays(today, 50)))).toEqual({
      [d0]: ['Prüfung der Kammer'],
      [d1]: ['Prüfung der Kammer'],
      [d2]: ['Prüfung der Kammer'],
      [d3]: ['Prüfung der Kammer'],
    });

    // Erinnerung einen Tag vorher (also heute), Termin selbst steht morgen
    const status = (await call<{ calendar: CalendarStatus }>('GET', '/status', undefined, t)).calendar;
    expect(status.today).toEqual([]);
    expect(status.reminders.map((o) => [o.date, o.startTime, o.repeatText])).toEqual([[d0, '09:00', expect.stringMatching(/^alle 2 Wochen am /)]]);

    // nur diesen Termin: einen Tag später, anderer Titel
    await call(
      'PUT',
      `/calendar/events/${event.id}`,
      { ...base, title: 'Prüfung der Kammer (verlegt)', date: addDays(d1, 1), startTime: '13:00', scope: 'this', occurrence: d1 },
      t,
    );
    let r = await range(t, today, addDays(today, 50));
    expect(titles(r)[d1]).toBeUndefined();
    expect(titles(r)[addDays(d1, 1)]).toEqual(['Prüfung der Kammer (verlegt)']);
    expect(r.days.find((d) => d.date === addDays(d1, 1))!.events[0]).toMatchObject({ occurrence: d1, changed: true, startTime: '13:00', endTime: null });

    // diesen Termin absagen und wiederherstellen
    await call('DELETE', `/calendar/events/${event.id}?scope=this&occurrence=${d2}`, undefined, t);
    expect(titles(await range(t, today, addDays(today, 50)))[d2]).toBeUndefined();
    await call('POST', `/calendar/events/${event.id}/restore`, { occurrence: d2 }, t);
    expect(titles(await range(t, today, addDays(today, 50)))[d2]).toEqual(['Prüfung der Kammer']);

    // diesen und alle folgenden: neue Reihe ab d2, die alte endet vorher
    const split = await call<CalendarEvent>(
      'PUT',
      `/calendar/events/${event.id}`,
      {
        ...base,
        title: 'Kammerprüfung',
        date: d2,
        startTime: '08:00',
        repeat: { freq: 'weekly', interval: 2, weekdays: [wd] },
        scope: 'following',
        occurrence: d2,
      },
      t,
    );
    expect(split.id).not.toBe(event.id);
    r = await range(t, today, addDays(today, 50));
    expect(titles(r)).toEqual({
      [d0]: ['Prüfung der Kammer'],
      [addDays(d1, 1)]: ['Prüfung der Kammer (verlegt)'],
      [d2]: ['Kammerprüfung'],
      [d3]: ['Kammerprüfung'],
    });
    expect((await call<CalendarEvent>('GET', `/calendar/events/${event.id}`, undefined, t)).repeat?.until).toBe(addDays(d2, -1));

    // alle folgenden löschen (ab d3), dann die erste Reihe ganz
    await call('DELETE', `/calendar/events/${split.id}?scope=following&occurrence=${d3}`, undefined, t);
    expect(titles(await range(t, today, addDays(today, 50)))[d3]).toBeUndefined();
    await call('DELETE', `/calendar/events/${event.id}?scope=all`, undefined, t);
    expect(Object.keys(titles(await range(t, today, addDays(today, 50))))).toEqual([d2]);

    const audit = await call<AuditEntry[]>('GET', '/audit?search=Kammer', undefined, t);
    expect(audit.map((a) => a.summary)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Termin „Prüfung der Kammer“ am .*, 09:00 Uhr angelegt \(alle 2 Wochen am /),
        expect.stringMatching(/einzeln geändert, verschoben auf/),
        expect.stringMatching(/abgesagt$/),
        expect.stringMatching(/^Terminreihe „Prüfung der Kammer“ ab .* geändert \(neu: „Kammerprüfung“\)$/),
        expect.stringMatching(/^Terminreihe „Kammerprüfung“ ab .* beendet$/),
        'Terminreihe „Prüfung der Kammer“ gelöscht',
      ]),
    );
  });

  it('verschiebt die ganze Reihe vom gewählten Termin aus und hält die Anzahl beim Teilen', async () => {
    const t = await setup();
    const start = addDays(today, 2);
    const event = await call<CalendarEvent>(
      'POST',
      '/calendar/events',
      { ...base, title: 'Wartung', date: start, repeat: { freq: 'daily', interval: 7, count: 4 } },
      t,
    );
    const occ = [0, 7, 14, 21].map((n) => addDays(start, n));
    expect(Object.keys(titles(await range(t, today, addDays(today, 60))))).toEqual(occ);

    // vom 2. Termin aus einen Tag später → ganze Reihe einen Tag später
    await call(
      'PUT',
      `/calendar/events/${event.id}`,
      { ...base, title: 'Wartung', date: addDays(occ[1]!, 1), repeat: { freq: 'daily', interval: 7, count: 4 }, scope: 'all', occurrence: occ[1] },
      t,
    );
    const moved = occ.map((d) => addDays(d, 1));
    expect(Object.keys(titles(await range(t, today, addDays(today, 60))))).toEqual(moved);

    // ab dem 3. Termin teilen: zusammen bleiben es 4 Termine
    await call(
      'PUT',
      `/calendar/events/${event.id}`,
      { ...base, title: 'Wartung neu', date: moved[2], repeat: { freq: 'daily', interval: 7, count: 4 }, scope: 'following', occurrence: moved[2] },
      t,
    );
    expect(titles(await range(t, today, addDays(today, 60)))).toEqual({
      [moved[0]!]: ['Wartung'],
      [moved[1]!]: ['Wartung'],
      [moved[2]!]: ['Wartung neu'],
      [moved[3]!]: ['Wartung neu'],
    });
  });

  it('zeigt mehrtägige Termine an jedem Tag und heutige Termine in der Kopfleiste', async () => {
    const t = await setup();
    await call('POST', '/calendar/events', { ...base, title: 'Übung', date: addDays(today, -1), endDate: addDays(today, 1) }, t);
    await call('POST', '/calendar/events', { ...base, title: 'Ausbildung', date: today, startTime: '07:30' }, t);
    const r = await range(t, today, addDays(today, 3));
    expect(titles(r)).toEqual({ [today]: ['Übung', 'Ausbildung'], [addDays(today, 1)]: ['Übung'] });
    const status = (await call<{ calendar: CalendarStatus }>('GET', '/status', undefined, t)).calendar;
    expect(status.today.map((o) => o.title)).toEqual(['Übung', 'Ausbildung']);
  });

  it('trägt Fristen automatisch ein: Ausgabelisten, Leihen und Prüfungen, Überfälliges am heutigen Tag', async () => {
    const t = await setup();
    const check = await call<InspectionType>('POST', '/inspection-types', { name: 'Sichtprüfung', intervalValue: 6, intervalUnit: 'months' }, t);
    const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', { material: body }, t))[0]!;
    const a = await create({ name: 'Handfunkgerät', serialNumber: 'FNR-1', inspections: [{ typeId: check.id, lastDone: null, nextDue: addDays(today, 5) }] });
    await create({ name: 'Handfunkgerät', serialNumber: 'FNR-2', inspections: [{ typeId: check.id, lastDone: null, nextDue: addDays(today, 5) }] });
    await create({ name: 'Handfunkgerät', serialNumber: 'FNR-3', inspections: [{ typeId: check.id, lastDone: null, nextDue: null }] });
    await create({ name: 'Handfunkgerät', serialNumber: 'FNR-4', inspections: [{ typeId: check.id, lastDone: null, nextDue: addDays(today, -3) }] });
    const b = await create({ name: 'Stirnlampe', serialNumber: 'SL-1' });
    const list = await call<Issue>('POST', '/issues', { dueAt: addDays(today, 3), lines: [{ materialId: a.id, recipient: 'OFw Krüger' }] }, t);
    const old = await call<Issue>('POST', '/issues', { dueAt: addDays(today, 10), lines: [{ materialId: b.id, recipient: 'HptGefr Becker' }] }, t);
    await call('PUT', `/issues/${old.id}`, { dueAt: addDays(today, -2) }, t);

    const r = await range(t, addDays(today, -7), addDays(today, 7));
    const day = (n: number) => r.days.find((d) => d.date === addDays(today, n))!;
    expect(day(3).issues).toEqual([{ id: list.id, number: list.number, kind: 'issue', recipients: 'OFw Krüger', openLines: 1 }]);
    expect(day(5).inspections).toEqual([{ typeId: check.id, typeName: 'Sichtprüfung', count: 2 }]);
    // Vergangenes erscheint nicht am alten Tag, sondern gesammelt als „Überfällig“
    expect(day(-2).issues).toEqual([]);
    expect(day(-3).inspections).toEqual([]);
    expect(r.overdue.issues.map((i) => [i.number, i.dueAt])).toEqual([[old.number, addDays(today, -2)]]);
    expect(r.overdue.inspections).toEqual([{ typeId: check.id, typeName: 'Sichtprüfung', count: 2, never: 1 }]);
    // ohne den heutigen Tag im Zeitraum kein Überfälliges
    expect((await range(t, addDays(today, 1), addDays(today, 7))).overdue).toEqual({ issues: [], inspections: [], reservations: [] });
  });

  it('zeigt Feiertage des gewählten Bundeslands', async () => {
    const t = await setup();
    const year = Number(today.slice(0, 4)) + 1;
    let r = await range(t, `${year}-01-01`, `${year}-01-07`);
    expect(r.days.filter((d) => d.holidays.length).map((d) => [d.date, d.holidays])).toEqual([[`${year}-01-01`, ['Neujahr']]]);
    const settings = await call<AppSettings>('PUT', '/settings', { holidayRegion: 'BY' }, t);
    expect(settings.holidayRegion).toBe('BY');
    r = await range(t, `${year}-01-01`, `${year}-01-07`);
    expect(r.days.find((d) => d.date === `${year}-01-06`)?.holidays).toEqual(['Heilige Drei Könige']);
    await expect(call('PUT', '/settings', { holidayRegion: 'XX' }, t)).rejects.toMatchObject({ status: 400 });
  });

  it('prüft Eingaben und erlaubt Änderungen nur Administratoren', async () => {
    const t = await setup();
    const post = (body: Record<string, unknown>, token = t) => call('POST', '/calendar/events', { ...base, title: 'Test', date: today, ...body }, token);
    await expect(post({ title: '' })).rejects.toThrow(/Titel fehlt/);
    await expect(post({ startTime: '10:00', endTime: '09:00' })).rejects.toThrow(/Ende: liegt vor dem Beginn/);
    await expect(post({ startTime: '25:00' })).rejects.toThrow(/Uhrzeit/);
    await expect(post({ endDate: addDays(today, -1) })).rejects.toThrow(/Bis: liegt vor dem Beginn/);
    await expect(post({ repeat: { freq: 'weekly', interval: 1, weekdays: [] } })).rejects.toThrow(/Wochentag/);
    await expect(post({ repeat: { freq: 'daily', interval: 1, until: addDays(today, 5), count: 3 } })).rejects.toThrow(/entweder/);
    await expect(post({ link: { type: 'inspection', typeId: 999 } })).rejects.toThrow(/Prüfart unbekannt/);
    await expect(range(t, today, addDays(today, 500))).rejects.toThrow(/höchstens/);

    await call('POST', '/users', { username: 'lager', displayName: 'Lager', role: 'staff', password: 'Lager-Passwort-1', mustChangePassword: false }, t);
    const staff = (await call<LoginResult>('POST', '/auth/login', { username: 'lager', password: 'Lager-Passwort-1' })).token;
    await expect(post({}, staff)).rejects.toMatchObject({ status: 403 });
    const event = await post({ title: 'Nur lesen' });
    expect((await range(staff, today, today)).days[0]!.events.map((e) => e.title)).toEqual(['Nur lesen']);
    await expect(call('DELETE', `/calendar/events/${(event as CalendarEvent).id}`, undefined, staff)).rejects.toMatchObject({ status: 403 });
  });

  it('filtert das Protokoll nach Bereich und Zeitraum', async () => {
    const t = await setup();
    await call('POST', '/calendar/events', { ...base, title: 'Kammer aufräumen', date: today }, t);
    await call('POST', '/locations', { name: 'Kammer 2' }, t);
    const audit = (q: string) => call<AuditEntry[]>('GET', `/audit?${q}`, undefined, t);
    expect((await audit('area=calendar')).map((a) => a.summary)).toEqual([expect.stringMatching(/^Termin „Kammer aufräumen“ am .* angelegt$/)]);
    expect((await audit('area=master&search=Kammer')).map((a) => a.entity)).toEqual(['location']);
    expect((await audit('area=backup')).map((a) => a.action)).toContain('setup');
    expect(await audit(`from=${addDays(today, 1)}`)).toEqual([]);
    expect((await audit(`from=${today}&to=${today}&area=calendar`)).length).toBe(1);
    expect(await audit(`to=${addDays(today, -1)}`)).toEqual([]);
    await expect(audit('area=unbekannt')).rejects.toMatchObject({ status: 400 });
    await expect(audit('from=gestern')).rejects.toMatchObject({ status: 400 });
  });
});
