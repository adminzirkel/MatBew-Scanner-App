import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImportCheckResult, ImportResult } from '../shared/importSpec';
import type { LoginResult, Material, Meta, Person } from '../shared/types';
import { Core } from './core';
import { normalizeNumberDe, parseDateDe } from './importer';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res = await core.handle({
    method,
    path: p,
    body,
    token,
    client: 'test',
  });
  if (res.status !== 200)
    throw Object.assign(new Error((res.body as { error: string }).error), {
      status: res.status,
    });
  return res.body as T;
}

async function setup(): Promise<string> {
  const r = await call<LoginResult>('POST', '/setup', {
    orgName: 'Testorganisation',
    admin: {
      username: 'admin',
      displayName: 'Admin Test',
      password: 'Test-Passwort-123',
    },
  });
  return r.token;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-import-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Umwandlung deutscher Formate', () => {
  it('liest Datumsangaben', () => {
    expect(parseDateDe('15.03.2024', 'X')).toBe('2024-03-15');
    expect(parseDateDe('1.3.24', 'X')).toBe('2024-03-01');
    expect(parseDateDe('2024-03-15', 'X')).toBe('2024-03-15');
    expect(parseDateDe('', 'X')).toBeNull();
    expect(() => parseDateDe('31.02.2024', 'Kaufdatum')).toThrow(/gibt es nicht/);
    expect(() => parseDateDe('März 2024', 'Kaufdatum')).toThrow(/kein Datum/);
  });

  it('liest Zahlen und Beträge', () => {
    expect(normalizeNumberDe('1.234,56 €')).toBe('1234.56');
    expect(normalizeNumberDe('149,90')).toBe('149.90');
    expect(normalizeNumberDe('1.500')).toBe('1500');
    expect(normalizeNumberDe('12.5')).toBe('12.5');
    expect(normalizeNumberDe('')).toBe('');
  });
});

