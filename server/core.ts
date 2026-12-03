/**
 * Der Datenserver: hält die Datenbank, beantwortet Anfragen (vom eigenen Programmfenster
 * direkt, von anderen Arbeitsplätzen über HTTPS) und kümmert sich um die Datensicherung.
 *
 * Datenordner:
 *   matbew.sqlite (+ -wal/-shm)   Datenbank
 *   server-config.json            Einstellungen dieses Servers (Sicherung, Netzwerk, Zählerstände)
 *   tls/                          Zertifikat und Schlüssel für HTTPS
 *   Sicherungen/                  Standardordner für Sicherungen
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackupFile, BackupSettings, BackupStatus, ServerInfo } from '../shared/types';
import { createRouter, type ApiRequest, type ApiResponse } from './api';
import {
  backupFileName,
  decodeBackup,
  deriveBackupKey,
  encodeBackup,
  listBackupFiles,
  pruneBackups,
  snapshotDatabase,
  verifySqlite,
  writeFileAtomic,
  type BackupKey,
} from './backup';
import type { HighWaterStore } from './common';
import { migrate, openDatabase, SCHEMA_VERSION, schemaVersion, type DB } from './db';
import { ensureCertificate, listen, localAddresses, shortFingerprint, type Listener, type TlsMaterial } from './http';
import { seedDefaults } from './meta';

export const DB_FILE = 'matbew.sqlite';
export const DEFAULT_PORT = 47800;

export interface ServerConfig {
  serverName: string;
  backup: Omit<BackupSettings, 'encrypted'>;
  backupKey: BackupKey | null;
  lastBackupAt: string | null;
  lastError: string | null;
  highWater: Record<string, number>;
  network: { enabled: boolean; port: number };
}

export interface CoreOptions {
  dataDir: string;
  appVersion: string;
  log?: (message: string) => void;
  /** Automatische Sicherungen planen (in Tests aus). */
  scheduler?: boolean;
}

function defaultConfig(dataDir: string): ServerConfig {
  return {
    serverName: os.hostname(),
    backup: { intervalHours: 24, keep: 30, folder: path.join(dataDir, 'Sicherungen'), secondFolder: '' },
    backupKey: null,
    lastBackupAt: null,
    lastError: null,
    highWater: {},
    network: { enabled: false, port: DEFAULT_PORT },
  };
}

export class Core {
  db: DB;
  config: ServerConfig;
  /** Zählt jede Änderung – Arbeitsplätze laden Listen neu, wenn sich der Wert ändert. */
  revision = 1;
  /** Stand der letzten Sicherung in dieser Sitzung (für „Sicherung beim Beenden“). */
  private backupRevision = 1;
  readonly dataDir: string;
  readonly appVersion: string;
  readonly highWater: HighWaterStore;
  private readonly log: (m: string) => void;
  private readonly route: (req: ApiRequest) => Promise<ApiResponse>;
  private timer: NodeJS.Timeout | null = null;
  private listener: Listener | null = null;
  private tls: TlsMaterial | null = null;
  private networkError: string | null = null;
  /** Fehlversuche bei der Anmeldung je Absender (Schutz gegen Durchprobieren). */
  readonly loginFailures = new Map<string, { count: number; since: number }>();

  private constructor(opts: CoreOptions) {
    this.dataDir = opts.dataDir;
    this.appVersion = opts.appVersion;
    this.log = opts.log ?? (() => undefined);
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
        ...base,
        ...stored,
        backup: { ...base.backup, ...(stored.backup ?? {}) },
        network: { ...base.network, ...(stored.network ?? {}) },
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

  backupStatus(): BackupStatus {
    const files = this.backupFolders().flatMap((f) => listBackupFiles(f));
    let databaseSize = 0;
    try {
      databaseSize = fs.statSync(this.dbFile).size;
    } catch {
      // ignorieren
    }
    return {
      settings: { ...this.config.backup, encrypted: Boolean(this.config.backupKey) },
      lastBackupAt: this.config.lastBackupAt,
      lastError: this.config.lastError,
      files: files.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      dataDir: this.dataDir,
      databaseSize,
    };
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
          fs.mkdirSync(folder, { recursive: true });
          writeFileAtomic(path.join(folder, name), data);
          pruneBackups(folder, this.config.backup.keep);
          written.push({ name, folder, size: data.length, createdAt: new Date().toISOString(), encrypted: Boolean(this.config.backupKey) });
        } catch (err) {
          errors.push(`${folder}: ${(err as Error).message}`);
        }
      }
      if (!written.length) throw new Error(errors.join('; '));
      this.config.lastBackupAt = new Date().toISOString();
      this.backupRevision = this.revision;
      this.config.lastError = errors.length ? `Nicht alle Ordner erreichbar: ${errors.join('; ')}` : null;
      this.writeConfig();
      this.log(`Sicherung erstellt: ${name}`);
      return written;
    } catch (err) {
      this.config.lastError = (err as Error).message;
      this.writeConfig();
      this.log(`Sicherung fehlgeschlagen: ${(err as Error).message}`);
      throw err;
    }
  }

  /** Automatisch sichern, wenn das eingestellte Intervall abgelaufen ist. */
  backupIfDue(now = Date.now()): boolean {
    const hours = this.config.backup.intervalHours;
    if (!hours || !this.backupFolders().length) return false;
    const last = this.config.lastBackupAt ? Date.parse(this.config.lastBackupAt) : 0;
    if (now - last < hours * 3_600_000) return false;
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

  // -------------------------------------------------------------------------
  // Netzwerk
  // -------------------------------------------------------------------------

  async startNetwork(): Promise<void> {
    await this.stopNetwork();
    this.networkError = null;
    if (!this.config.network.enabled) return;
    try {
      this.tls ??= await ensureCertificate(path.join(this.dataDir, 'tls'), this.config.serverName);
      this.listener = await listen((req) => this.handle(req), { port: this.config.network.port, tls: this.tls });
      this.log(`Netzwerkzugang aktiv auf Port ${this.listener.port}`);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      this.networkError =
        e.code === 'EADDRINUSE' ? `Port ${this.config.network.port} ist bereits belegt.` : `Netzwerkzugang nicht möglich: ${e.message}`;
      this.log(this.networkError);
    }
  }

  async stopNetwork(): Promise<void> {
    if (this.listener) {
      await this.listener.close();
      this.listener = null;
    }
  }

  async setNetwork(patch: Partial<ServerConfig['network']>): Promise<void> {
    this.config.network = { ...this.config.network, ...patch };
    this.writeConfig();
    await this.startNetwork();
  }

  async fingerprint(): Promise<string> {
    this.tls ??= await ensureCertificate(path.join(this.dataDir, 'tls'), this.config.serverName);
    return this.tls.fingerprint;
  }

  serverInfo(): ServerInfo {
    return {
      appVersion: this.appVersion,
      serverName: this.config.serverName,
      dataDir: this.dataDir,
      network: {
        enabled: Boolean(this.listener),
        port: this.listener?.port ?? this.config.network.port,
        addresses: localAddresses(),
        fingerprint: this.tls ? shortFingerprint(this.tls.fingerprint) : null,
        error: this.networkError,
      },
    };
  }

  /** Beenden: bei ungesicherten Änderungen vorher sichern. */
  async close(opts: { backup?: boolean } = {}): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.stopNetwork();
    if (opts.backup && this.revision !== this.backupRevision) {
      try {
        this.backupNow('beim-beenden');
      } catch {
        // Fehler steht in lastError
      }
    }
    this.db.close();
  }
}
