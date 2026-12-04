import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DueInspection, InspectionRecord, InspectionScanResult, InspectionType, LoginResult, Material, MaterialDetail, Meta, Vehicle } from '../shared/types';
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-inspections-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const t = (
    await call<LoginResult>('POST', '/setup', {
      orgName: 'Testorganisation',
      admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
    })
  ).token;
  const meta = await call<Meta>('GET', '/meta', undefined, t);
  const radio = meta.categories[0]!;
  const truck = await call<Vehicle>('POST', '/vehicles', { name: 'Y-100' }, t);
  const visual = await call<InspectionType>('POST', '/inspection-types', { name: 'Sichtprüfung', intervalValue: 6, intervalUnit: 'months', categoryIds: [radio.id] }, t);
  const elec = await call<InspectionType>('POST', '/inspection-types', { name: 'E-Prüfung', intervalValue: 12, intervalUnit: 'months' }, t);
  const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', body, t))[0]!;
  const a = await create({ name: 'Handfunkgerät', serialNumber: 'FNR-1', categoryId: radio.id, vehicleId: truck.id });
  const b = await create({ name: 'Handfunkgerät', serialNumber: 'FNR-2', categoryId: radio.id });
  const lamp = await create({ name: 'Stirnlampe', supplyNumber: '6230-1' });
  return { t, truck, visual, elec, a, b, lamp };
}

describe('Prüfungen per Scan', () => {
  it('zeigt Fälliges, trägt per Scan ein, erkennt Doppelte und nimmt zurück', async () => {
    const { t, truck, visual, elec, a, b, lamp } = await setup();
    const today = todayIso();
    // neue Funkgeräte haben die Sichtprüfung ohne Termin → fällig
    let due = await call<DueInspection[]>('GET', `/inspections/due?until=${today}`, undefined, t);
    expect(due.map((d) => [d.materialIdent, d.typeName, d.nextDue])).toEqual([
      ['FNR-1', 'Sichtprüfung', null],
      ['FNR-2', 'Sichtprüfung', null],
    ]);
    expect((await call<DueInspection[]>('GET', `/inspections/due?vehicleId=${truck.id}`, undefined, t)).map((d) => d.materialIdent)).toEqual(['FNR-1']);

    const first = await call<InspectionScanResult>('POST', '/inspections', { materialId: a.id, typeId: visual.id }, t);
    expect(first).toMatchObject({ duplicate: false, added: false, record: { result: 'passed', doneOn: today, materialIdent: 'FNR-1', userName: 'Admin Test', canUndo: true } });
    expect(first.record.nextDue! > today).toBe(true);
    // derselbe Scan noch einmal: keine zweite Prüfung
    const again = await call<InspectionScanResult>('POST', '/inspections', { materialId: a.id, typeId: visual.id }, t);
    expect(again).toMatchObject({ duplicate: true, record: { id: first.record.id } });
    due = await call<DueInspection[]>('GET', `/inspections/due?until=${today}&typeId=${visual.id}`, undefined, t);
    expect(due.map((d) => d.materialIdent)).toEqual(['FNR-2']);

    // Prüfart, die am Gerät fehlt, wird eingetragen; Rückgängig entfernt sie wieder
    const added = await call<InspectionScanResult>('POST', '/inspections', { materialId: lamp.id, typeId: elec.id, date: '2026-11-30' }, t);
    expect(added).toMatchObject({ added: true, record: { nextDue: '2027-11-30' } });
    await expect(call('POST', '/inspections', { materialId: lamp.id, typeId: elec.id, date: '2999-01-01' }, t)).rejects.toThrow(/Zukunft/);
    await call('DELETE', `/inspections/records/${added.record.id}`, undefined, t);
    expect((await call<MaterialDetail>('GET', `/materials/${lamp.id}`, undefined, t)).inspections).toEqual([]);

    // Rückgängig stellt den Termin davor wieder her; nur die letzte Prüfung je Gerät und Art
    const older = await call<InspectionScanResult>('POST', '/inspections', { materialId: b.id, typeId: visual.id, date: '2026-06-01' }, t);
    const newer = await call<InspectionScanResult>('POST', '/inspections', { materialId: b.id, typeId: visual.id }, t);
    await expect(call('DELETE', `/inspections/records/${older.record.id}`, undefined, t)).rejects.toThrow(/letzte Prüfung/);
    await call('DELETE', `/inspections/records/${newer.record.id}`, undefined, t);
    const detail = await call<MaterialDetail>('GET', `/materials/${b.id}`, undefined, t);
    expect(detail.inspections[0]).toMatchObject({ lastDone: '2026-06-01', nextDue: '2026-12-01' });
    expect(detail.movements[0]).toMatchObject({ type: 'inspection', note: expect.stringMatching(/zurückgenommen/) });
  });

  it('schickt Geräte mit nicht bestandener Prüfung in die Instandsetzung und führt das Prüfprotokoll', async () => {
    const { t, truck, visual, a, b } = await setup();
    await call('POST', '/inspections', { materialId: a.id, typeId: visual.id, date: '2026-11-02' }, t);
    const failed = await call<InspectionScanResult>('POST', '/inspections', { materialId: b.id, typeId: visual.id, date: '2026-11-03', result: 'failed', note: 'Antenne gebrochen' }, t);
    expect(failed.record).toMatchObject({ result: 'failed', nextDue: null, note: 'Antenne gebrochen' });
    expect(failed.material).toMatchObject({ status: 'repair', notes: '03.11.2026 Sichtprüfung nicht bestanden: Antenne gebrochen' });
    // Termin bleibt fällig
    expect((await call<DueInspection[]>('GET', `/inspections/due?until=2026-11-30&typeId=${visual.id}`, undefined, t)).map((d) => d.materialIdent)).toEqual(['FNR-2']);

    let records = await call<InspectionRecord[]>('GET', '/inspections/records?from=2026-11-01&to=2026-11-30', undefined, t);
    expect(records.map((r) => [r.materialIdent, r.doneOn, r.result])).toEqual([
      ['FNR-2', '2026-11-03', 'failed'],
      ['FNR-1', '2026-11-02', 'passed'],
    ]);
    records = await call<InspectionRecord[]>(`GET`, `/inspections/records?vehicleId=${truck.id}`, undefined, t);
    expect(records.map((r) => r.materialIdent)).toEqual(['FNR-1']);
    expect((await call<InspectionRecord[]>('GET', '/inspections/records?result=failed', undefined, t)).map((r) => r.materialIdent)).toEqual(['FNR-2']);

    // Rückgängig: wieder verfügbar
    await call('DELETE', `/inspections/records/${failed.record.id}`, undefined, t);
    expect((await call<MaterialDetail>('GET', `/materials/${b.id}`, undefined, t)).material.status).toBe('active');
    // Ausgemustertes wird nicht geprüft
    await call('POST', `/materials/${b.id}/status`, { status: 'retired' }, t);
    await expect(call('POST', '/inspections', { materialId: b.id, typeId: visual.id }, t)).rejects.toThrow(/ausgemustert/);
  });
});
