import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LoginResult, Material, MaterialDetail, Meta, Person, Stocktake, StocktakeDetail, StocktakeScanResult } from '../shared/types';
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-inventur-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function prepare() {
  const t = (
    await call<LoginResult>('POST', '/setup', {
      orgName: 'Testorganisation',
      admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
    })
  ).token;
  const meta = await call<Meta>('GET', '/meta', undefined, t);
  const main = meta.locations.find((l) => l.name === 'Hauptlager')!;
  const shop = meta.locations.find((l) => l.name === 'Werkstatt')!;
  const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', body, t))[0]!;
  const m = {
    drill: await create({ name: 'Bohrmaschine', locationId: main.id }),
    saw: await create({ name: 'Stichsäge', locationId: main.id }),
    radio: await create({ name: 'Funkgerät', locationId: main.id }),
    gloves: await create({ name: 'Handschuhe', kind: 'bulk', quantity: 40, unit: 'Paar', locationId: main.id }),
    tape: await create({ name: 'Klebeband', kind: 'bulk', quantity: 12, unit: 'Rolle', locationId: main.id }),
    ladder: await create({ name: 'Leiter', locationId: shop.id }),
    old: await create({ name: 'Alter Helm', locationId: main.id, status: 'retired' }),
  };
  const person = await call<Person>('POST', '/persons', { firstName: 'Erika', lastName: 'Beispiel' }, t);
  await call('POST', '/issues', { personId: person.id, lines: [{ materialId: m.radio.id }, { materialId: m.gloves.id, quantity: 10 }] }, t);
  return { t, m, main, shop };
}

