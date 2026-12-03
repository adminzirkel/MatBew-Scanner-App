import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LABEL_PRESETS, labelValues } from '../shared/labelLayout';
import { addInterval, intervalLabel, materialIdent } from '../shared/materialInfo';
import type { AccessoryType, InspectionType, LoginResult, Material, MaterialDetail, MaterialInspection, Meta, Vehicle } from '../shared/types';
import { Core, DB_FILE } from './core';
import { MIGRATIONS, openDatabase, schemaVersion } from './db';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res = await core.handle({ method, path: p, body, token, client: 'test' });
  if (res.status !== 200) throw Object.assign(new Error((res.body as { error: string }).error), { status: res.status });
  return res.body as T;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-material-'));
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

describe('Fristen', () => {
  it('rechnet Wochen und Monate auf, Monatsende wird nicht überschritten', () => {
    expect(addInterval('2026-01-31', 1, 'months')).toBe('2026-02-28');
    expect(addInterval('2028-01-31', 1, 'months')).toBe('2028-02-29');
    expect(addInterval('2026-11-15', 3, 'months')).toBe('2027-02-15');
    expect(addInterval('2026-12-03', 6, 'weeks')).toBe('2027-01-14');
    expect(intervalLabel(1, 'weeks')).toBe('1 Woche');
    expect(intervalLabel(24, 'months')).toBe('24 Monate');
  });
});

describe('Stammdaten für Funkgeräte', () => {
  it('legt nur die Kategorie Funkgerät mit drei Frequenzspeichern an', async () => {
    const t = await setup();
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    expect(meta.categories.map((c) => c.name)).toEqual(['Funkgerät']);
    expect(meta.accessoryTypes).toEqual([
      { id: expect.any(Number), categoryId: meta.categories[0]!.id, name: 'Frequenzspeicher', short: 'FSP', defaultQty: 3 },
    ]);
    expect(meta.inspectionTypes).toEqual([]);
    // eigene Kategorien bleiben möglich
    await call('POST', '/categories', { name: 'Nachtsicht', color: '#16a34a' }, t);
    expect((await call<Meta>('GET', '/meta', undefined, t)).categories).toHaveLength(2);
  });

  it('verwaltet Fahrzeuge, Prüfarten und Zubehör', async () => {
    const t = await setup();
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    const radio = meta.categories[0]!;
    const v = await call<Vehicle>('POST', '/vehicles', { name: 'Y-123 456', note: 'Wolf' }, t);
    await expect(call('POST', '/vehicles', { name: 'y-123 456' }, t)).rejects.toMatchObject({ status: 409 });
    expect((await call<Vehicle>('PUT', `/vehicles/${v.id}`, { name: 'Y-123 457' }, t)).name).toBe('Y-123 457');

    const visual = await call<InspectionType>('POST', '/inspection-types', { name: 'Sichtprüfung', intervalValue: 6, intervalUnit: 'months', categoryIds: [radio.id, 999] }, t);
    expect(visual).toMatchObject({ intervalValue: 6, intervalUnit: 'months', categoryIds: [radio.id] });
    await expect(call('POST', '/inspection-types', { name: 'Kaputt', intervalValue: 0, intervalUnit: 'weeks' }, t)).rejects.toMatchObject({ status: 400 });
    await expect(call('POST', '/inspection-types', { name: 'Kaputt', intervalValue: 2, intervalUnit: 'tage' }, t)).rejects.toMatchObject({ status: 400 });

    const acc = await call<AccessoryType>('POST', '/accessory-types', { categoryId: radio.id, name: 'Akku', short: 'Akku', defaultQty: 2 }, t);
    await expect(call('POST', '/accessory-types', { categoryId: radio.id, name: 'Noch ein FSP', short: 'FSP', defaultQty: 1 }, t)).rejects.toMatchObject({
      status: 409,
    });
    await call('DELETE', `/accessory-types/${acc.id}`, undefined, t);
    await call('DELETE', `/vehicles/${v.id}`, undefined, t);
    const after = await call<Meta>('GET', '/meta', undefined, t);
    expect([after.vehicles.length, after.accessoryTypes.length, after.inspectionTypes.length]).toEqual([0, 1, 1]);
  });
});

