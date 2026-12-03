import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseMaterialCode, qrPayload } from '../shared/qrCode';
import type { Issue, LoginResult, Material, MaterialDetail, ScanLookup } from '../shared/types';
import type { ApiResponse } from './api';
import { backupsToKeep, decodeBackup, encodeBackup, deriveBackupKey, isNetworkPath, PasswordRequiredError } from './backup';
import { Core } from './core';

let dir: string;
let core: Core;

async function call<T = unknown>(method: string, p: string, body?: unknown, token?: string): Promise<T> {
  const res: ApiResponse = await core.handle({ method, path: p, body, token, client: 'test' });
  if (res.status !== 200) throw Object.assign(new Error((res.body as { error: string }).error), { status: res.status });
  return res.body as T;
}

async function setup(): Promise<string> {
  const r = await call<LoginResult>('POST', '/setup', {
    orgName: 'Testorganisation',
    admin: { username: 'admin', displayName: 'Admin Test', password: 'Test-Passwort-123' },
  });
  return r.token;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-test-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
});

afterEach(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Einrichtung und Anmeldung', () => {
  it('erlaubt die Einrichtung nur einmal', async () => {
    expect((await call<{ needsSetup: boolean }>('GET', '/hello')).needsSetup).toBe(true);
    const token = await setup();
    expect(token).toBeTruthy();
    expect((await call<{ needsSetup: boolean }>('GET', '/hello')).needsSetup).toBe(false);
    await expect(setup()).rejects.toThrow(/bereits/);
  });

  it('verlangt Anmeldung und prüft Rollen', async () => {
    const admin = await setup();
    await expect(call('GET', '/materials')).rejects.toMatchObject({ status: 401 });
    await call('POST', '/users', { username: 'leser', displayName: 'Leser', role: 'viewer', password: 'Lese-Passwort-1', mustChangePassword: false }, admin);
    const viewer = (await call<LoginResult>('POST', '/auth/login', { username: 'leser', password: 'Lese-Passwort-1' })).token;
    expect(await call<Material[]>('GET', '/materials', undefined, viewer)).toEqual([]);
    await expect(call('POST', '/materials', { name: 'Bohrer' }, viewer)).rejects.toMatchObject({ status: 403 });
    await expect(call('GET', '/users', undefined, viewer)).rejects.toMatchObject({ status: 403 });
  });

  it('erzwingt Passwortwechsel und sperrt nach Fehlversuchen', async () => {
    const admin = await setup();
    await call('POST', '/users', { username: 'lager', role: 'staff', password: 'Start-Passwort-1' }, admin);
    const t = (await call<LoginResult>('POST', '/auth/login', { username: 'lager', password: 'Start-Passwort-1' })).token;
    await expect(call('GET', '/materials', undefined, t)).rejects.toMatchObject({ status: 403 });
    await call('POST', '/auth/password', { oldPassword: 'Start-Passwort-1', newPassword: 'Neues-Passwort-2' }, t);
    await call('GET', '/materials', undefined, t);

    for (let i = 0; i < 5; i++) {
      await expect(call('POST', '/auth/login', { username: 'lager', password: 'falsch-falsch' })).rejects.toMatchObject({ status: 401 });
    }
    await expect(call('POST', '/auth/login', { username: 'lager', password: 'Neues-Passwort-2' })).rejects.toMatchObject({ status: 429 });
  });

  it('lässt den letzten Administrator nicht deaktivieren', async () => {
    const admin = await setup();
    const users = await call<{ id: number }[]>('GET', '/users', undefined, admin);
    await expect(call('PUT', `/users/${users[0]!.id}`, { active: false }, admin)).rejects.toThrow(/eigene Konto/);
  });
});

