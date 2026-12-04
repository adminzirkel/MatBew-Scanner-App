import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Issue, LoginResult, Material, MaterialDetail, OpenLine, ScanLookup } from '../shared/types';
import { Core, DB_FILE } from './core';
import { MIGRATIONS, openDatabase, schemaVersion } from './db';
import { todayIso } from './issues';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res = await core.handle({ method, path: p, body, token, client: 'test' });
  if (res.status !== 200) throw Object.assign(new Error((res.body as { error: string }).error), { status: res.status });
  return res.body as T;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-liste-'));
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
  const create = async (body: Record<string, unknown>) => (await call<Material[]>('POST', '/materials', body, t))[0]!;
  return {
    t,
    radio: await create({ name: 'Funkgerät SEM 52', serialNumber: 'FNR-4711', supplyNumber: '5820-12-111-2222' }),
    lamp: await create({ name: 'Stirnlampe', supplyNumber: '6230-12-333-4444' }),
    vest: await create({ name: 'Warnweste', kind: 'bulk', quantity: 20, supplyNumber: '8415-12-555-6666' }),
    battery: await create({ name: 'Batterie AA', kind: 'bulk', quantity: 50, consumable: true }),
  };
}

describe('Ausgabeliste mit Empfänger je Zeile', () => {
  it('legt eine Liste mit mehreren Empfängern an und belegt die Spalten vor', async () => {
    const { t, radio, lamp, vest } = await prepare();
    const issue = await call<Issue>(
      'POST',
      '/issues',
      {
        unitName: '2./Versorgungsbataillon 7',
        lines: [
          { materialId: radio.id, recipient: 'OFw Krüger' },
          { materialId: lamp.id, recipient: 'HptGefr Becker' },
          { materialId: vest.id, quantity: 2, recipient: 'OFw Krüger' },
          { materialId: vest.id, quantity: 3, recipient: 'Gefr Wagner', sheetName: 'Warnweste gelb' },
        ],
      },
      t,
    );
    expect(issue.unitName).toBe('2./Versorgungsbataillon 7');
    expect(issue.recipients).toBe('OFw Krüger, HptGefr Becker, Gefr Wagner');
    expect(issue.lines.map((l) => [l.quantity, l.sheetName, l.sheetNumber, l.recipient])).toEqual([
      [1, 'Funkgerät SEM 52', 'FNR-4711', 'OFw Krüger'], // Seriennummer vor Versorgungsnummer
      [1, 'Stirnlampe', '6230-12-333-4444', 'HptGefr Becker'],
      [2, 'Warnweste', '8415-12-555-6666', 'OFw Krüger'],
      [3, 'Warnweste gelb', '8415-12-555-6666', 'Gefr Wagner'],
    ]);
    expect(issue.lines.every((l) => l.sheetDate === todayIso())).toBe(true);
    expect((await call<MaterialDetail>('GET', `/materials/${vest.id}`, undefined, t)).material.issuedQty).toBe(5);

    // Ein Einzelstück nur einmal, Mengen über alle Zeilen
    await expect(
      call('POST', '/issues', { lines: [{ materialId: lamp.id }, { materialId: lamp.id }] }, t),
    ).rejects.toThrow(/bereits ausgegeben|nur einmal/);
    await expect(
      call('POST', '/issues', { lines: [{ materialId: vest.id, quantity: 10 }, { materialId: vest.id, quantity: 6 }] }, t),
    ).rejects.toThrow(/nur 15/);

    // Ohne Empfänger: Zeile bleibt für Handeintrag leer
    const blank = await call<Issue>('POST', '/issues', { lines: [{ materialId: vest.id, quantity: 1 }] }, t);
    expect(blank.recipients).toBe('');

    const movements = await call<{ recipient: string; type: string }[]>('GET', '/movements', undefined, t);
    expect(movements.filter((m) => m.type === 'issue').map((m) => m.recipient)).toContain('HptGefr Becker');
  });

  it('übernimmt eine Eingabe für mehrere Zeilen und korrigiert Texte und Mengen', async () => {
    const { t, radio, lamp, vest, battery } = await prepare();
    const issue = await call<Issue>(
      'POST',
      '/issues',
      {
        lines: [
          { materialId: radio.id, recipient: 'OFw Krüger' },
          { materialId: lamp.id },
          { materialId: vest.id, quantity: 2 },
          { materialId: battery.id, quantity: 4 },
        ],
      },
      t,
    );
    const [l1, l2, l3, l4] = issue.lines;
    // „Herunterziehen“: Empfänger der ersten Zeile auf die folgenden übernehmen
    const filled = await call<Issue>(
      'PUT',
      `/issues/${issue.id}/lines`,
      { lines: [l2, l3, l4].map((l) => ({ id: l!.id, recipient: 'OFw Krüger' })) },
      t,
    );
    expect(filled.lines.map((l) => l.recipient)).toEqual(['OFw Krüger', 'OFw Krüger', 'OFw Krüger', 'OFw Krüger']);
    expect(filled.recipients).toBe('OFw Krüger');

    // Texte gelten nur für die Liste
    const edited = await call<Issue>(
      'PUT',
      `/issues/${issue.id}/lines`,
      { lines: [{ id: l1!.id, sheetName: 'Funkgerät', sheetNumber: '5820-12-111-2222', sheetDate: '2026-11-30' }, { id: l2!.id, sheetDate: '' }] },
      t,
    );
    expect(edited.lines[0]).toMatchObject({ sheetName: 'Funkgerät', sheetNumber: '5820-12-111-2222', sheetDate: '2026-11-30', materialName: 'Funkgerät SEM 52' });
    expect(edited.lines[1]!.sheetDate).toBe('');
    expect((await call<MaterialDetail>('GET', `/materials/${radio.id}`, undefined, t)).material.name).toBe('Funkgerät SEM 52');

    // Mengen: Bestand wird mitgebucht
    await call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: l3!.id, quantity: 5 }, { id: l4!.id, quantity: 6 }] }, t);
    expect((await call<MaterialDetail>('GET', `/materials/${vest.id}`, undefined, t)).material.issuedQty).toBe(5);
    expect((await call<MaterialDetail>('GET', `/materials/${battery.id}`, undefined, t)).material.quantity).toBe(44);
    await call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: l3!.id, quantity: 1 }] }, t);
    expect((await call<MaterialDetail>('GET', `/materials/${vest.id}`, undefined, t)).material.issuedQty).toBe(1);
    await expect(call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: l3!.id, quantity: 21 }] }, t)).rejects.toThrow(/nur 19/);
    await expect(call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: l1!.id, quantity: 2 }] }, t)).rejects.toThrow(/Einzelstück/);
    await call('POST', '/returns', { items: [{ lineId: l3!.id }] }, t);
    await expect(call('PUT', `/issues/${issue.id}/lines`, { lines: [{ id: l3!.id, quantity: 0.5 }] }, t)).rejects.toThrow(/zurückgegeben/);

    const vestMoves = (await call<MaterialDetail>('GET', `/materials/${vest.id}`, undefined, t)).movements;
    expect(vestMoves.some((m) => m.note === 'Korrektur Ausgabeliste: Menge 2 → 5')).toBe(true);
    const audit = await call<{ summary: string }[]>('GET', '/audit?limit=20', undefined, t);
    expect(audit.some((a) => a.summary === `${issue.number}: Ausgabeliste geändert (3 Zeilen: Empfänger)`)).toBe(true);
  });

  it('ergänzt und storniert Zeilen', async () => {
    const { t, radio, lamp, vest } = await prepare();
    const issue = await call<Issue>('POST', '/issues', { lines: [{ materialId: radio.id, recipient: 'Gefr Wagner' }] }, t);
    await call('POST', '/returns', { items: [{ lineId: issue.lines[0]!.id }] }, t);
    expect((await call<Issue>('GET', `/issues/${issue.id}`, undefined, t)).closedAt).not.toBeNull();

    // Nachträglich ergänzt: Liste ist wieder offen
    const more = await call<Issue>(
      'POST',
      `/issues/${issue.id}/lines`,
      { lines: [{ materialId: lamp.id, recipient: 'Gefr Wagner' }, { materialId: vest.id, quantity: 4, recipient: 'Gefr Wagner' }] },
      t,
    );
    expect(more.lines).toHaveLength(3);
    expect(more.closedAt).toBeNull();

    await expect(call('DELETE', `/issues/${issue.id}/lines/${more.lines[0]!.id}`, undefined, t)).rejects.toThrow(/zurückgegeben/);
    const removed = await call<Issue>('DELETE', `/issues/${issue.id}/lines/${more.lines[1]!.id}`, undefined, t);
    expect(removed.lines.map((l) => l.materialName)).toEqual(['Funkgerät SEM 52', 'Warnweste']);
    expect((await call<MaterialDetail>('GET', `/materials/${lamp.id}`, undefined, t)).material.issuedQty).toBe(0);
    const last = await call<Issue>('POST', '/issues', { lines: [{ materialId: lamp.id }] }, t);
    await expect(call('DELETE', `/issues/${last.id}/lines/${last.lines[0]!.id}`, undefined, t)).rejects.toThrow(/mindestens eine Zeile/);
  });

  it('schlägt frühere Empfänger vor und findet offene Zeilen über den Empfänger', async () => {
    const { t, radio, lamp, vest } = await prepare();
    await call('POST', '/issues', { lines: [{ materialId: radio.id, recipient: 'OFw Krüger' }, { materialId: lamp.id, recipient: 'Gefr Wagner' }] }, t);
    await call('POST', '/issues', { lines: [{ materialId: vest.id, quantity: 1, recipient: 'ofw krüger' }] }, t);
    const names = await call<string[]>('GET', '/recipients', undefined, t);
    expect(names).toEqual(['ofw krüger', 'Gefr Wagner']);
    const open = await call<OpenLine[]>('GET', `/open-lines?search=${encodeURIComponent('Krüger')}`, undefined, t);
    expect(open.map((l) => l.materialName).sort()).toEqual(['Funkgerät SEM 52', 'Warnweste']);
  });

  it('findet Material über die Versorgungsnummer nur, wenn sie eindeutig ist', async () => {
    const { t, lamp } = await prepare();
    expect(await call<ScanLookup>('GET', '/scan?code=6230-12-333-4444', undefined, t)).toMatchObject({ kind: 'material', via: 'supply' });
    await call('POST', '/materials', { name: 'Stirnlampe', supplyNumber: lamp.supplyNumber }, t);
    expect(await call<ScanLookup>('GET', '/scan?code=6230-12-333-4444', undefined, t)).toMatchObject({ kind: 'unknown' });
  });
});

