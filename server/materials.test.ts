import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LABEL_PRESETS, labelValues } from '../shared/labelLayout';
import { addInterval, intervalLabel, materialIdent } from '../shared/materialInfo';
import type { AccessoryType, DashboardData, InspectionType, Issue, LoginResult, Material, MaterialDetail, MaterialInspection, Meta, OpenLine, Vehicle } from '../shared/types';
import { Core, DB_FILE } from './core';
import { MIGRATIONS, openDatabase, schemaVersion } from './db';
import { accessoryText } from './issues';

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

  it('kennzeichnet eine mehrfach vergebene Versorgungsnummer und zeigt dann die Materialnummer', async () => {
    const t = await setup();
    const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', body, t))[0]!;
    const a = await create({ name: 'Stirnlampe', supplyNumber: '6230-12-333-4444' });
    expect(a.identShared).toBe(false);
    const b = await create({ name: 'Stirnlampe', supplyNumber: '6230-12-333-4444' });
    // ein Gerät mit Seriennummer hat eine eigene Kennung und zählt nicht mit
    const sn = await create({ name: 'Stirnlampe', serialNumber: 'SL-1', supplyNumber: '6230-12-333-4444' });
    const list = await call<Material[]>('GET', '/materials?search=6230-12-333-4444', undefined, t);
    const byId = new Map(list.map((m) => [m.id, m]));
    expect([byId.get(a.id)?.identShared, byId.get(b.id)?.identShared, byId.get(sn.id)?.identShared]).toEqual([true, true, false]);
    const ctx = await call<Meta>('GET', '/meta', undefined, t);
    expect(labelValues(byId.get(b.id)!, ctx).kennung).toBe(`6230-12-333-4444 · ${b.number}`);
    expect(labelValues(sn, ctx).kennung).toBe('SL-1');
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

describe('Frequenzspeicher und neu unterschreiben', () => {
  async function radios(t: string) {
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    const cat = meta.categories[0]!;
    const fsp = meta.accessoryTypes[0]!;
    const create = async (sn: string) => (await call<Material[]>('POST', '/materials', { name: 'Handfunkgerät', serialNumber: sn, categoryId: cat.id }, t))[0]!;
    return { fsp, a: await create('FNR-1'), b: await create('FNR-2'), lamp: (await call<Material[]>('POST', '/materials', { name: 'Stirnlampe', supplyNumber: '6230-1' }, t))[0]! };
  }

  it('gibt FSP mit aus, ändert sie auf der Liste und zieht fehlende bei der Rücknahme am Gerät ab', async () => {
    const t = await setup();
    const { fsp, a, b, lamp } = await radios(t);
    await expect(
      call('POST', '/issues', { lines: [{ materialId: a.id, recipient: 'OFw Krüger', accessories: [{ typeId: fsp.id, qty: 4 }] }] }, t),
    ).rejects.toThrow(/höchstens 3 FSP/);
    await expect(call('POST', '/issues', { lines: [{ materialId: lamp.id, recipient: 'X', accessories: [{ typeId: fsp.id, qty: 1 }] }] }, t)).rejects.toThrow(
      /gehört nicht zur Kategorie/,
    );
    const issue = await call<Issue>(
      'POST',
      '/issues',
      {
        lines: [
          { materialId: a.id, recipient: 'OFw Krüger', accessories: [{ typeId: fsp.id, qty: 2 }] },
          { materialId: b.id, recipient: 'Gefr Wagner' },
        ],
      },
      t,
    );
    expect(issue.lines.map((l) => l.accessories.map((x) => [x.short, x.qty]))).toEqual([[['FSP', 2]], []]);
    // nachträglich: Zeile 2 bekommt 3 FSP
    const changed = await call<Issue>('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: issue.lines[1]!.id, accessories: [{ typeId: fsp.id, qty: 3 }] }] }, t);
    expect(changed.lines[1]!.accessories[0]).toMatchObject({ qty: 3, returned: 0 });
    // Rücknahme: Gerät a mit nur 1 von 2 FSP zurück → am Gerät fehlt einer, Kommentar
    await call('POST', '/returns', { items: [{ lineId: issue.lines[0]!.id, accessories: [{ typeId: fsp.id, qty: 1 }] }] }, t);
    const detail = await call<MaterialDetail>('GET', `/materials/${a.id}`, undefined, t);
    expect(detail.material.accessories).toEqual({ [fsp.id]: 2 });
    expect(detail.material.notes).toMatch(/Rücknahme A-\d{4}-\d{4} \(OFw Krüger\): 1 FSP fehlt/);
    expect(detail.movements[0]).toMatchObject({ type: 'return', note: '1 FSP fehlt', materialIdent: 'FNR-1' });
    // ohne Angabe gilt alles als zurück
    await call('POST', '/returns', { items: [{ lineId: issue.lines[1]!.id }] }, t);
    expect((await call<MaterialDetail>('GET', `/materials/${b.id}`, undefined, t)).material.accessories).toEqual({});
  });

  it('behält bei Teilrückgaben das schon zurückgegebene Zubehör', async () => {
    const t = await setup();
    const { fsp } = await radios(t);
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    const [pool] = await call<Material[]>('POST', '/materials', { name: 'Funkgerät Reserve', kind: 'bulk', quantity: 5, categoryId: meta.categories[0]!.id }, t);
    const issue = await call<Issue>('POST', '/issues', { lines: [{ materialId: pool!.id, quantity: 2, recipient: 'Uffz Teil', accessories: [{ typeId: fsp.id, qty: 4 }] }] }, t);
    const line = issue.lines[0]!;
    await call('POST', '/returns', { items: [{ lineId: line.id, quantity: 1, accessories: [{ typeId: fsp.id, qty: 2 }] }] }, t);
    let after = (await call<Issue>('GET', `/issues/${issue.id}`, undefined, t)).lines[0]!;
    expect(after.accessories[0]).toMatchObject({ qty: 4, returned: 2 });
    // weniger als zurückgegeben geht nicht, fehlende Angabe lässt das Zurückgegebene stehen
    await expect(call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: line.id, accessories: [{ typeId: fsp.id, qty: 0 }] }] }, t)).rejects.toThrow(/schon zurückgegeben/);
    await call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: line.id, accessories: [] }] }, t);
    after = (await call<Issue>('GET', `/issues/${issue.id}`, undefined, t)).lines[0]!;
    expect(after.accessories[0]).toMatchObject({ qty: 4, returned: 2 });
  });

  it('übernimmt gewählte Zeilen in eine neue Liste, die übrigen bleiben offen', async () => {
    const t = await setup();
    const { fsp, a, b, lamp } = await radios(t);
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    expect([meta.settings.issueDueWeeks, meta.settings.dueReminderDays]).toEqual([6, 7]);
    const old = await call<Issue>(
      'POST',
      '/issues',
      {
        unitName: '2./Beispielbataillon 1',
        purpose: 'Übung',
        dueAt: '2020-01-10',
        lines: [
          { materialId: a.id, recipient: 'OFw Krüger', accessories: [{ typeId: fsp.id, qty: 3 }] },
          { materialId: b.id, recipient: 'Gefr Wagner' },
          { materialId: lamp.id, recipient: 'Gefr Wagner' },
        ],
      },
      t,
    );
    // Erinnerung: überfällige Liste in Übersicht, Status und Filter
    let dash = await call<DashboardData>('GET', '/dashboard', undefined, t);
    expect(dash.due.map((d) => [d.number, d.overdue, d.openLines])).toEqual([[old.number, true, 3]]);
    expect((await call<{ due: { soon: number; overdue: number } }>('GET', '/status', undefined, t)).due).toEqual({ soon: 0, overdue: 1 });
    expect((await call<Issue[]>('GET', '/issues?due=1', undefined, t)).map((i) => i.number)).toEqual([old.number]);

    await expect(call('POST', `/issues/${old.id}/renew`, { lineIds: [] }, t)).rejects.toThrow(/mindestens eine Zeile/);
    const renewed = await call<Issue>('POST', `/issues/${old.id}/renew`, { lineIds: [old.lines[0]!.id, old.lines[1]!.id] }, t);
    expect(renewed).toMatchObject({ kind: 'issue', renewedFrom: old.id, renewedFromNumber: old.number, unitName: '2./Beispielbataillon 1', purpose: 'Übung' });
    expect(renewed.number).not.toBe(old.number);
    expect(renewed.dueAt! > renewed.issuedAt.slice(0, 10)).toBe(true);
    expect(renewed.lines.map((l) => [l.recipient, l.sheetNumber, accessoryText(l.accessories)])).toEqual([
      ['OFw Krüger', 'FNR-1', '3 FSP'],
      ['Gefr Wagner', 'FNR-2', ''],
    ]);
    const after = await call<Issue>('GET', `/issues/${old.id}`, undefined, t);
    expect(after.lines.map((l) => [l.transferredNumber, l.returnedQty])).toEqual([
      [renewed.number, 1],
      [renewed.number, 1],
      ['', 0],
    ]);
    expect(after.closedAt).toBeNull(); // Stirnlampe noch offen
    // Material bleibt ausgegeben, jetzt auf der neuen Liste
    const radio = await call<MaterialDetail>('GET', `/materials/${a.id}`, undefined, t);
    expect(radio.material.issuedQty).toBe(1);
    expect(radio.openLines.map((l) => l.issueNumber)).toEqual([renewed.number]);
    expect(radio.movements[0]).toMatchObject({ type: 'renew', issueNumber: renewed.number, note: `aus ${old.number} mit 3 FSP` });
    // übertragene Zeilen lassen sich nicht noch einmal übernehmen; Leihen werden nicht neu unterschrieben
    await expect(call('POST', `/issues/${old.id}/renew`, { lineIds: [old.lines[0]!.id] }, t)).rejects.toThrow(/nicht mehr offen/);
    dash = await call<DashboardData>('GET', '/dashboard', undefined, t);
    expect(dash.due.map((d) => [d.number, d.openLines])).toEqual([[old.number, 1]]);
    await call('POST', `/issues/${old.id}/renew`, { lineIds: [old.lines[2]!.id], dueAt: '2026-12-08' }, t);
    expect((await call<Issue>('GET', `/issues/${old.id}`, undefined, t)).closedAt).not.toBeNull();
  });

  it('fasst mehrere Listen zu einer neuen Liste zusammen', async () => {
    const t = await setup();
    const { fsp, a, b, lamp } = await radios(t);
    const first = await call<Issue>(
      'POST',
      '/issues',
      { unitName: '1./Beispielbataillon 1', lines: [{ materialId: a.id, recipient: 'OFw Krüger', accessories: [{ typeId: fsp.id, qty: 2 }] }, { materialId: lamp.id, recipient: 'OFw Krüger' }] },
      t,
    );
    const second = await call<Issue>('POST', '/issues', { unitName: '2./Beispielbataillon 1', lines: [{ materialId: b.id, recipient: 'Gefr Wagner' }] }, t);
    const loan = await call<Issue>('POST', '/issues', { kind: 'loan', dueAt: '2030-01-01', lines: [{ materialId: (await call<Material[]>('POST', '/materials', { name: 'Fernglas', serialNumber: 'FG-1' }, t))[0]!.id, recipient: 'Herr Test' }] }, t);
    // Leihen nicht; Zeilen nur aus den genannten Listen
    await expect(call('POST', '/issues/renew', { lineIds: [loan.lines[0]!.id] }, t)).rejects.toThrow(/Nur Materialausgabelisten/);
    await expect(call('POST', '/issues/renew', { issueIds: [first.id], lineIds: [second.lines[0]!.id] }, t)).rejects.toThrow(/nicht gefunden/);

    const merged = await call<Issue>(
      'POST',
      '/issues/renew',
      { issueIds: [second.id, first.id], lineIds: [second.lines[0]!.id, first.lines[0]!.id] },
      t,
    );
    expect(merged).toMatchObject({ renewedFrom: second.id, unitName: '2./Beispielbataillon 1' });
    expect(merged.renewedFromAll.map((i) => i.number)).toEqual([first.number, second.number]);
    expect(merged.lines.map((l) => [l.sheetNumber, l.recipient, accessoryText(l.accessories)])).toEqual([
      ['FNR-2', 'Gefr Wagner', ''],
      ['FNR-1', 'OFw Krüger', '2 FSP'],
    ]);
    // zweite Liste vollständig übernommen, in der ersten bleibt die Stirnlampe offen
    expect((await call<Issue>('GET', `/issues/${second.id}`, undefined, t)).closedAt).not.toBeNull();
    const rest = await call<Issue>('GET', `/issues/${first.id}`, undefined, t);
    expect(rest.closedAt).toBeNull();
    expect(rest.lines.map((l) => l.transferredNumber)).toEqual([merged.number, '']);
    expect((await call<MaterialDetail>('GET', `/materials/${a.id}`, undefined, t)).movements[0]).toMatchObject({ type: 'renew', note: `aus ${first.number} mit 2 FSP` });
  });

  it('zeigt offenes Material je Empfänger über alle Listen und Leihen', async () => {
    const t = await setup();
    const { fsp, a, b, lamp } = await radios(t);
    await call<Issue>('POST', '/issues', { dueAt: '2020-01-01', lines: [{ materialId: a.id, recipient: 'OFw Krüger', accessories: [{ typeId: fsp.id, qty: 1 }] }, { materialId: b.id, recipient: 'Gefr Wagner' }] }, t);
    const loan = await call<Issue>('POST', '/issues', { kind: 'loan', dueAt: '2099-01-01', lines: [{ materialId: lamp.id, recipient: ' ofw krüger ' }] }, t);
    expect(await call('GET', '/recipients/open', undefined, t)).toEqual([
      { recipient: 'Gefr Wagner', lines: 1, issues: 1, overdue: 1 },
      { recipient: expect.stringMatching(/krüger/i), lines: 2, issues: 2, overdue: 1 },
    ]);
    const open = await call<OpenLine[]>('GET', `/open-lines?recipient=${encodeURIComponent('OFW KRÜGER')}`, undefined, t);
    expect(open.map((l) => [l.sheetNumber, l.issueKind])).toEqual([
      ['FNR-1', 'issue'],
      ['6230-1', 'loan'],
    ]);
    await call('POST', '/returns', { items: [{ lineId: loan.lines[0]!.id }] }, t);
    expect((await call<OpenLine[]>('GET', '/open-lines?recipient=OFw%20Kr%C3%BCger', undefined, t)).length).toBe(1);
  });

  it('kennt Sätze (SE) neben Einzelstücken (EA) und druckt die Einheit auf die Liste', async () => {
    const t = await setup();
    const [set] = await call<Material[]>('POST', '/materials', { name: 'Werkzeugsatz Kfz', kind: 'single', unit: 'Satz', supplyNumber: '5180-12-345-6789' }, t);
    expect(set).toMatchObject({ kind: 'single', unit: 'SE', quantity: 1 });
    // Einzelstücke haben nur EA oder SE
    const [single] = await call<Material[]>('POST', '/materials', { name: 'Funkgerät', unit: 'Paar', serialNumber: 'FNR-9' }, t);
    expect(single!.unit).toBe('EA');
    const issue = await call<Issue>('POST', '/issues', { lines: [{ materialId: set!.id, recipient: 'Uffz Test' }] }, t);
    expect(issue.lines[0]).toMatchObject({ unit: 'SE', quantity: 1 });
  });
});