describe('Material und QR-Codes', () => {
  it('vergibt fortlaufende Nummern und einmalige Codes', async () => {
    const t = await setup();
    const created = await call<Material[]>('POST', '/materials', { material: { name: 'Funkgerät', serialNumber: 'SN-1' }, count: 3 }, t);
    expect(created.map((m) => m.number)).toEqual(['M-00001', 'M-00002', 'M-00003']);
    expect(new Set(created.map((m) => m.code)).size).toBe(3);
    expect(created.map((m) => m.serialNumber)).toEqual(['SN-1', '', '']);

    const scan = await call<ScanLookup>('GET', `/scan?code=${encodeURIComponent(qrPayload(created[1]!.code))}`, undefined, t);
    expect(scan).toMatchObject({ kind: 'material', via: 'code', material: { number: 'M-00002' } });

    // Neuer Code: alter bleibt bekannt („alter Code“), wird nie neu vergeben
    const renewed = await call<Material>('POST', `/materials/${created[1]!.id}/new-code`, {}, t);
    expect(renewed.code).not.toBe(created[1]!.code);
    const old = await call<ScanLookup>('GET', `/scan?code=${encodeURIComponent(qrPayload(created[1]!.code))}`, undefined, t);
    expect(old).toMatchObject({ kind: 'material', via: 'old-code' });
    const codes = core.db.prepare('SELECT COUNT(*) AS n FROM codes').get() as { n: number };
    expect(codes.n).toBe(4);
  });

  it('vergibt gelöschte Nummern nicht erneut – auch nicht nach Wiederherstellen einer Sicherung', async () => {
    const t = await setup();
    const [a] = await call<Material[]>('POST', '/materials', { name: 'A' }, t);
    await call('POST', '/backups', {}, t);
    const name = core.backupStatus().files[0]!.name;
    await call('POST', '/materials', { name: 'B' }, t);
    await call('POST', '/backups/restore', { name }, t);
    const relog = (await call<LoginResult>('POST', '/auth/login', { username: 'admin', password: 'Test-Passwort-123' })).token;
    const [c] = await call<Material[]>('POST', '/materials', { name: 'C' }, relog);
    expect(a!.number).toBe('M-00001');
    expect(c!.number).toBe('M-00003');
  });

  it('findet Material über Seriennummer, Nummer und Code mit falschem Tastaturlayout', async () => {
    const t = await setup();
    const [m] = await call<Material[]>('POST', '/materials', { name: 'Akkuschrauber', serialNumber: 'XY-123' }, t);
    expect(await call<ScanLookup>('GET', '/scan?code=XY-123', undefined, t)).toMatchObject({ kind: 'material', via: 'serial' });
    expect(await call<ScanLookup>('GET', '/scan?code=m-00001', undefined, t)).toMatchObject({ kind: 'material', via: 'number' });
    expect(await call<ScanLookup>('GET', `/scan?code=${encodeURIComponent(`mb1.${m!.code.toLowerCase()}\r`)}`, undefined, t)).toMatchObject({
      kind: 'material',
      via: 'code',
    });
    expect(await call<ScanLookup>('GET', '/scan?code=gibtsnicht', undefined, t)).toMatchObject({ kind: 'unknown' });
  });
});