describe('CSV-Import', () => {
  const rows = [
    {
      name: 'Akkuschrauber',
      serialNumber: 'SN-1',
      category: 'Messtechnik',
      location: 'Außenlager',
      purchaseDate: '15.03.2024',
      price: '149,90',
      status: 'Einsatzbereit',
    },
    {
      name: 'Kabelbinder',
      quantity: '250',
      unit: 'Stück',
      consumable: 'ja',
      minQuantity: '50',
    },
    { name: 'Akkuschrauber (doppelt)', serialNumber: 'sn-1' },
    { name: '', serialNumber: 'SN-2' },
    { name: 'Leiter', purchaseDate: '32.01.2024' },
  ];

  it('prüft, ohne etwas zu ändern, und importiert ganz oder gar nicht', async () => {
    const t = await setup();
    const revision = core.revision;
    const check = await call<ImportCheckResult>('POST', '/import/materials/check', { rows, createMissing: true }, t);
    expect(core.revision).toBe(revision);
    expect([check.ok, check.duplicates, check.errors]).toEqual([2, 1, 2]);
    expect(check.missingCategories).toEqual(['Messtechnik']);
    expect(check.missingLocations).toEqual(['Außenlager']);
    expect(check.rows.map((r) => r.status)).toEqual(['ok', 'ok', 'duplicate', 'error', 'error']);
    expect(check.rows[3]!.message).toMatch(/Bezeichnung/);
    expect(check.rows[4]!.line).toBe(6);
    expect(await call<Material[]>('GET', '/materials', undefined, t)).toHaveLength(0);

    const result = await call<ImportResult>('POST', '/import/materials', { rows, createMissing: true }, t);
    expect(result.createdIds).toHaveLength(2);
    expect(result.createdCategories).toEqual(['Messtechnik']);
    expect(result.backedUp).toBe(true);
    const list = await call<Material[]>('GET', '/materials', undefined, t);
    const drill = list.find((m) => m.name === 'Akkuschrauber')!;
    const ties = list.find((m) => m.name === 'Kabelbinder')!;
    expect(drill).toMatchObject({
      kind: 'single',
      serialNumber: 'SN-1',
      purchaseDate: '2024-03-15',
      price: 149.9,
      status: 'active',
    });
    expect(ties).toMatchObject({
      kind: 'bulk',
      quantity: 250,
      consumable: true,
      minQuantity: 50,
    });
    expect(new Set(list.map((m) => m.code)).size).toBe(2);
    const meta = await call<Meta>('GET', '/meta', undefined, t);
    expect(drill.categoryId).toBe(meta.categories.find((c) => c.name === 'Messtechnik')!.id);
    expect(drill.locationId).toBe(meta.locations.find((l) => l.name === 'Außenlager')!.id);
    // Vor dem Import wurde gesichert
    expect(fs.readdirSync(path.join(dir, 'Sicherungen')).some((f) => f.includes('vor-import'))).toBe(true);

    // Zweiter Import derselben Datei: alles Dubletten
    const again = await call<ImportCheckResult>('POST', '/import/materials/check', { rows, createMissing: true }, t);
    expect(again.ok).toBe(1);
    expect(again.rows[1]!.status).toBe('ok'); // Mengenartikel ohne Seriennummer wird nicht als Dublette erkannt
    expect(again.rows[0]!.message).toMatch(/Seriennummer gibt es schon/);
  });

  it('legt fehlende Kategorien nur für Administratoren an', async () => {
    const admin = await setup();
    await call(
      'POST',
      '/users',
      {
        username: 'lager',
        displayName: 'Lager',
        role: 'staff',
        password: 'Lager-Passwort-1',
        mustChangePassword: false,
      },
      admin,
    );
    const staff = (
      await call<LoginResult>('POST', '/auth/login', {
        username: 'lager',
        password: 'Lager-Passwort-1',
      })
    ).token;
    const check = await call<ImportCheckResult>('POST', '/import/materials/check', { rows: [rows[0]], createMissing: true }, staff);
    expect(check.errors).toBe(1);
    expect(check.rows[0]!.message).toMatch(/Kategorie „Messtechnik“ gibt es noch nicht/);
    // Groß-/Kleinschreibung egal, wenn es die Kategorie gibt
    await call('POST', '/categories', { name: 'MESSTECHNIK', color: '#2563eb' }, admin);
    await call('POST', '/locations', { name: 'außenlager' }, admin);
    expect((await call<ImportCheckResult>('POST', '/import/materials/check', { rows: [rows[0]] }, staff)).ok).toBe(1);
  });

  it('prüft beim Import erneut, überspringt fehlerhafte Zeilen und lehnt ungültige Anfragen ab', async () => {
    const t = await setup();
    const bad = [{ name: 'Gut' }, { name: 'x'.repeat(201) }];
    const r = await call<ImportResult>('POST', '/import/materials', { rows: bad }, t);
    expect(r.createdIds).toHaveLength(1);
    expect(r.errors).toBe(1);
    await expect(call('POST', '/import/materials', { rows: 'kaputt' }, t)).rejects.toMatchObject({ status: 400 });
    await expect(call('POST', '/import/materials', { rows: Array.from({ length: 5001 }, () => ({ name: 'a' })) }, t)).rejects.toThrow(
      /Höchstens 5000/,
    );
    expect(await call<Material[]>('GET', '/materials', undefined, t)).toHaveLength(1);
  });

  it('importiert Personen und erkennt Dubletten', async () => {
    const t = await setup();
    await call('POST', '/persons', { firstName: 'Erika', lastName: 'Beispiel', unit: 'Logistik' }, t);
    const persons = [
      { lastName: 'Mustermann, Max', unit: 'Werkstatt', personnelNo: 'P-1' },
      { firstName: 'Erika', lastName: 'beispiel', unit: 'logistik' },
      { firstName: 'Moritz', lastName: 'Muster', personnelNo: 'p-1' },
      { firstName: 'Ohne', lastName: '' },
      { firstName: 'Anna', lastName: 'Probe', badge: 'A-7' },
    ];
    const check = await call<ImportCheckResult>('POST', '/import/persons/check', { rows: persons }, t);
    expect(check.rows.map((r) => r.status)).toEqual(['ok', 'duplicate', 'duplicate', 'error', 'ok']);
    const result = await call<ImportResult>('POST', '/import/persons', { rows: persons }, t);
    expect(result.createdIds).toHaveLength(2);
    const list = await call<Person[]>('GET', '/persons', undefined, t);
    expect(list.find((p) => p.lastName === 'Mustermann')).toMatchObject({
      firstName: 'Max',
      unit: 'Werkstatt',
      personnelNo: 'P-1',
    });
    const exported = await call<{ content: string }>('GET', '/export/persons', undefined, t);
    expect(exported.content).toContain('Mustermann');
    const audit = await call<{ summary: string }[]>('GET', '/audit?limit=5', undefined, t);
    expect(audit.some((a) => a.summary === 'CSV-Import: 2 Personen angelegt, 3 Zeilen übersprungen')).toBe(true);
  });
});