describe('Leihe', () => {
  it('verleiht mit eigener Nummer, Entleiher und Rückgabedatum', async () => {
    const { t, radio, lamp, vest, battery } = await prepare();
    const due = todayIso(new Date(Date.now() + 7 * 86_400_000));
    await expect(call('POST', '/issues', { kind: 'loan', dueAt: due, lines: [{ materialId: lamp.id }] }, t)).rejects.toThrow(/Entleiher/);
    await expect(call('POST', '/issues', { kind: 'loan', lines: [{ materialId: lamp.id, recipient: 'Fw Vogel' }] }, t)).rejects.toThrow(/bis wann/);
    await expect(
      call('POST', '/issues', { kind: 'loan', dueAt: due, lines: [{ materialId: battery.id, recipient: 'Fw Vogel' }] }, t),
    ).rejects.toThrow(/Verbrauchsmaterial/);

    const mal = await call<Issue>('POST', '/issues', { lines: [{ materialId: radio.id, recipient: 'OFw Krüger' }] }, t);
    const loan = await call<Issue>(
      'POST',
      '/issues',
      {
        kind: 'loan',
        unitName: '2./Versorgungsbataillon 7',
        dueAt: due,
        purpose: 'Übung der Nachbareinheit',
        lines: [
          { materialId: lamp.id, recipient: 'Fw Vogel (3./Beispielbataillon)' },
          { materialId: vest.id, quantity: 4, recipient: 'Fw Vogel (3./Beispielbataillon)' },
        ],
      },
      t,
    );
    expect(mal.kind).toBe('issue');
    expect(mal.number).toMatch(/^A-\d{4}-0001$/);
    expect(loan.kind).toBe('loan');
    expect(loan.number).toMatch(/^L-\d{4}-0001$/); // eigener Zähler
    expect(loan.recipients).toBe('Fw Vogel (3./Beispielbataillon)');

    // Einzelstück verliehen: nicht ausgebbar, eigener Hinweis
    await expect(call('POST', '/issues', { lines: [{ materialId: lamp.id, recipient: 'X' }] }, t)).rejects.toThrow(/bereits verliehen \(L-/);
    const lampNow = (await call<MaterialDetail>('GET', `/materials/${lamp.id}`, undefined, t)).material;
    expect([lampNow.issuedQty, lampNow.loanedQty]).toEqual([1, 1]);
    const vestNow = (await call<MaterialDetail>('GET', `/materials/${vest.id}`, undefined, t)).material;
    expect([vestNow.issuedQty, vestNow.loanedQty]).toEqual([4, 4]);

    // Filter: Ausgegeben (MAL) und Leihe getrennt
    const names = async (status: string) => (await call<Material[]>('GET', `/materials?status=${status}`, undefined, t)).map((m) => m.name).sort();
    expect(await names('issued')).toEqual(['Funkgerät SEM 52']);
    expect(await names('loan')).toEqual(['Stirnlampe', 'Warnweste']);
    expect(await names('out')).toEqual(['Funkgerät SEM 52', 'Stirnlampe', 'Warnweste']);
    expect((await call<Issue[]>('GET', '/issues?kind=loan', undefined, t)).map((i) => i.number)).toEqual([loan.number]);
    const open = await call<OpenLine[]>('GET', '/open-lines?search=Vogel', undefined, t);
    expect(open.map((l) => l.issueKind)).toEqual(['loan', 'loan']);
    const dash = await call<{ totals: { issued: number; loaned: number; out: number } }>('GET', '/dashboard', undefined, t);
    expect([dash.totals.issued, dash.totals.loaned, dash.totals.out]).toEqual([1, 2, 3]);

    // Entleiher ändern gilt für alle Zeilen; ohne Rückgabedatum geht es nicht
    const renamed = await call<Issue>('PUT', `/issues/${loan.id}`, { recipient: 'StFw Vogel' }, t);
    expect(renamed.lines.map((l) => l.recipient)).toEqual(['StFw Vogel', 'StFw Vogel']);
    expect(renamed.recipients).toBe('StFw Vogel');
    await expect(call('PUT', `/issues/${loan.id}`, { dueAt: null }, t)).rejects.toThrow(/Rückgabedatum/);

    // Rücknahme wie bei der Ausgabe; Bewegungen als „Leihe“
    await call('POST', '/returns', { items: renamed.lines.map((l) => ({ lineId: l.id })) }, t);
    expect((await call<Issue>('GET', `/issues/${loan.id}`, undefined, t)).closedAt).not.toBeNull();
    const movements = await call<{ type: string; issueNumber: string }[]>('GET', '/movements', undefined, t);
    expect(movements.filter((m) => m.type === 'loan').map((m) => m.issueNumber)).toEqual([loan.number, loan.number]);
    expect(movements.filter((m) => m.type === 'issue').map((m) => m.issueNumber)).toEqual([mal.number]);
  });

  it('lehnt gleiche Präfixe für Ausgaben und Leihen ab', async () => {
    const { t } = await prepare();
    await expect(call('PUT', '/settings', { loanPrefix: 'A-' }, t)).rejects.toThrow(/verschiedene Präfixe/);
  });
});

describe('Zustand und Kommentar', () => {
  it('setzt Instandsetzung mit Kommentar und ändert den Kommentar allein', async () => {
    const { t, radio, lamp } = await prepare();
    const repaired = await call<Material>('POST', `/materials/${radio.id}/status`, { status: 'repair', comment: 'Display gesprungen' }, t);
    expect([repaired.status, repaired.notes]).toEqual(['repair', 'Display gesprungen']);
    // alter Wert „defect“ (bis 0.2) wird als Instandsetzung verstanden
    expect((await call<Material>('POST', `/materials/${lamp.id}/status`, { status: 'defect' }, t)).status).toBe('repair');
    expect((await call<Material[]>('GET', '/materials?status=repair', undefined, t)).length).toBe(2);
    await expect(call('POST', '/issues', { lines: [{ materialId: radio.id, recipient: 'X' }] }, t)).rejects.toThrow(/Instandsetzung/);

    const commented = await call<Material>('PUT', `/materials/${radio.id}/comment`, { comment: '  Display getauscht, Akku schwach  ' }, t);
    expect([commented.status, commented.notes]).toEqual(['repair', 'Display getauscht, Akku schwach']);
    const back = await call<Material>('POST', `/materials/${radio.id}/status`, { status: 'active', note: 'Instandsetzung abgeschlossen' }, t);
    expect([back.status, back.notes]).toEqual(['active', 'Display getauscht, Akku schwach']);
    const history = (await call<MaterialDetail>('GET', `/materials/${radio.id}`, undefined, t)).movements.filter((m) => m.type === 'status');
    expect(history.map((m) => m.note)).toEqual(['Instandsetzung → Verfügbar – Instandsetzung abgeschlossen', 'Verfügbar → Instandsetzung – Display gesprungen']);
  });
});

describe('Umstellung einer Datenbank aus Version 0.2.0', () => {
  it('übernimmt den Empfänger in jede Zeile und die Inventarnummer als Versorgungsnummer, entfernt das Personenverzeichnis', async () => {
    await core.close();
    const old = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-alt-'));
    try {
      const db = openDatabase(path.join(old, DB_FILE));
      db.exec(MIGRATIONS[0]!);
      db.exec(MIGRATIONS[1]!);
      db.exec('PRAGMA user_version = 2');
      db.exec(`
        INSERT INTO materials (id, seq, number, code, name, kind, quantity, unit, inventory_number, custom, created_at, updated_at)
          VALUES (1, 1, 'M-00001', 'K7Q2F9XD3A', 'Funkgerät', 'single', 1, 'Stück', '5820-12-111-2222', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO materials (id, seq, number, code, name, kind, quantity, unit, status, custom, created_at, updated_at)
          VALUES (2, 2, 'M-00002', 'P3W8M2KD7B', 'Stirnlampe', 'single', 1, 'Stück', 'defect', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO persons (id, rank, first_name, last_name, badge, phone, created_at, updated_at)
          VALUES (1, 'OFw', 'Tom', 'Krüger', 'AUSWEIS-998877', '0170-5550199', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO issues (id, number, person_id, person_name, issued_at, issued_by) VALUES (1, 'A-2026-0001', 1, 'OFw Tom Krüger', '2026-03-02T09:00:00Z', 'Admin');
        INSERT INTO issue_lines (issue_id, material_id, material_number, material_name, quantity) VALUES (1, 1, 'M-00001', 'Funkgerät', 1);
      `);
      db.close();
      core = Core.open({ dataDir: old, appVersion: 'test', scheduler: false });
      expect(schemaVersion(core.db)).toBe(MIGRATIONS.length);
      expect(fs.readdirSync(path.join(old, 'Sicherungen')).some((f) => f.includes('vor-update'))).toBe(true);
      const line = core.db.prepare('SELECT recipient, sheet_name, sheet_number, sheet_date FROM issue_lines').get();
      expect(line).toEqual({ recipient: 'OFw Tom Krüger', sheet_name: 'Funkgerät', sheet_number: '5820-12-111-2222', sheet_date: '2026-03-02' });
      expect(core.db.prepare('SELECT supply_number FROM materials WHERE id = 1').get()).toEqual({ supply_number: '5820-12-111-2222' });
      // „Defekt“ wird zu „Instandsetzung“, bestehende Ausgaben sind Ausgaben mit MAL
      expect(core.db.prepare('SELECT status FROM materials WHERE id = 2').get()).toEqual({ status: 'repair' });
      expect(core.db.prepare('SELECT kind FROM issues').get()).toEqual({ kind: 'issue' });
      // Personenverzeichnis entfernt, die Ausgabe bleibt mit dem Empfänger als Text erhalten
      expect(core.db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'persons%'").all()).toEqual([]);
      expect(core.db.prepare('PRAGMA table_info(issues)').all().map((c) => (c as { name: string }).name)).not.toContain('person_id');
      expect(core.db.prepare('SELECT person_name FROM issues').get()).toEqual({ person_name: 'OFw Tom Krüger' });
      expect(core.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      await core.close();
      // auch nicht mehr in freien Seiten der Datenbankdatei
      for (const suffix of ['', '-wal']) {
        const file = path.join(old, DB_FILE + suffix);
        if (fs.existsSync(file)) expect(fs.readFileSync(file).includes('AUSWEIS-998877')).toBe(false);
      }
    } finally {
      fs.rmSync(old, { recursive: true, force: true });
      core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
    }
  });
});