describe('Material mit Fahrzeug, Prüfungen und Zubehör', () => {
  it('übernimmt Prüfungen der Kategorie, rechnet Fristen und vermerkt durchgeführte Prüfungen', async () => {
    const t = await setup();
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    const radio = meta.categories[0]!;
    const fsp = meta.accessoryTypes[0]!;
    const vehicle = await call<Vehicle>('POST', '/vehicles', { name: 'Y-123 456' }, t);
    const visual = await call<InspectionType>('POST', '/inspection-types', { name: 'Sichtprüfung', intervalValue: 6, intervalUnit: 'months', categoryIds: [radio.id] }, t);
    const elec = await call<InspectionType>('POST', '/inspection-types', { name: 'E-Prüfung', intervalValue: 2, intervalUnit: 'weeks' }, t);

    // ohne Angabe: Prüfungen der Kategorie (noch ohne Termin), Einheit EA
    const [m] = await call<Material[]>('POST', '/materials', { name: 'Handfunkgerät', serialNumber: 'FNR-4711', categoryId: radio.id, vehicleId: vehicle.id }, t);
    expect(m).toMatchObject({ unit: 'EA', vehicleId: vehicle.id, accessories: {}, inspectionDue: null });
    let detail = await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t);
    expect(detail.inspections.map((i) => [i.name, i.nextDue])).toEqual([['Sichtprüfung', null]]);

    // mehrere Prüfungen mit eigener Frist; ohne „nächste“ wird aus „zuletzt“ gerechnet
    const updated = await call<Material>(
      'PUT',
      `/materials/${m!.id}`,
      {
        ...m,
        accessories: { [fsp.id]: 2 },
        inspections: [
          { typeId: visual.id, lastDone: '2026-01-31', nextDue: null },
          { typeId: elec.id, lastDone: null, nextDue: '2026-12-20' },
        ],
      },
      t,
    );
    expect(updated).toMatchObject({ accessories: { [fsp.id]: 2 }, inspectionDue: '2026-07-31' });
    detail = await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t);
    expect(detail.inspections.map((i) => [i.name, i.lastDone, i.nextDue])).toEqual([
      ['Sichtprüfung', '2026-01-31', '2026-07-31'],
      ['E-Prüfung', null, '2026-12-20'],
    ]);

    // ohne „inspections“ bleiben die Prüfungen beim Ändern erhalten
    const { inspections: _unused, ...withoutInspections } = { ...updated, inspections: undefined };
    await call('PUT', `/materials/${m!.id}`, { ...withoutInspections, name: 'Handfunkgerät HFG' }, t);
    expect((await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t)).inspections).toHaveLength(2);

    // Prüfung durchgeführt: nächste Prüfung aus der Frist, Eintrag im Verlauf
    const after = await call<MaterialInspection[]>('POST', `/materials/${m!.id}/inspections/${visual.id}/done`, { date: '2026-12-03', note: 'ohne Befund' }, t);
    expect(after.find((i) => i.typeId === visual.id)).toMatchObject({ lastDone: '2026-12-03', nextDue: '2027-06-03' });
    await expect(call('POST', `/materials/${m!.id}/inspections/${elec.id}/done`, { date: '2026-12-03', nextDue: '2026-12-01' }, t)).rejects.toThrow(/nach dem Prüfdatum/);
    detail = await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t);
    expect(detail.material.inspectionDue).toBe('2026-12-20');
    expect(detail.movements[0]).toMatchObject({ type: 'inspection', note: 'Sichtprüfung am 03.12.2026 (Frist 6 Monate, nächste 03.06.2027) – ohne Befund' });

    // Zubehör nur für Zubehörarten der Kategorie; Prüfart löschen entfernt die Prüfung am Material
    await expect(call('PUT', `/materials/${m!.id}`, { ...detail.material, accessories: { [fsp.id]: 100 } }, t)).rejects.toMatchObject({ status: 400 });
    const moved = await call<Material>('PUT', `/materials/${m!.id}`, { ...detail.material, categoryId: null }, t);
    expect(moved.accessories).toEqual({});
    await call('DELETE', `/inspection-types/${elec.id}`, undefined, t);
    expect((await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t)).material.inspectionDue).toBe('2027-06-03');

    // Fahrzeug löschen: Material bleibt, ohne Fahrzeug; Filter nach Fahrzeug
    expect(await call<Material[]>('GET', `/materials?vehicle=${vehicle.id}`, undefined, t)).toHaveLength(1);
    await call('DELETE', `/vehicles/${vehicle.id}`, undefined, t);
    expect((await call<MaterialDetail>('GET', `/materials/${m!.id}`, undefined, t)).material.vehicleId).toBeNull();
  });

  it('beschriftet Etiketten mit Seriennummer, sonst Versorgungsnummer', async () => {
    const t = await setup();
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    const vehicle = await call<Vehicle>('POST', '/vehicles', { name: 'Y-123 456' }, t);
    const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', body, t))[0]!;
    const sn = await create({ name: 'Handfunkgerät', serialNumber: 'FNR-4711', supplyNumber: '5820-12-111-2222', categoryId: meta.categories[0]!.id, vehicleId: vehicle.id });
    const vnr = await create({ name: 'Stirnlampe', supplyNumber: '6230-12-333-4444' });
    const none = await create({ name: 'Kiste' });
    expect([materialIdent(sn), materialIdent(vnr), materialIdent(none)]).toEqual(['FNR-4711', '6230-12-333-4444', none.number]);
    const ctx = { ...(await call<Meta>('GET', '/meta', undefined, t)) };
    const values = labelValues(sn, ctx);
    expect([values.kennung, values.fahrzeug, values.zubehoer]).toEqual(['FNR-4711', 'Y-123 456', '3 FSP']);
    // Vorlagen zeigen die Kennung statt der Materialnummer
    for (const preset of LABEL_PRESETS) {
      const texts = preset.create().elements.flatMap((e) => (e.type === 'text' ? [e.text] : []));
      expect(texts.some((x) => x.includes('{kennung}'))).toBe(true);
      expect(texts.some((x) => x.includes('{nummer}'))).toBe(false);
    }
  });
});

