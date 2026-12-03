/**
 * Datensicherung.
 *
 * Eine Sicherung ist eine vollständige, in sich stimmige Kopie der Datenbank (SQLite „VACUUM INTO“),
 * gzip-komprimiert und – wenn ein Sicherungspasswort gesetzt ist – mit AES-256-GCM verschlüsselt.
 * Jede Sicherung wird nach dem Schreiben sofort probeweise gelesen und geprüft.
 *
 * Dateiformat (*.mbk):
 *   Zeile 1: „MATBEW-BACKUP“
 *   Zeile 2: JSON-Kopf (Version, Zeitpunkt, verschlüsselt?, Schlüsselableitung, SHA-256 der Datenbank)
 *   Rest:    Inhalt (gzip, ggf. verschlüsselt)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { BackupFile } from '../shared/types';
import type { DB } from './db';

const MAGIC = 'MATBEW-BACKUP';
export const BACKUP_EXT = '.mbk';
export const BACKUP_NAME_RE = /^MatBew-Sicherung_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})(?:_[a-z-]+)?\.mbk$/;
const KDF = { N: 32768, r: 8, p: 1 };

export interface BackupKey {
  /** Salz der Schlüsselableitung (Base64). */
  salt: string;
  /** Abgeleiteter Schlüssel (Base64) – liegt nur in der Server-Konfiguration, nie in einer Sicherung. */
  key: string;
}

interface Header {
  format: 'matbew-backup';
  version: 1;
  createdAt: string;
  appVersion: string;
  schema: number;
  encrypted: boolean;
  kdf?: { name: 'scrypt'; salt: string; N: number; r: number; p: number };
  iv?: string;
  tag?: string;
  sha256: string;
  size: number;
}

export function deriveBackupKey(password: string, salt = randomBytes(16)): BackupKey {
  const key = scryptSync(password, salt, 32, { ...KDF, maxmem: 128 * 1024 * 1024 });
  return { salt: salt.toString('base64'), key: key.toString('base64') };
}