describe('Ausgabe und Rücknahme', () => {
  async function prepare() {
    const t = await setup();
    const [radio] = await call<Material[]>('POST', '/materials', { name: 'Funkgerät' }, t);
    const [cable] = await call<Material[]>('POST', '/materials', { name: 'Kabel', kind: 'bulk', quantity: 10, unit: 'Stück' }, t);
    const [battery] = await call<Material[]>('POST', '/materials', { name: 'Batterie AA', kind: 'bulk', quantity: 50, consumable: true }, t);
    return { t, radio: radio!, cable: cable!, battery: battery! };
  }

  it('bucht aus und wieder ein, Einzelstück nur einmal', async () => {
    const { t, radio, cable, battery } = await prepare();
    const to = 'Hptm Mustermann';
    const issue = await call<Issue>(
      'POST',
      '/issues',
      {
        dueAt: '2030-01-31',
        purpose: 'Übung',
        lines: [
          { materialId: radio.id, quantity: 1, recipient: to },
          { materialId: cable.id, quantity: 4, recipient: to },
          { materialId: battery.id, quantity: 8, recipient: to },
        ],
      },
      t,
    );
    expect(issue.number).toMatch(/^A-\d{4}-0001$/);
    expect(issue.recipients).toBe('Hptm Mustermann');
    expect(issue.closedAt).toBeNull();

    await expect(call('POST', '/issues', { lines: [{ materialId: radio.id }] }, t)).rejects.toThrow(/bereits ausgegeben \(A-\d{4}-0001, Hptm Mustermann\)/);
    await expect(call('POST', '/issues', { lines: [{ materialId: cable.id, quantity: 7 }] }, t)).rejects.toThrow(/nur 6/);

    const detail = await call<MaterialDetail>('GET', `/materials/${cable.id}`, undefined, t);
    expect(detail.material.issuedQty).toBe(4);
    const bat = await call<MaterialDetail>('GET', `/materials/${battery.id}`, undefined, t);
    expect(bat.material.quantity).toBe(42);
    expect(bat.material.issuedQty).toBe(0);

    const radioLine = issue.lines.find((l) => l.materialId === radio.id)!;
    const cableLine = issue.lines.find((l) => l.materialId === cable.id)!;
    await call('POST', '/returns', { items: [{ lineId: cableLine.id, quantity: 3 }] }, t);
    await expect(call('POST', '/returns', { items: [{ lineId: cableLine.id, quantity: 2 }] }, t)).rejects.toThrow(/≤ 1/);
    const result = await call<{ issues: Issue[] }>(
      'POST',
      '/returns',
      { items: [{ lineId: cableLine.id }, { lineId: radioLine.id, defect: true, note: 'Antenne ab' }] },
      t,
    );
    expect(result.issues[0]!.closedAt).not.toBeNull();
    const r = await call<MaterialDetail>('GET', `/materials/${radio.id}`, undefined, t);
    // Mangel bei der Rücknahme: Instandsetzung, Beschreibung im Kommentar am Material
    expect(r.material.status).toBe('repair');
    expect(r.material.notes).toMatch(/Rücknahme A-\d{4}-0001 \(Hptm Mustermann\): Antenne ab$/);
    expect(r.material.issuedQty).toBe(0);
    await expect(call('POST', '/issues', { lines: [{ materialId: radio.id }] }, t)).rejects.toThrow(/nicht verfügbar \(Instandsetzung\)/);
    // Personen werden nicht verwaltet
    await expect(call('GET', '/persons', undefined, t)).rejects.toMatchObject({ status: 404 });

    const movements = await call<{ type: string }[]>('GET', '/movements', undefined, t);
    expect(movements.filter((m) => m.type === 'issue')).toHaveLength(2);
    expect(movements.filter((m) => m.type === 'consume')).toHaveLength(1);
    expect(movements.filter((m) => m.type === 'return')).toHaveLength(3);

    const dash = await call<{ totals: { issued: number; unavailable: number } }>('GET', '/dashboard', undefined, t);
    expect(dash.totals.issued).toBe(0);
    expect(dash.totals.unavailable).toBe(1);
  });

  it('erzeugt CSV mit entschärften Formeln', async () => {
    const { t } = await prepare();
    await call('POST', '/materials', { name: '=HYPERLINK("x")' }, t);
    const csv = await call<{ content: string }>('GET', '/export/materials', undefined, t);
    expect(csv.content.startsWith('﻿Nummer;')).toBe(true);
    expect(csv.content).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('Datensicherung', () => {
  it('verschlüsselt, prüft und spielt Sicherungen wieder ein', async () => {
    const t = await setup();
    await call('POST', '/backups/password', { password: 'Sicherung-Geheim-1' }, t);
    await call('POST', '/materials', { name: 'Vor der Sicherung' }, t);
    const status = await call<{ files: { name: string; encrypted: boolean }[] }>('POST', '/backups', {}, t);
    expect(status.files[0]!.encrypted).toBe(true);
    const file = path.join(core.config.backup.folder, status.files[0]!.name);
    const data = fs.readFileSync(file);
    expect(data.includes(Buffer.from('Vor der Sicherung'))).toBe(false);

    await call('POST', '/materials', { name: 'Nach der Sicherung' }, t);
    // Ohne gespeicherten Schlüssel (anderer Rechner) wird das Passwort verlangt
    core.config.backupKey = null;
    await expect(call('POST', '/backups/restore', { name: status.files[0]!.name }, t)).rejects.toMatchObject({ status: 422 });
    await expect(call('POST', '/backups/restore', { name: status.files[0]!.name, password: 'falsch-falsch' }, t)).rejects.toMatchObject({
      status: 422,
    });
    await call('POST', '/backups/restore', { name: status.files[0]!.name, password: 'Sicherung-Geheim-1' }, t);
    // Anmeldungen enden nach dem Einspielen
    await expect(call('GET', '/materials', undefined, t)).rejects.toMatchObject({ status: 401 });
    const relog = (await call<LoginResult>('POST', '/auth/login', { username: 'admin', password: 'Test-Passwort-123' })).token;
    const names = (await call<Material[]>('GET', '/materials', undefined, relog)).map((m) => m.name);
    expect(names).toEqual(['Vor der Sicherung']);
    // Vor dem Einspielen wurde der damalige Stand gesichert
    expect(core.backupStatus().files.some((f) => f.name.includes('vor-wiederherstellung'))).toBe(true);
  });

  it('erkennt manipulierte Sicherungen', () => {
    const key = deriveBackupKey('passwort-passwort');
    const data = encodeBackup(Buffer.from('SQLite format 3\u0000 test'), { key, appVersion: 't', schema: 1 });
    expect(decodeBackup(data, { key }).sqlite.toString()).toContain('SQLite format 3');
    const broken = Buffer.from(data);
    broken[broken.length - 3] = broken[broken.length - 3]! ^ 0xff;
    expect(() => decodeBackup(broken, { key })).toThrow(PasswordRequiredError);
    expect(() => decodeBackup(data, {})).toThrow(PasswordRequiredError);
  });

  it('bewahrt gestaffelt auf: neueste, je Woche und je Monat die letzte', () => {
    // Zwei Sicherungen am Tag über 400 Tage
    const files = Array.from({ length: 800 }, (_, i) => {
      const d = new Date(2026, 10, 30, i % 2 ? 20 : 8);
      d.setDate(d.getDate() - Math.floor(i / 2));
      return { name: `f${i}`, createdAt: d.toISOString() };
    });
    const keep = backupsToKeep(files, { keep: 14, keepWeekly: 8, keepMonthly: 12 });
    expect(keep.size).toBeLessThanOrEqual(14 + 8 + 12);
    expect(keep.size).toBeGreaterThan(14 + 6);
    expect(keep.has('f0')).toBe(true);
    // Die älteste behaltene Sicherung reicht rund ein Jahr zurück
    const oldest = files.filter((f) => keep.has(f.name)).map((f) => f.createdAt).sort()[0]!;
    expect(new Date(oldest).getTime()).toBeLessThan(new Date(2026, 0, 1).getTime());
    // Je Monat genau die letzte Sicherung des Monats
    expect(keep.has(files.find((f) => f.createdAt === new Date(2026, 5, 30, 20).toISOString())!.name)).toBe(true);
    expect(backupsToKeep(files, { keep: 3, keepWeekly: 0, keepMonthly: 0 }).size).toBe(3);
    expect(backupsToKeep(files, { keep: 0, keepWeekly: 0, keepMonthly: 0 }).size).toBe(1);
  });

  it('spielt eine im Dateidialog gewählte Sicherung ein, ohne sie zu übertragen', async () => {
    await core.close();
    const picked = new Map<string, string>();
    core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false, pickedFile: (id) => picked.get(id) ?? null });
    const t = await setup();
    await call('POST', '/materials', { name: 'Gesichert' }, t);
    const status = await call<{ files: { name: string }[] }>('POST', '/backups', {}, t);
    const outside = path.join(dir, 'woanders.mbk');
    fs.copyFileSync(path.join(core.config.backup.folder, status.files[0]!.name), outside);
    await call('POST', '/materials', { name: 'Später' }, t);
    await expect(call('POST', '/backups/restore', { picked: 'unbekannt' }, t)).rejects.toThrow(/nicht mehr verfügbar/);
    picked.set('abc', outside);
    await call('POST', '/backups/restore', { picked: 'abc' }, t);
    const relog = (await call<LoginResult>('POST', '/auth/login', { username: 'admin', password: 'Test-Passwort-123' })).token;
    expect((await call<Material[]>('GET', '/materials', undefined, relog)).map((m) => m.name)).toEqual(['Gesichert']);
  });

  it('legt beim Beenden nach Änderungen eine Sicherung an', async () => {
    const t = await setup();
    await call('POST', '/materials', { name: 'X' }, t);
    await core.close({ backup: true });
    expect(fs.readdirSync(core.config.backup.folder).some((n) => n.includes('beim-beenden'))).toBe(true);
    core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
  });

  it('lässt Sicherungen nur auf Laufwerken dieses Rechners zu', async () => {
    const t = await setup();
    expect(isNetworkPath('\\\\NAS\\Sicherung')).toBe(true);
    expect(isNetworkPath('//nas/sicherung')).toBe(true);
    expect(isNetworkPath(path.join(dir, 'usb'))).toBe(false);
    await expect(call('PUT', '/backups/settings', { secondFolder: '//nas/sicherung' }, t)).rejects.toMatchObject({ status: 400 });
    await expect(call('PUT', '/backups/settings', { folder: 'relativ/ordner' }, t)).rejects.toMatchObject({ status: 400 });
    const second = path.join(dir, 'usb-festplatte');
    // Zweiter Speicherort nur mit Sicherungspasswort
    await expect(call('PUT', '/backups/settings', { secondFolder: second }, t)).rejects.toThrow(/Sicherungspasswort/);
    await call('POST', '/backups/password', { password: 'Sicherung-Geheim-1' }, t);
    await call('PUT', '/backups/settings', { secondFolder: second }, t);
    await expect(call('POST', '/backups/password', { password: null }, t)).rejects.toMatchObject({ status: 400 });
    await call('POST', '/backups', {}, t);
    expect(fs.readdirSync(second).filter((n) => n.endsWith('.mbk'))).toHaveLength(1);
  });

  it('meldet Probleme der Datensicherung und holt Sicherungen auf der externen Festplatte nach', async () => {
    const t = await setup();
    const ids = async () => (await call<{ issues: { id: string }[] }>('GET', '/status', undefined, t)).issues.map((i) => i.id);
    // Nach der Einrichtung gibt es sofort eine Sicherung → keine Hinweise
    expect(await ids()).toEqual([]);

    // Externe Festplatte „nicht angeschlossen“: Ordner unter einer Datei lässt sich nicht anlegen
    const blocker = path.join(dir, 'laufwerk-e');
    fs.writeFileSync(blocker, '');
    const usb = path.join(blocker, 'MatBew-Sicherung');
    await call('POST', '/backups/password', { password: 'Sicherung-Geheim-1' }, t);
    await call('PUT', '/backups/settings', { secondFolder: usb }, t);
    expect(await ids()).toContain('folder-second');
    await call('POST', '/backups', {}, t);
    expect(core.config.lastErrorKind).toBe('partial');
    expect(core.backupStatus().folders.find((f) => f.role === 'second')?.reachable).toBe(false);
    // Hinweis lässt sich nicht ausblenden
    await expect(call('POST', '/status/dismiss', { id: 'folder-second' }, t)).rejects.toMatchObject({ status: 400 });
    // Ohne Fälligkeit wird nicht erneut gesichert …
    expect(core.backupIfDue()).toBe(false);
    // … aber sobald die Festplatte da ist
    fs.rmSync(blocker);
    expect(core.backupIfDue()).toBe(true);
    expect(fs.readdirSync(usb).filter((n) => n.endsWith('.mbk'))).toHaveLength(1);
    expect(await ids()).toEqual([]);

    // Überfällig nach mehr als dem doppelten Intervall
    const in3Days = Date.now() + 3 * 24 * 3_600_000;
    expect(core.issues({ now: in3Days }).map((i) => i.id)).toContain('backup-overdue');
  });

  it('warnt bei ausgeschaltetem BitLocker, Administrator kann ausblenden', async () => {
    await core.close();
    core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false, driveEncryption: () => 'off' });
    const t = await setup();
    const status = await call<{ issues: { id: string; dismissible: boolean }[] }>('GET', '/status', undefined, t);
    const bitlocker = status.issues.find((i) => i.id.startsWith('bitlocker-off-'));
    expect(bitlocker?.dismissible).toBe(true);
    await call('POST', '/status/dismiss', { id: bitlocker!.id }, t);
    expect((await call<{ issues: unknown[] }>('GET', '/status', undefined, t)).issues).toEqual([]);
    expect(core.backupStatus().dismissed).toContain(bitlocker!.id);
  });

  it('bietet keinen Netzwerkzugang an', async () => {
    const t = await setup();
    const info = await call<Record<string, unknown>>('GET', '/server', undefined, t);
    expect(Object.keys(info).sort()).toEqual(['appVersion', 'dataDir']);
    await expect(call('PUT', '/server', { enabled: true }, t)).rejects.toMatchObject({ status: 405 });
  });
});

describe('QR-Code-Format', () => {
  it('liest Codes trotz Präfix, Kleinschreibung und Bindestrich', () => {
    expect(parseMaterialCode(']Q1MB1.K7Q2F9XD3A')).toBe('K7Q2F9XD3A');
    expect(parseMaterialCode('mb1.k7q2f9xd3a')).toBe('K7Q2F9XD3A');
    expect(parseMaterialCode('K7Q2F-9XD3A')).toBe('K7Q2F9XD3A');
    expect(parseMaterialCode('MB1.K7Q2F9XD3')).toBeNull();
    expect(parseMaterialCode('Hallo Welt')).toBeNull();
  });
});
