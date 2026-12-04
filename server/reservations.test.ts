import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '../shared/recurrence';
import type {
  AuditEntry,
  CalendarRange,
  DashboardData,
  Issue,
  LoginResult,
  Material,
  MaterialDetail,
  Meta,
  Reservation,
  ReservationConflict,
  ReservationsDue,
} from '../shared/types';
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-reservation-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const today = todayIso();

async function setup() {
  const t = (
    await call<LoginResult>('POST', '/setup', {
      orgName: 'Testorganisation',
      admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
    })
  ).token;
  const meta = await call<Meta>('GET', '/meta', undefined, t);
  const categoryId = meta.categories[0]!.id;
  const device = async (serialNumber: string) =>
    (await call<Material[]>('POST', '/materials', { name: 'Funkgerät HRT', kind: 'single', serialNumber, categoryId }, t))[0]!;
  return { t, meta, device, categoryId };
}

const material = (t: string, id: number) => call<MaterialDetail>('GET', `/materials/${id}`, undefined, t).then((d) => d.material);
const base = { kind: 'issue', returnDate: null, unitName: '1./Testbataillon', purpose: 'Übung Nord', note: '' };

describe('Vormerkungen', () => {
  it('merkt Geräte vor, ohne den Bestand zu buchen, und zeigt sie am Material und im Kalender', async () => {
    const { t, device } = await setup();
    const a = await device('SN-VM-1');
    const b = await device('SN-VM-2');
    const planned = addDays(today, 1);
    const r = await call<Reservation>(
      'POST',
      '/reservations',
      { ...base, plannedDate: planned, lines: [{ materialId: a.id, quantity: 1, recipient: 'OFw Muster' }, { materialId: b.id, quantity: 1, recipient: 'HptFw Beispiel' }] },
      t,
    );
    expect(r.number).toBe(`VM-${new Date().getFullYear()}-0001`);
    expect(r.status).toBe('open');
    expect(r.recipients).toBe('OFw Muster, HptFw Beispiel');
    expect(r.lines.map((l) => [l.materialIdent, l.sheetNumber])).toEqual([
      ['SN-VM-1', 'SN-VM-1'],
      ['SN-VM-2', 'SN-VM-2'],
    ]);

    // Material bleibt verfügbar, ist aber vorgemerkt
    const m = await material(t, a.id);
    expect(m.issuedQty).toBe(0);
    expect(m.reservation).toMatchObject({ number: r.number, plannedDate: planned, recipient: 'OFw Muster' });
    expect(m.reservedQty).toBe(1);
    const reserved = await call<Material[]>('GET', '/materials?status=reserved', undefined, t);
    expect(reserved.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    expect((await call<DashboardData>('GET', '/dashboard', undefined, t)).totals.reserved).toBe(2);

    // Kalender am Ausgabetag, Kopfleiste „morgen“
    const cal = await call<CalendarRange>('GET', `/calendar?from=${today}&to=${addDays(today, 7)}`, undefined, t);
    expect(cal.days.find((d) => d.date === planned)!.reservations).toEqual([
      expect.objectContaining({ id: r.id, number: r.number, lines: 2, recipients: 'OFw Muster, HptFw Beispiel' }),
    ]);
    const status = await call<{ reservations: ReservationsDue }>('GET', '/status', undefined, t);
    expect(status.reservations.tomorrow.map((x) => x.number)).toEqual([r.number]);
    expect(status.reservations.today).toEqual([]);

    // Liste und Suche
    expect((await call<Reservation[]>('GET', '/reservations', undefined, t)).map((x) => x.id)).toEqual([r.id]);
    expect((await call<Reservation[]>('GET', '/reservations?search=Beispiel', undefined, t)).map((x) => x.id)).toEqual([r.id]);
    expect((await call<Reservation[]>(`GET`, `/reservations?material=${b.id}`, undefined, t)).map((x) => x.id)).toEqual([r.id]);
    expect(await call<Reservation[]>('GET', '/reservations?search=Unbekannt', undefined, t)).toEqual([]);
  });

  it('verhindert Überschneidungen und prüft die Angaben', async () => {
    const { t, device, categoryId } = await setup();
    const a = await device('SN-VM-3');
    const d1 = addDays(today, 3);
    await call('POST', '/reservations', { ...base, plannedDate: d1, returnDate: addDays(d1, 4), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t);
    await expect(call('POST', '/reservations', { ...base, plannedDate: addDays(d1, 2), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('schon vorgemerkt'),
    });
    // danach frei
    await call('POST', '/reservations', { ...base, plannedDate: addDays(d1, 5), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t);
    // Vergangenheit, Rückgabe vor Ausgabe, Leihe ohne Rückgabe oder Entleiher
    await expect(call('POST', '/reservations', { ...base, plannedDate: addDays(today, -1), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t)).rejects.toMatchObject({ status: 400 });
    await expect(
      call('POST', '/reservations', { ...base, plannedDate: addDays(today, 20), returnDate: addDays(today, 19), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t),
    ).rejects.toMatchObject({ status: 400 });
    await expect(call('POST', '/reservations', { ...base, kind: 'loan', plannedDate: addDays(today, 20), lines: [{ materialId: a.id, quantity: 1, recipient: 'X' }] }, t)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('zurückgegeben'),
    });
    await expect(
      call('POST', '/reservations', { ...base, kind: 'loan', plannedDate: addDays(today, 20), returnDate: addDays(today, 22), lines: [{ materialId: a.id, quantity: 1, recipient: '' }] }, t),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Entleiher') });

    // Mengenartikel: höchstens der Bestand im Zeitraum
    const [bulk] = await call<Material[]>('POST', '/materials', { name: 'Akku', kind: 'bulk', quantity: 5, unit: 'EA', categoryId }, t);
    await call('POST', '/reservations', { ...base, plannedDate: d1, lines: [{ materialId: bulk!.id, quantity: 3, recipient: '' }] }, t);
    await expect(call('POST', '/reservations', { ...base, plannedDate: d1, lines: [{ materialId: bulk!.id, quantity: 3, recipient: '' }] }, t)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('nur noch 2'),
    });
    await call('POST', '/reservations', { ...base, plannedDate: d1, lines: [{ materialId: bulk!.id, quantity: 2, recipient: '' }] }, t);
  });

  it('warnt bei der normalen Ausgabe vorgemerkter Geräte und gibt nach Bestätigung aus', async () => {
    const { t, device } = await setup();
    const a = await device('SN-VM-4');
    const planned = addDays(today, 10);
    const r = await call<Reservation>('POST', '/reservations', { ...base, plannedDate: planned, lines: [{ materialId: a.id, quantity: 1, recipient: 'Muster' }] }, t);
    const line = { materialId: a.id, quantity: 1, recipient: 'Andere' };

    // Frist vor dem Ausgabetag: keine Warnung
    const ok = await call<ReservationConflict[]>('POST', '/reservations/conflicts', { items: [line], dueAt: addDays(planned, -1) }, t);
    expect(ok).toEqual([]);
    const conflicts = await call<ReservationConflict[]>('POST', '/reservations/conflicts', { items: [line], dueAt: addDays(planned, 5) }, t);
    expect(conflicts).toEqual([expect.objectContaining({ number: r.number, materialIdent: 'SN-VM-4', recipient: 'Muster', plannedDate: planned })]);

    await expect(call('POST', '/issues', { kind: 'issue', unitName: '', dueAt: addDays(today, 42), purpose: '', note: '', lines: [line] }, t)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Vorgemerkt'),
    });
    const issue = await call<Issue>('POST', '/issues', { kind: 'issue', unitName: '', dueAt: addDays(today, 42), purpose: '', note: '', lines: [line], ignoreReservations: true }, t);
    expect(issue.lines[0]!.materialId).toBe(a.id);
    // Vormerkung bleibt bestehen
    expect((await material(t, a.id)).reservation?.number).toBe(r.number);
  });

  it('gibt eine Vormerkung aus, auch mit einem ersetzten Gerät', async () => {
    const { t, device } = await setup();
    const a = await device('SN-VM-5');
    const b = await device('SN-VM-6');
    const c = await device('SN-VM-7');
    const r = await call<Reservation>(
      'POST',
      '/reservations',
      {
        ...base,
        plannedDate: today,
        lines: [
          { materialId: a.id, quantity: 1, recipient: 'Muster' },
          { materialId: b.id, quantity: 1, recipient: 'Beispiel' },
        ],
      },
      t,
    );
    // b ist defekt – an seiner Stelle wird c ausgegeben
    const issue = await call<Issue>(
      'POST',
      '/issues',
      {
        kind: 'issue',
        unitName: r.unitName,
        dueAt: addDays(today, 42),
        purpose: r.purpose,
        note: '',
        reservationId: r.id,
        lines: [
          { materialId: a.id, quantity: 1, recipient: 'Muster' },
          { materialId: c.id, quantity: 1, recipient: 'Beispiel' },
        ],
      },
      t,
    );
    const done = await call<Reservation>('GET', `/reservations/${r.id}`, undefined, t);
    expect(done).toMatchObject({ status: 'issued', issueId: issue.id, issueNumber: issue.number });
    expect((await material(t, a.id)).reservation).toBeNull();
    expect((await material(t, b.id)).reservation).toBeNull();
    expect((await material(t, c.id)).issuedQty).toBe(1);
    expect(await call<Reservation[]>('GET', '/reservations', undefined, t)).toEqual([]);
    expect((await call<Reservation[]>('GET', '/reservations?status=issued', undefined, t)).map((x) => x.id)).toEqual([r.id]);

    // Nicht zweimal ausgeben, nicht mehr ändern
    await expect(
      call('POST', '/issues', { kind: 'issue', unitName: '', dueAt: null, purpose: '', note: '', reservationId: r.id, lines: [{ materialId: b.id, quantity: 1, recipient: '' }] }, t),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('schon ausgegeben') });
    await expect(call('POST', `/reservations/${r.id}/cancel`, {}, t)).rejects.toMatchObject({ status: 409 });

    const audit = await call<AuditEntry[]>('GET', '/audit?area=issue', undefined, t);
    expect(audit.map((x) => x.summary)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`Ausgabe vorgemerkt: ${r.number}`),
        expect.stringContaining(`(aus Vormerkung ${r.number})`),
        expect.stringContaining(`Vormerkung ${r.number} ausgegeben als ${issue.number} (nicht ausgegeben: SN-VM-6)`),
      ]),
    );
  });

  it('ändert und storniert Vormerkungen; vorgemerktes Material wird nicht ausgemustert', async () => {
    const { t, device } = await setup();
    const a = await device('SN-VM-8');
    const b = await device('SN-VM-9');
    const r = await call<Reservation>('POST', '/reservations', { ...base, plannedDate: addDays(today, 2), lines: [{ materialId: a.id, quantity: 1, recipient: 'Muster' }] }, t);

    await expect(call('POST', `/materials/${a.id}/status`, { status: 'retired', note: '' }, t)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('vorgemerkt'),
    });
    await expect(call('DELETE', `/materials/${a.id}`, undefined, t)).rejects.toMatchObject({ status: 409 });

    const changed = await call<Reservation>(
      'PUT',
      `/reservations/${r.id}`,
      { ...base, plannedDate: addDays(today, 4), lines: [{ materialId: b.id, quantity: 1, recipient: 'Muster' }] },
      t,
    );
    expect(changed.plannedDate).toBe(addDays(today, 4));
    expect(changed.lines.map((l) => l.materialId)).toEqual([b.id]);
    expect((await material(t, a.id)).reservation).toBeNull();
    await expect(call('PUT', `/reservations/${r.id}`, { ...base, kind: 'loan', returnDate: addDays(today, 9), plannedDate: addDays(today, 4), lines: [{ materialId: b.id, quantity: 1, recipient: 'X' }] }, t)).rejects.toMatchObject({ status: 400 });

    // Nicht abgeholt: steht als überfällig am heutigen Tag und darf mit altem Datum geändert werden
    core.db.prepare('UPDATE reservations SET planned_date = ? WHERE id = ?').run(addDays(today, -2), r.id);
    const cal = await call<CalendarRange>('GET', `/calendar?from=${today}&to=${addDays(today, 3)}`, undefined, t);
    expect(cal.overdue.reservations.map((x) => x.number)).toEqual([r.number]);
    expect((await call<{ reservations: ReservationsDue }>('GET', '/status', undefined, t)).reservations.overdue.map((x) => x.number)).toEqual([r.number]);
    await call('PUT', `/reservations/${r.id}`, { ...base, plannedDate: addDays(today, -2), purpose: 'Übung Süd', lines: [{ materialId: b.id, quantity: 1, recipient: 'Muster' }] }, t);

    const cancelled = await call<Reservation>('POST', `/reservations/${r.id}/cancel`, { reason: 'Übung abgesagt' }, t);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.note).toContain('Storniert: Übung abgesagt');
    expect((await material(t, b.id)).reservation).toBeNull();
    await call('POST', `/materials/${a.id}/status`, { status: 'retired', note: '' }, t);
    const audit = await call<AuditEntry[]>('GET', '/audit?area=issue', undefined, t);
    expect(audit.map((x) => x.summary)).toEqual(expect.arrayContaining([`Vormerkung ${r.number} storniert: Übung abgesagt`, expect.stringContaining(`Vormerkung ${r.number} geändert`)]));
  });
});