describe('Inventur', () => {
  it('erfasst per Scan, zählt Mengenartikel und schließt mit Übernahme ab', async () => {
    const { t, m, main } = await prepare();
    const started = await call<StocktakeDetail>('POST', '/stocktakes', { locationId: main.id }, t);
    const st = started.stocktake;
    expect(st.number).toBe('INV-0001');
    expect(st.locationName).toBe('Hauptlager');
    // Ausgemustertes und Material anderer Lagerorte gehört nicht dazu
    expect(started.items.map((i) => i.name).sort()).toEqual(['Bohrmaschine', 'Funkgerät', 'Handschuhe', 'Klebeband', 'Stichsäge']);
    expect(started.items.find((i) => i.name === 'Funkgerät')!.state).toBe('issued');
    expect(started.items.find((i) => i.name === 'Handschuhe')!.expectedQty).toBe(30);
    await expect(call('POST', '/stocktakes', { locationId: main.id }, t)).rejects.toThrow(/läuft bereits die Inventur INV-0001/);

    const scan = (code: string) => call<StocktakeScanResult>('POST', `/stocktakes/${st.id}/scan`, { code }, t);
    expect((await scan(`MB1.${m.drill.code}`)).result).toBe('found');
    expect((await scan(m.drill.number)).result).toBe('again');
    expect((await scan(`MB1.${m.radio.code}`)).message).toMatch(/ausgegeben an Erika Beispiel/);
    const ladder = await scan(`MB1.${m.ladder.code}`);
    expect(ladder.result).toBe('wrong-location');
    expect(ladder.message).toMatch(/Werkstatt/);
    expect((await scan(`MB1.${m.old.code}`)).result).toBe('retired');
    await expect(scan('UNBEKANNT-123')).rejects.toMatchObject({ status: 404 });

    const gloves = await scan(`MB1.${m.gloves.code}`);
    expect(gloves.result).toBe('count');
    await call('PUT', `/stocktakes/${st.id}/items/${gloves.item.id}`, { countedQty: 28 }, t);
    const tape = started.items.find((i) => i.name === 'Klebeband')!;
    await call('PUT', `/stocktakes/${st.id}/items/${tape.id}`, { countedQty: 12 }, t);
    await expect(call('PUT', `/stocktakes/${st.id}/items/${tape.id}`, { countedQty: -1 }, t)).rejects.toMatchObject({ status: 400 });

    const running = await call<StocktakeDetail>('GET', `/stocktakes/${st.id}`, undefined, t);
    expect(running.stocktake.summary).toMatchObject({ found: 1, open: 1, 'issued-found': 1, difference: 1, counted: 1, 'wrong-location': 1, retired: 1 });

    const closed = await call<StocktakeDetail>('POST', `/stocktakes/${st.id}/close`, { applyQuantities: true, applyLocations: true }, t);
    expect(closed.stocktake.status).toBe('closed');
    expect(closed.stocktake.summary.missing).toBe(1);
    expect(closed.items.find((i) => i.name === 'Stichsäge')!.state).toBe('missing');
    expect(closed.stocktake.result).toMatch(/^1 Bestand übernommen, 1 Material dem Lagerort „Hauptlager“ zugeordnet$/);
    // Handschuhe: 28 im Lager + 10 ausgegeben = 38
    const g = await call<MaterialDetail>('GET', `/materials/${m.gloves.id}`, undefined, t);
    expect(g.material.quantity).toBe(38);
    expect(g.movements[0]!.note).toBe('Inventur INV-0001: 40 → 38');
    const l = await call<MaterialDetail>('GET', `/materials/${m.ladder.id}`, undefined, t);
    expect(l.material.locationId).toBe(main.id);
    expect(l.material.lastSeenAt).not.toBeNull();
    expect((await call<MaterialDetail>('GET', `/materials/${m.saw.id}`, undefined, t)).material.lastSeenAt).toBeNull();

    // Abgeschlossen: keine Änderungen mehr, Stand bleibt eingefroren
    await expect(scan(`MB1.${m.saw.code}`)).rejects.toMatchObject({ status: 409 });
    await call('PUT', `/materials/${m.drill.id}`, { ...m.drill, name: 'Bohrhammer' }, t);
    const later = await call<StocktakeDetail>('GET', `/stocktakes/${st.id}`, undefined, t);
    expect(later.items.find((i) => i.materialId === m.drill.id)!.name).toBe('Bohrmaschine');
    const audit = await call<{ summary: string }[]>('GET', '/audit?limit=10', undefined, t);
    expect(audit.some((a) => a.summary.startsWith('Inventur INV-0001 abgeschlossen: 4 erfasst, 1 fehlt, 1 Mengenabweichung übernommen'))).toBe(true);
  });

  it('übernimmt auf Wunsch nichts, setzt Einträge zurück und lässt sich abbrechen', async () => {
    const { t, m } = await prepare();
    const st = (await call<StocktakeDetail>('POST', '/stocktakes', { locationId: null }, t)).stocktake;
    expect(st.locationName).toBe('');
    const ladder = await call<StocktakeScanResult>('POST', `/stocktakes/${st.id}/scan`, { materialId: m.ladder.id }, t);
    expect(ladder.result).toBe('found'); // alle Lagerorte: kein falscher Lagerort
    await call('PUT', `/stocktakes/${st.id}/items/${ladder.item.id}`, { countedQty: null }, t);
    expect((await call<StocktakeDetail>('GET', `/stocktakes/${st.id}`, undefined, t)).items.find((i) => i.id === ladder.item.id)!.state).toBe('open');

    const gloves = (await call<StocktakeDetail>('GET', `/stocktakes/${st.id}`, undefined, t)).items.find((i) => i.name === 'Handschuhe')!;
    await call('PUT', `/stocktakes/${st.id}/items/${gloves.id}`, { countedQty: 5 }, t);
    await call('POST', `/stocktakes/${st.id}/close`, { applyQuantities: false }, t);
    expect((await call<MaterialDetail>('GET', `/materials/${m.gloves.id}`, undefined, t)).material.quantity).toBe(40);

    const second = (await call<StocktakeDetail>('POST', '/stocktakes', {}, t)).stocktake;
    expect(second.number).toBe('INV-0002');
    await call('POST', `/stocktakes/${second.id}/cancel`, {}, t);
    const list = await call<Stocktake[]>('GET', '/stocktakes', undefined, t);
    expect(list.map((s) => s.number)).toEqual(['INV-0001']);
    expect((await call<Stocktake[]>('GET', '/stocktakes?all=1', undefined, t)).map((s) => s.status)).toContain('cancelled');
  });

  it('erlaubt Nur-Lesen-Benutzern nur das Ansehen', async () => {
    const { t, main } = await prepare();
    await call('POST', '/users', { username: 'leser', displayName: 'Leser', role: 'viewer', password: 'Lese-Passwort-1', mustChangePassword: false }, t);
    const viewer = (await call<LoginResult>('POST', '/auth/login', { username: 'leser', password: 'Lese-Passwort-1' })).token;
    await expect(call('POST', '/stocktakes', { locationId: main.id }, viewer)).rejects.toMatchObject({ status: 403 });
    const st = (await call<StocktakeDetail>('POST', '/stocktakes', { locationId: main.id }, t)).stocktake;
    expect((await call<StocktakeDetail>('GET', `/stocktakes/${st.id}`, undefined, viewer)).items.length).toBe(5);
    await expect(call('POST', `/stocktakes/${st.id}/close`, {}, viewer)).rejects.toMatchObject({ status: 403 });
  });
});

describe('Umstellung einer Datenbank aus Version 0.1.0', () => {
  it('sichert vorher und ergänzt die Inventur-Tabellen', async () => {
    await core.close();
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-alt-'));
    try {
      const db = openDatabase(path.join(old, DB_FILE));
      db.exec(MIGRATIONS[0]!);
      db.exec('PRAGMA user_version = 1');
      db.prepare(
        `INSERT INTO materials (seq, number, code, name, kind, quantity, unit, custom, created_at, updated_at)
         VALUES (1, 'M-0001', 'K7Q2F9XD3A', 'Altbestand', 'single', 1, 'Stück', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      ).run();
      db.close();
      core = Core.open({ dataDir: old, appVersion: 'test', scheduler: false });
      expect(schemaVersion(core.db)).toBe(MIGRATIONS.length);
      expect(fs.readdirSync(path.join(old, 'Sicherungen')).some((f) => f.includes('vor-update'))).toBe(true);
      const row = core.db.prepare('SELECT name, last_seen_at FROM materials').get() as { name: string; last_seen_at: string | null };
      expect(row).toEqual({ name: 'Altbestand', last_seen_at: null });
      await core.close();
    } finally {
      fs.rmSync(old, { recursive: true, force: true });
      core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
    }
  });
});
