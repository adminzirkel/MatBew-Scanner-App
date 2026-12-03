/**
 * Der Datenkern: hält die Datenbank, beantwortet die Anfragen des Programmfensters (nur über die
 * Programm-Brücke – es gibt keinen Netzwerkdienst) und kümmert sich um die Datensicherung.
 * Alle Daten liegen ausschließlich auf diesem Rechner.
 *
 * Datenordner:
 *   matbew.sqlite (+ -wal/-shm)   Datenbank
 *   server-config.json            Einstellungen (Sicherung, Zählerstände)
 *   Sicherungen/                  Standardordner für Sicherungen
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BackupFile, BackupFolderState, BackupSettings, BackupStatus, DriveEncryption, ServerInfo, StatusIssue } from '../shared/types';
import { createRouter, type ApiRequest, type ApiResponse } from './api';
import {
  backupFileName,
  checkBackupFolder,
  decodeBackup,
  deriveBackupKey,
  driveOf,
  encodeBackup,
  folderReachable,
  freeBytes,
  listBackupFiles,
  pruneBackups,
  snapshotDatabase,
  verifySqlite,
  writeFileAtomic,
  type BackupKey,
} from './backup';
import type { HighWaterStore } from './common';
import { migrate, openDatabase, SCHEMA_VERSION, schemaVersion, type DB } from './db';
import { seedDefaults } from './meta';

export const DB_FILE = 'matbew.sqlite';

export interface ServerConfig {
  backup: Omit<BackupSettings, 'encrypted'>;
  backupKey: BackupKey | null;
  lastBackupAt: string | null;
  lastError: string | null;
  /** 'partial' = nicht alle Ordner erreichbar, 'failed' = gar nicht gesichert. */
  lastErrorKind: 'partial' | 'failed' | null;
  /** Letzte erfolgreiche Sicherung je Ordner. */
  folderBackups: Record<string, string>;
  /** Vom Administrator ausgeblendete Hinweise. */
  dismissed: string[];
  highWater: Record<string, number>;
}