/** Datenbank-Schnappschuss als Bytes (in sich stimmig, auch während andere schreiben). */
export function snapshotDatabase(db: DB): Buffer {
  const check = db.prepare('PRAGMA quick_check').get() as Record<string, string>;
  const result = Object.values(check)[0];
  if (result !== 'ok') throw new Error(`Die Datenbank ist beschädigt (${result}). Bitte eine ältere Sicherung einspielen.`);
  const tmp = path.join(os.tmpdir(), `matbew-snapshot-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    return fs.readFileSync(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function encodeBackup(sqlite: Buffer, opts: { key: BackupKey | null; appVersion: string; schema: number; createdAt?: string }): Buffer {
  const header: Header = {
    format: 'matbew-backup',
    version: 1,
    createdAt: opts.createdAt ?? new Date().toISOString(),
    appVersion: opts.appVersion,
    schema: opts.schema,
    encrypted: Boolean(opts.key),
    sha256: createHash('sha256').update(sqlite).digest('hex'),
    size: sqlite.length,
  };
  let payload = gzipSync(sqlite, { level: 9 });
  if (opts.key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(opts.key.key, 'base64'), iv);
    // GCM erkennt jede Veränderung am Inhalt; zusätzlich wird nach dem Entpacken die SHA-256-Prüfsumme verglichen
    header.kdf = { name: 'scrypt', salt: opts.key.salt, ...KDF };
    header.iv = iv.toString('base64');
    cipher.setAAD(Buffer.from(MAGIC));
    payload = Buffer.concat([cipher.update(payload), cipher.final()]);
    header.tag = cipher.getAuthTag().toString('base64');
  }
  return Buffer.concat([Buffer.from(`${MAGIC}\n${JSON.stringify(header)}\n`, 'utf8'), payload]);
}

export function readBackupHeader(data: Buffer): Header {
  const first = data.indexOf(0x0a);
  const second = first >= 0 ? data.indexOf(0x0a, first + 1) : -1;
  if (first < 0 || second < 0 || data.subarray(0, first).toString('utf8') !== MAGIC) {
    throw new Error('Keine MatBew-Sicherung.');
  }
  const header = JSON.parse(data.subarray(first + 1, second).toString('utf8')) as Header;
  if (header.format !== 'matbew-backup' || header.version !== 1) throw new Error('Unbekanntes Sicherungsformat.');
  return header;
}

/**
 * Sicherung entschlüsseln und prüfen. Liefert die Datenbank-Bytes.
 * `key` = gespeicherter Schlüssel (passt nur, wenn das Salz übereinstimmt), sonst `password`.
 */
export function decodeBackup(data: Buffer, opts: { key?: BackupKey | null; password?: string | null }): { sqlite: Buffer; header: Header } {
  const header = readBackupHeader(data);
  const second = data.indexOf(0x0a, data.indexOf(0x0a) + 1);
  let payload = data.subarray(second + 1);
  if (header.encrypted) {
    if (!header.kdf || !header.iv || !header.tag) throw new Error('Sicherung unvollständig.');
    let key: Buffer | null = null;
    if (opts.key && opts.key.salt === header.kdf.salt) key = Buffer.from(opts.key.key, 'base64');
    else if (opts.password) {
      key = scryptSync(opts.password, Buffer.from(header.kdf.salt, 'base64'), 32, {
        N: header.kdf.N,
        r: header.kdf.r,
        p: header.kdf.p,
        maxmem: 128 * 1024 * 1024,
      });
    }
    if (!key) throw new PasswordRequiredError();
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
      decipher.setAAD(Buffer.from(MAGIC));
      decipher.setAuthTag(Buffer.from(header.tag, 'base64'));
      payload = Buffer.concat([decipher.update(payload), decipher.final()]);
    } catch {
      throw new PasswordRequiredError('Das Sicherungspasswort ist falsch oder die Datei wurde verändert.');
    }
  }
  const sqlite = gunzipSync(payload);
  const sha = createHash('sha256').update(sqlite).digest();
  if (!timingSafeEqual(sha, Buffer.from(header.sha256, 'hex'))) throw new Error('Prüfsumme stimmt nicht – Sicherung beschädigt.');
  return { sqlite, header };
}

export class PasswordRequiredError extends Error {
  constructor(message = 'Diese Sicherung ist verschlüsselt. Bitte das Sicherungspasswort eingeben.') {
    super(message);
  }
}

/** Datenbank-Bytes probeweise öffnen und prüfen. */
export function verifySqlite(sqlite: Buffer): void {
  const tmp = path.join(os.tmpdir(), `matbew-verify-${process.pid}-${randomBytes(6).toString('hex')}.sqlite`);
  fs.writeFileSync(tmp, sqlite);
  try {
    const db = new DatabaseSync(tmp, { readOnly: true });
    try {
      const row = db.prepare('PRAGMA integrity_check').get() as Record<string, string>;
      if (Object.values(row)[0] !== 'ok') throw new Error('Sicherung beschädigt (Integritätsprüfung).');
      db.prepare('SELECT COUNT(*) FROM materials').get();
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function backupFileName(date = new Date(), reason = ''): string {
  const d = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const t = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `MatBew-Sicherung_${d}_${t}${reason ? `_${reason}` : ''}${BACKUP_EXT}`;
}

/** Datei vollständig schreiben, auf die Platte zwingen und erst dann umbenennen. */
export function writeFileAtomic(file: string, data: Buffer): void {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

export function listBackupFiles(folder: string): BackupFile[] {
  if (!folder || !fs.existsSync(folder)) return [];
  const files: BackupFile[] = [];
  for (const name of fs.readdirSync(folder)) {
    if (!BACKUP_NAME_RE.test(name)) continue;
    const full = path.join(folder, name);
    try {
      const stat = fs.statSync(full);
      const fd = fs.openSync(full, 'r');
      const head = Buffer.alloc(Math.min(stat.size, 4096));
      fs.readSync(fd, head, 0, head.length, 0);
      fs.closeSync(fd);
      const header = readBackupHeader(head);
      files.push({ name, folder, size: stat.size, createdAt: header.createdAt, encrypted: header.encrypted });
    } catch {
      // keine gültige Sicherung – überspringen
    }
  }
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface RetentionPolicy {
  /** Die neuesten … Sicherungen. */
  keep: number;
  /** Je Woche die letzte Sicherung, für so viele Wochen (mit Sicherungen). */
  keepWeekly: number;
  /** Je Monat die letzte Sicherung, für so viele Monate (mit Sicherungen). */
  keepMonthly: number;
}

/** Montag der Kalenderwoche (Ortszeit) als Schlüssel. */
function weekKey(d: Date): string {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}`;
}

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/**
 * Gestaffelte Aufbewahrung: die neuesten `keep` Sicherungen, dazu von den letzten `keepWeekly`
 * Wochen und `keepMonthly` Monaten jeweils die letzte Sicherung. So reichen die Sicherungen
 * weit zurück, ohne dass der Ordner vollläuft. Zählt nur Wochen/Monate, in denen gesichert wurde.
 */
export function backupsToKeep<T extends { name: string; createdAt: string }>(files: T[], policy: RetentionPolicy): Set<string> {
  const sorted = [...files].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const keep = new Set(sorted.slice(0, Math.max(1, policy.keep)).map((f) => f.name));
  const byPeriod = (key: (d: Date) => string, count: number) => {
    const seen = new Set<string>();
    for (const f of sorted) {
      if (seen.size >= count) break;
      const k = key(new Date(f.createdAt));
      if (seen.has(k)) continue;
      seen.add(k);
      keep.add(f.name);
    }
  };
  byPeriod(weekKey, Math.max(0, policy.keepWeekly));
  byPeriod(monthKey, Math.max(0, policy.keepMonthly));
  return keep;
}

/** Ältere Sicherungen nach der Aufbewahrungsregel löschen. */
export function pruneBackups(folder: string, policy: RetentionPolicy): void {
  const files = listBackupFiles(folder);
  const keep = backupsToKeep(files, policy);
  for (const f of files) if (!keep.has(f.name)) fs.rmSync(path.join(folder, f.name), { force: true });
}

/**
 * Liegt der Ordner im Netzwerk (\\Server\Freigabe oder ein verbundenes Netzlaufwerk)?
 * Alle Daten – auch die Sicherungen – bleiben ausschließlich auf diesem Rechner; erlaubt sind
 * eingebaute und angeschlossene Laufwerke (z. B. eine USB-Festplatte).
 * Netzlaufwerke mit Laufwerksbuchstaben erkennt realpath.native: Windows liefert dort \\Server\….
 */
export function isNetworkPath(folder: string): boolean {
  const unc = (p: string) => /^(\\\\|\/\/)/.test(p) && !/^\\\\\?\\[A-Za-z]:/.test(p);
  if (unc(folder.trim())) return true;
  let current = path.resolve(folder.trim());
  for (;;) {
    try {
      return unc(fs.realpathSync.native(current));
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return false;
      current = parent;
    }
  }
}

/** Sicherungsordner prüfen: vollständiger Pfad auf einem Laufwerk dieses Rechners. */
export function checkBackupFolder(folder: string, label: string): void {
  if (!folder) return;
  if (!path.isAbsolute(folder)) throw new Error(`${label}: Bitte einen vollständigen Pfad angeben (z. B. E:\\MatBew-Sicherung).`);
  if (isNetworkPath(folder)) {
    throw new Error(`${label}: Netzwerkordner sind nicht erlaubt – alle Daten bleiben auf diesem Rechner. Bitte ein eingebautes oder angeschlossenes Laufwerk wählen (z. B. USB-Festplatte).`);
  }
}

/** Ordner erreichbar und beschreibbar? (Fehlt die externe Festplatte, ist ihr Laufwerk nicht da.) */
export function folderReachable(folder: string): boolean {
  if (!folder || isNetworkPath(folder)) return false;
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.accessSync(folder, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Freier Platz auf dem Laufwerk des Ordners (null, wenn nicht ermittelbar). */
export function freeBytes(folder: string): number | null {
  try {
    const s = fs.statfsSync(folder);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

/** Laufwerk eines Pfads: „E:“ unter Windows, sonst die Wurzel „/“. */
export function driveOf(folder: string): string {
  const root = path.parse(path.resolve(folder)).root;
  const m = /^([A-Za-z]:)/.exec(root);
  return m ? m[1]!.toUpperCase() : root || '/';
}