describe('Umstellung einer Datenbank aus Version 0.4', () => {
  it('reduziert Kategorien, übernimmt Prüftermine, stellt auf EA und Kennung um', async () => {
    await core.close();
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-alt-'));
    try {
      const db = openDatabase(path.join(old, DB_FILE));
      for (const m of MIGRATIONS.slice(0, 5)) db.exec(m);
      db.exec('PRAGMA user_version = 5');
      db.exec(`
        INSERT INTO categories (id, name, color) VALUES (1, 'Werkzeug', '#ea580c'), (2, 'Funk & Kommunikation', '#7c3aed'), (3, 'Schutzausrüstung', '#16a34a'), (4, 'Optik', '#000000');
        INSERT INTO materials (id, seq, number, code, name, kind, quantity, unit, category_id, inspection_due, custom, created_at, updated_at)
          VALUES (1, 1, 'M-00001', 'K7Q2F9XD3A', 'Funkgerät', 'single', 1, 'Stück', 2, '2027-03-01', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO materials (id, seq, number, code, name, kind, quantity, unit, category_id, custom, created_at, updated_at)
          VALUES (2, 2, 'M-00002', 'P3W8M2KD7B', 'Helm', 'single', 1, 'Stück', 3, '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO label_layouts (name, width_mm, height_mm, elements, is_default, updated_at)
          VALUES ('Standard', 50, 25, '[{"id":"a","type":"text","text":"{nummer}","x":0,"y":0,"w":20,"h":5}]', 1, '2026-01-01T00:00:00Z');
      `);
      db.close();
      core = Core.open({ dataDir: old, appVersion: 'test', scheduler: false });
      expect(schemaVersion(core.db)).toBe(MIGRATIONS.length);
      // unbenutzte Standardkategorien weg, benutzte bleiben, eigene bleiben, „Funk & Kommunikation“ heißt jetzt „Funkgerät“
      expect(core.db.prepare('SELECT id, name FROM categories ORDER BY id').all()).toEqual([
        { id: 2, name: 'Funkgerät' },
        { id: 3, name: 'Schutzausrüstung' },
        { id: 4, name: 'Optik' },
      ]);
      expect(core.db.prepare('SELECT category_id, short, default_qty FROM accessory_types').all()).toEqual([{ category_id: 2, short: 'FSP', default_qty: 3 }]);
      expect(core.db.prepare('SELECT material_id, next_due FROM material_inspections').all()).toEqual([{ material_id: 1, next_due: '2027-03-01' }]);
      expect(core.db.prepare('SELECT name, interval_value, interval_unit FROM inspection_types').all()).toEqual([
        { name: 'Prüfung', interval_value: 12, interval_unit: 'months' },
      ]);
      expect(core.db.prepare('SELECT DISTINCT unit FROM materials').all()).toEqual([{ unit: 'EA' }]);
      expect((core.db.prepare('SELECT elements FROM label_layouts').get() as { elements: string }).elements).toContain('"text":"{kennung}"');
      expect(core.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      await core.close();
      fs.rmSync(old, { recursive: true, force: true });
      core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
    }
  });
});