export interface CoreOptions {
  dataDir: string;
  appVersion: string;
  log?: (message: string) => void;
  /** Automatische Sicherungen planen (in Tests aus). */
  scheduler?: boolean;
  /** Verschlüsselung (BitLocker) eines Laufwerks – liefert die Programmhülle unter Windows. */
  driveEncryption?: (drive: string) => DriveEncryption;
  /** Pfad einer im Dateidialog gewählten Datei (Programmhülle) – Wiederherstellen ohne Umweg. */
  pickedFile?: (id: string) => string | null;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Ab so vielen Tagen ohne Sicherung auf der externen Festplatte erscheint ein Hinweis. */
export const SECOND_FOLDER_REMIND_DAYS = 7;

function ago(iso: string, now: number): string {
  const days = Math.floor((now - Date.parse(iso)) / DAY);
  if (days <= 0) return 'heute';
  if (days === 1) return 'gestern';
  return `vor ${days} Tagen`;
}

function formatMb(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

function defaultConfig(dataDir: string): ServerConfig {
  return {
    backup: { intervalHours: 24, keep: 14, keepWeekly: 8, keepMonthly: 12, folder: path.join(dataDir, 'Sicherungen'), secondFolder: '' },
    backupKey: null,
    lastBackupAt: null,
    lastError: null,
    lastErrorKind: null,
    folderBackups: {},
    dismissed: [],
    highWater: {},
  };
}

export class Core {
  db: DB;
  config: ServerConfig;
  /** Zählt jede Änderung (u. a. für „Sicherung beim Beenden nur bei Änderungen“). */
  revision = 1;
  /** Stand der letzten Sicherung in dieser Sitzung (für „Sicherung beim Beenden“). */
  private backupRevision = 1;
  readonly dataDir: string;
  readonly appVersion: string;
  readonly highWater: HighWaterStore;
  private readonly log: (m: string) => void;
  private readonly route: (req: ApiRequest) => Promise<ApiResponse>;
  private timer: NodeJS.Timeout | null = null;
  private readonly driveEncryption: (drive: string) => DriveEncryption;
  private readonly pickedFile: (id: string) => string | null;
  /** Ist die Sicherung beim Beenden fehlgeschlagen? (für den Hinweis der Programmhülle) */
  closeBackupFailed = false;
  /** Fehlversuche bei der Anmeldung (Schutz gegen Durchprobieren). */
  readonly loginFailures = new Map<string, { count: number; since: number }>();

  private constructor(opts: CoreOptions) {
    this.dataDir = opts.dataDir;
    this.appVersion = opts.appVersion;
    this.log = opts.log ?? (() => undefined);
    this.driveEncryption = opts.driveEncryption ?? (() => 'unknown');
    this.pickedFile = opts.pickedFile ?? (() => null);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.config = this.readConfig();
    this.highWater = {
      get: (name) => this.config.highWater[name] ?? 0,
      set: (name, value) => {
        if ((this.config.highWater[name] ?? 0) < value) {
          this.config.highWater[name] = value;
          this.writeConfig();
        }
      },
    };
    this.db = this.openAndMigrate();
    this.route = createRouter(this);
  }

  static open(opts: CoreOptions): Core {
    const core = new Core(opts);
    if (opts.scheduler !== false) core.startScheduler();
    return core;
  }

  get dbFile(): string {
    return path.join(this.dataDir, DB_FILE);
  }

  private configFile(): string {
    return path.join(this.dataDir, 'server-config.json');
  }

  private readConfig(): ServerConfig {
    const base = defaultConfig(this.dataDir);
    try {
      const stored = JSON.parse(fs.readFileSync(this.configFile(), 'utf8')) as Partial<ServerConfig>;
      return {
        backup: { ...base.backup, ...(stored.backup ?? {}) },
        backupKey: stored.backupKey ?? null,
        lastBackupAt: stored.lastBackupAt ?? null,
        lastError: stored.lastError ?? null,
        lastErrorKind: stored.lastErrorKind ?? (stored.lastError ? 'failed' : null),
        folderBackups: { ...(stored.folderBackups ?? {}) },
        dismissed: Array.isArray(stored.dismissed) ? stored.dismissed.filter((d) => typeof d === 'string') : [],
        highWater: { ...(stored.highWater ?? {}) },
      };
    } catch {
      return base;
    }
  }

  writeConfig(): void {
    writeFileAtomic(this.configFile(), Buffer.from(JSON.stringify(this.config, null, 2), 'utf8'));
  }

  private openAndMigrate(): DB {
    const existed = fs.existsSync(this.dbFile);
    const db = openDatabase(this.dbFile);
    const before = schemaVersion(db);
    if (existed && before > 0 && before < SCHEMA_VERSION) {
      // Vor einer Umstellung des Datenbankaufbaus immer sichern
      this.db = db;
      this.backupNow('vor-update');
    }
    migrate(db);
    seedDefaults(db);
    return db;
  }

  handle(req: ApiRequest): Promise<ApiResponse> {
    return this.route(req);
  }

  bump(): void {
    this.revision += 1;
  }

  // -------------------------------------------------------------------------
  // Datensicherung
  // -------------------------------------------------------------------------

  backupFolders(): string[] {
    return [this.config.backup.folder, this.config.backup.secondFolder].filter((f) => f && f.trim());
  }

  /** Größe der Datenbank samt Schreibprotokoll (WAL), das erst nach und nach zurückgeschrieben wird. */
  private databaseSize(): number {
    let size = 0;
    for (const suffix of ['', '-wal']) {
      try {
        size += fs.statSync(this.dbFile + suffix).size;
      } catch {
        // Datei (noch) nicht vorhanden
      }
    }
    return size;
  }

  folderStates(): BackupFolderState[] {
    const out: BackupFolderState[] = [];
    const add = (p: string, role: BackupFolderState['role']) => {
      if (!p.trim()) return;
      const reachable = folderReachable(p);
      const drive = driveOf(p);
      out.push({
        path: p,
        role,
        reachable,
        lastBackupAt: this.config.folderBackups[p] ?? null,
        freeBytes: reachable ? freeBytes(p) : null,
        drive,
        encryption: reachable ? this.driveEncryption(drive) : 'unknown',
      });
    };
    add(this.config.backup.folder, 'main');
    add(this.config.backup.secondFolder, 'second');
    return out;
  }

  backupStatus(): BackupStatus {
    const folders = this.folderStates();
    const files = this.backupFolders()
      .flatMap((f) => listBackupFiles(f))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const dataDrive = driveOf(this.dataDir);
    return {
      settings: { ...this.config.backup, encrypted: Boolean(this.config.backupKey) },
      lastBackupAt: this.config.lastBackupAt,
      lastError: this.config.lastError,
      files,
      dataDir: this.dataDir,
      databaseSize: this.databaseSize(),
      folders,
      dataDrive: { drive: dataDrive, encryption: this.driveEncryption(dataDrive) },
      issues: this.issues({ folders, files }),
      dismissed: [...this.config.dismissed],
    };
  }

  /**
   * Hinweise zu Datensicherung und Datenschutz. Ausgeblendete (dismissible) Hinweise werden nur
   * mit `includeDismissed` geliefert.
   */
  issues(opts: { now?: number; folders?: BackupFolderState[]; files?: BackupFile[]; includeDismissed?: boolean } = {}): StatusIssue[] {
    const now = opts.now ?? Date.now();
    const folders = opts.folders ?? this.folderStates();
    const issues: StatusIssue[] = [];
    const add = (issue: Omit<StatusIssue, 'dismissible'> & { dismissible?: boolean }) => issues.push({ dismissible: false, ...issue });
    const c = this.config;
    const hours = c.backup.intervalHours;

    // Wann zuletzt gesichert?
    if (!c.lastBackupAt) {
      add({ id: 'backup-none', level: 'error', title: 'Noch keine Datensicherung', detail: 'Bitte jetzt eine Sicherung anlegen.' });
    } else {
      const age = now - Date.parse(c.lastBackupAt);
      if (hours > 0 && age > Math.max(2 * hours, hours + 12) * HOUR) {
        add({ id: 'backup-overdue', level: 'error', title: 'Datensicherung überfällig', detail: `Die letzte Sicherung war ${ago(c.lastBackupAt, now)}.` });
      } else if (hours === 0 && age > 7 * DAY) {
        add({ id: 'backup-manual-old', level: 'warn', title: 'Lange nicht gesichert', detail: `Die automatische Sicherung ist aus, die letzte Sicherung war ${ago(c.lastBackupAt, now)}.` });
      }
    }
    if (c.lastErrorKind === 'failed' && c.lastError) {
      add({ id: 'backup-failed', level: 'error', title: 'Letzte Sicherung fehlgeschlagen', detail: c.lastError });
    }

    // Speicherorte
    const newest = (opts.files ?? []).reduce((max, f) => Math.max(max, f.size), 0) || this.databaseSize();
    for (const f of folders) {
      if (f.role === 'main' && !f.reachable) {
        add({ id: 'folder-main', level: 'error', title: 'Sicherungsordner nicht erreichbar', detail: `${f.path} kann nicht beschrieben werden.` });
      }
      if (f.role === 'second' && !f.reachable) {
        const old = !f.lastBackupAt || now - Date.parse(f.lastBackupAt) > SECOND_FOLDER_REMIND_DAYS * DAY;
        if (old) {
          add({
            id: 'folder-second',
            level: 'warn',
            title: 'Externe Festplatte anschließen',
            detail: `${f.lastBackupAt ? `Die letzte Sicherung auf ${f.path} war ${ago(f.lastBackupAt, now)}.` : `Auf ${f.path} wurde noch nie gesichert.`} Sobald die Festplatte angeschlossen ist, sichert MatBew automatisch.`,
          });
        }
      }
      if (f.reachable && f.freeBytes !== null && f.freeBytes < Math.max(3 * newest, 200 * 1024 ** 2)) {
        add({ id: `space-${f.role}`, level: 'warn', title: `Wenig Speicherplatz auf ${f.drive}`, detail: `Nur noch ${formatMb(f.freeBytes)} frei für Sicherungen (${f.path}).` });
      }
    }

    // Datenschutz: Sicherungen außer Haus nur verschlüsselt, Datenlaufwerk mit BitLocker
    if (c.backup.secondFolder.trim() && !c.backupKey) {
      add({
        id: 'second-unencrypted',
        level: 'error',
        title: 'Sicherungen unverschlüsselt',
        detail: 'Für den zweiten Speicherort ist ein Sicherungspasswort Pflicht – sonst sind die Daten bei Verlust der Festplatte lesbar.',
      });
    }
    const drive = driveOf(this.dataDir);
    const enc = this.driveEncryption(drive);
    if (enc === 'off' || enc === 'suspended') {
      add({
        id: `bitlocker-${enc}-${drive}`,
        level: 'warn',
        title: enc === 'off' ? `BitLocker ist auf Laufwerk ${drive} aus` : `BitLocker ist auf Laufwerk ${drive} angehalten`,
        detail: 'Bei Diebstahl des Rechners oder der Festplatte wären die Daten lesbar. BitLocker in den Windows-Einstellungen einschalten (bei Windows Home: „Geräteverschlüsselung“).',
        dismissible: true,
      });
    }
    return opts.includeDismissed ? issues : issues.filter((i) => !(i.dismissible && c.dismissed.includes(i.id)));
  }

  setDismissed(id: string, dismissed: boolean): void {
    const set = new Set(this.config.dismissed);
    if (dismissed) set.add(id);
    else set.delete(id);
    this.config.dismissed = [...set].slice(-50);
    this.writeConfig();
  }

  /** Sicherung in alle eingestellten Ordner schreiben, prüfen und alte aufräumen. */
  backupNow(reason = ''): BackupFile[] {
    const folders = this.backupFolders();
    if (!folders.length) throw new Error('Kein Sicherungsordner eingestellt.');
    try {
      const sqlite = snapshotDatabase(this.db);
      const data = encodeBackup(sqlite, {
        key: this.config.backupKey,
        appVersion: this.appVersion,
        schema: schemaVersion(this.db),
      });
      // Probe: lässt sich die Sicherung wieder lesen?
      verifySqlite(decodeBackup(data, { key: this.config.backupKey }).sqlite);
      const name = backupFileName(new Date(), reason);
      const written: BackupFile[] = [];
      const errors: string[] = [];
      for (const folder of folders) {
        try {
          checkBackupFolder(folder, 'Sicherungsordner');
          fs.mkdirSync(folder, { recursive: true });
          writeFileAtomic(path.join(folder, name), data);
          pruneBackups(folder, this.config.backup);
          written.push({ name, folder, size: data.length, createdAt: new Date().toISOString(), encrypted: Boolean(this.config.backupKey) });
        } catch (err) {
          errors.push(`${folder}: ${(err as Error).message}`);
        }
      }
      if (!written.length) throw new Error(errors.join('; '));
      const at = new Date().toISOString();
      this.config.lastBackupAt = at;
      for (const w of written) this.config.folderBackups[w.folder] = at;
      this.backupRevision = this.revision;
      this.config.lastError = errors.length ? `Nicht alle Ordner erreichbar: ${errors.join('; ')}` : null;
      this.config.lastErrorKind = errors.length ? 'partial' : null;
      this.writeConfig();
      this.log(`Sicherung erstellt: ${name}`);
      return written;
    } catch (err) {
      this.config.lastError = (err as Error).message;
      this.config.lastErrorKind = 'failed';
      this.writeConfig();
      this.log(`Sicherung fehlgeschlagen: ${(err as Error).message}`);
      throw err;
    }
  }

  /**
   * Automatisch sichern, wenn das eingestellte Intervall abgelaufen ist – oder sobald ein
   * Speicherort wieder erreichbar ist, der länger nicht gesichert wurde (externe Festplatte
   * angeschlossen).
   */
  backupIfDue(now = Date.now()): boolean {
    const hours = this.config.backup.intervalHours;
    if (!hours || !this.backupFolders().length) return false;
    const due = (iso: string | null | undefined) => !iso || now - Date.parse(iso) >= hours * HOUR;
    const folderDue = this.backupFolders().some((f) => due(this.config.folderBackups[f]) && folderReachable(f));
    if (!due(this.config.lastBackupAt) && !folderDue) return false;
    try {
      this.backupNow();
      return true;
    } catch {
      return false;
    }
  }

  private startScheduler(): void {
    // kurz nach dem Start und danach alle 10 Minuten prüfen
    const first = setTimeout(() => this.backupIfDue(), 60_000);
    first.unref();
    this.timer = setInterval(() => this.backupIfDue(), 10 * 60_000);
    this.timer.unref();
  }

  updateBackupSettings(patch: Partial<Omit<BackupSettings, 'encrypted'>>): void {
    this.config.backup = { ...this.config.backup, ...patch };
    this.writeConfig();
  }

  setBackupPassword(password: string | null): void {
    this.config.backupKey = password ? deriveBackupKey(password) : null;
    this.writeConfig();
  }

  /** Sicherung einspielen: vorher wird der aktuelle Stand gesichert. Alle Anmeldungen enden. */
  restore(data: Buffer, password: string | null): { createdAt: string } {
    const { sqlite, header } = decodeBackup(data, { key: this.config.backupKey, password });
    verifySqlite(sqlite);
    if (header.schema > SCHEMA_VERSION) throw new Error('Diese Sicherung stammt von einer neueren Programmversion.');
    this.backupNow('vor-wiederherstellung');
    this.db.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(this.dbFile + suffix, { force: true });
    writeFileAtomic(this.dbFile, sqlite);
    this.db = openDatabase(this.dbFile);
    migrate(this.db);
    seedDefaults(this.db);
    this.db.exec('DELETE FROM sessions');
    this.bump();
    this.log(`Sicherung vom ${header.createdAt} eingespielt`);
    return { createdAt: header.createdAt };
  }

  restoreFromFolder(name: string, password: string | null): { createdAt: string } {
    if (path.basename(name) !== name) throw new Error('Ungültiger Dateiname.');
    for (const folder of this.backupFolders()) {
      const file = path.join(folder, name);
      if (fs.existsSync(file)) return this.restore(fs.readFileSync(file), password);
    }
    throw new Error('Sicherung nicht gefunden.');
  }

  /** Sicherung aus einer im Dateidialog gewählten Datei einspielen (beliebige Größe). */
  restoreFromPicked(id: string, password: string | null): { createdAt: string } {
    const file = this.pickedFile(id);
    if (!file || !fs.existsSync(file)) throw new Error('Die gewählte Datei ist nicht mehr verfügbar. Bitte erneut auswählen.');
    return this.restore(fs.readFileSync(file), password);
  }

  serverInfo(): ServerInfo {
    return { appVersion: this.appVersion, dataDir: this.dataDir };
  }

  /** Beenden: bei ungesicherten Änderungen vorher sichern. */
  async close(opts: { backup?: boolean } = {}): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (opts.backup && this.revision !== this.backupRevision) {
      try {
        this.backupNow('beim-beenden');
      } catch {
        // Fehler steht in lastError
        this.closeBackupFailed = true;
      }
    }
    this.db.close();
  }
}
