/**
 * MatBew für Windows (Electron).
 *
 * Alle Daten liegen ausschließlich auf diesem Rechner (Datenordner unter C:\ProgramData\MatBew).
 * Das Programm öffnet keinen Netzwerkdienst und baut keine Verbindungen zu anderen Rechnern auf:
 * Der Datenkern (server/core.ts) läuft im Programm selbst, die Oberfläche erreicht ihn nur über
 * die Programm-Brücke (IPC).
 *
 * Die Oberfläche (dist/) läuft abgeschottet (contextIsolation, sandbox) und erreicht Daten und
 * System nur über die wenigen, geprüften Funktionen in preload.cjs.
 */
import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DriveEncryption } from '../shared/types';
import type { ApiResponse } from '../server/api';
import { Core } from '../server/core';

declare const __APP_VERSION__: string;

const SCHEME = 'app';
const HOST = 'matbew';
const ORIGIN = `${SCHEME}://${HOST}`;
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PRELOAD = path.join(ROOT, 'desktop', 'preload.cjs');
const ICON = path.join(ROOT, 'desktop', 'icon.png');

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// Nur für automatische Tests: eigener Programm- und Datenordner
if (process.env.MATBEW_USER_DATA_DIR) app.setPath('userData', process.env.MATBEW_USER_DATA_DIR);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// ---------------------------------------------------------------------------
// Programmeinstellungen (je Rechner)
// ---------------------------------------------------------------------------

interface SerialChoice {
  portName: string;
  displayName: string;
}

interface ProgramConfig {
  serial?: SerialChoice | null;
}

const configFile = () => path.join(app.getPath('userData'), 'matbew-programm.json');

function readConfig(): ProgramConfig {
  try {
    const stored = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Partial<ProgramConfig>;
    return { serial: stored.serial ?? null };
  } catch {
    return {};
  }
}

function writeConfig(next: ProgramConfig): void {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  const tmp = `${configFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, configFile());
  config = next;
}

let config: ProgramConfig = {};
let core: Core | null = null;
let coreError: string | null = null;
let mainWindow: BrowserWindow | null = null;
let quitting = false;

/** Fester, lokaler Datenordner – für alle Windows-Benutzer dieses Rechners derselbe. */
function dataDir(): string {
  if (process.env.MATBEW_DATA_DIR) return path.resolve(process.env.MATBEW_DATA_DIR); // nur für automatische Tests
  const base = process.platform === 'win32' && process.env.PROGRAMDATA ? process.env.PROGRAMDATA : app.getPath('userData');
  return path.join(base, 'MatBew', 'Daten');
}

function log(message: string): void {
  try {
    const file = path.join(app.getPath('userData'), 'matbew.log');
    const line = `${new Date().toISOString()} ${message}\n`;
    fs.appendFileSync(file, line, 'utf8');
    if (fs.statSync(file).size > 2_000_000) fs.renameSync(file, `${file}.alt`);
  } catch {
    // Protokoll ist nicht kritisch
  }
}

/**
 * Beim ersten Start unter Windows: C:\ProgramData\MatBew anlegen und der Gruppe „Benutzer“
 * Änderungsrechte geben. Sonst könnten andere Windows-Konten dieses Rechners die Datenbank nur
 * lesen (ProgramData gibt Fremden standardmäßig nur Leserechte auf Dateien).
 */
function prepareDataDir(): void {
  if (process.platform !== 'win32' || process.env.MATBEW_DATA_DIR || !process.env.PROGRAMDATA) return;
  const base = path.join(process.env.PROGRAMDATA, 'MatBew');
  if (fs.existsSync(base)) return;
  fs.mkdirSync(dataDir(), { recursive: true });
  try {
    // S-1-5-32-545 = Gruppe „Benutzer“ (sprachunabhängig); (OI)(CI) = gilt auch für neue Dateien/Ordner
    execFileSync('icacls', [base, '/grant', '*S-1-5-32-545:(OI)(CI)M', '/T', '/Q'], { windowsHide: true, timeout: 30_000 });
  } catch (err) {
    log(`Rechte für den Datenordner konnten nicht gesetzt werden: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// BitLocker-Status der Laufwerke (ohne Administratorrechte, über die Windows-Shell)
// ---------------------------------------------------------------------------

const encryption = new Map<string, { state: DriveEncryption; at: number }>();
const pendingChecks = new Set<string>();

/**
 * System.Volume.BitLockerProtection: 1 = an, 2 = aus, 3 = wird verschlüsselt, 4 = wird entschlüsselt,
 * 5 = angehalten, 6 = an (gesperrt). Ohne BitLocker (z. B. Windows Home) bleibt der Wert leer.
 */
function checkEncryption(drive: string): void {
  if (process.platform !== 'win32' || !/^[A-Z]:$/.test(drive) || pendingChecks.has(drive)) return;
  pendingChecks.add(drive);
  const script = `$v = (New-Object -ComObject Shell.Application).NameSpace('${drive}').Self.ExtendedProperty('System.Volume.BitLockerProtection'); if ($null -eq $v) { 'x' } else { [string]$v }`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 20_000 }, (err, stdout) => {
    pendingChecks.delete(drive);
    const v = err ? '' : String(stdout).trim();
    const state: DriveEncryption = ['1', '3', '6'].includes(v) ? 'on' : ['2', '4'].includes(v) ? 'off' : v === '5' ? 'suspended' : 'unknown';
    encryption.set(drive, { state, at: Date.now() });
  });
}

/** Zwischengespeicherter Stand; im Hintergrund alle 30 Minuten neu abgefragt. */
function driveEncryption(drive: string): DriveEncryption {
  const cached = encryption.get(drive);
  if (!cached || Date.now() - cached.at > 30 * 60_000) checkEncryption(drive);
  return cached?.state ?? 'unknown';
}

/** Im Dateidialog gewählte Sicherungsdateien: Kennung → Pfad (die Oberfläche sieht nur die Kennung). */
const pickedFiles = new Map<string, string>();

function startCore(): void {
  coreError = null;
  try {
    prepareDataDir();
    core = Core.open({ dataDir: dataDir(), appVersion: __APP_VERSION__, log, driveEncryption, pickedFile: (id) => pickedFiles.get(id) ?? null });
    driveEncryption(path.parse(dataDir()).root.slice(0, 2).toUpperCase());
  } catch (err) {
    core = null;
    coreError = (err as Error).message;
    log(`Datenbank konnte nicht geöffnet werden: ${coreError}`);
  }
}

// ---------------------------------------------------------------------------
// Fenster
// ---------------------------------------------------------------------------

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    title: 'MatBew',
    show: false,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenu(null);
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      mainWindow?.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(`${ORIGIN}/index.html`);
}

function showWindow(): void {
  if (!mainWindow) createMainWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) {
      mainWindow.maximize();
      mainWindow.show();
    }
    mainWindow.focus();
  }
}

async function quit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  try {
    // Bei ungesicherten Änderungen beim Beenden noch eine Sicherung anlegen
    await core?.close({ backup: true });
    if (core?.closeBackupFailed) {
      dialog.showMessageBoxSync({
        type: 'warning',
        title: 'MatBew – Sicherung fehlgeschlagen',
        message: 'Die Sicherung beim Beenden ist fehlgeschlagen.',
        detail: `${core.config.lastError ?? ''}\n\nBitte beim nächsten Start unter Einstellungen → Datensicherung prüfen.`,
        buttons: ['OK'],
      });
    }
  } catch (err) {
    log(`Fehler beim Beenden: ${(err as Error).message}`);
  }
  core = null;
  app.exit(0);
}

// ---------------------------------------------------------------------------
// Funktionen für die Oberfläche (über preload.cjs)
// ---------------------------------------------------------------------------

function fromApp(event: IpcMainInvokeEvent): void {
  if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('Nicht erlaubt.');
}

function handle<A extends unknown[]>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    fromApp(event);
    return fn(event, ...(args as A));
  });
}

function state() {
  return { version: __APP_VERSION__, dataDir: dataDir(), error: coreError };
}

const FILE_NAME_RE = /^[\w äöüÄÖÜß.,()+-]{1,150}\.(csv|pdf|mbk|json|png|jpg|jpeg|webp)$/i;

function registerIpc(): void {
  handle('mb:state', () => state());

  handle('mb:api', async (_event, method: unknown, apiPath: unknown, body: unknown, token: unknown): Promise<ApiResponse> => {
    if (typeof method !== 'string' || typeof apiPath !== 'string' || !apiPath.startsWith('/')) {
      return { status: 400, body: { error: 'Ungültige Anfrage.' } };
    }
    if (!core) return { status: 503, body: { error: coreError ?? 'Die Datenbank ist nicht geöffnet.' } };
    return core.handle({ method, path: apiPath, body, token: typeof token === 'string' ? token : undefined, client: 'lokal' });
  });

  handle('mb:choose-folder', async (_event, title: unknown, defaultPath: unknown) => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: typeof title === 'string' ? title : 'Ordner wählen',
      defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  handle('mb:save-file', async (_event, opts: unknown) => {
    const o = (opts ?? {}) as { defaultName?: unknown; content?: unknown };
    const name = typeof o.defaultName === 'string' && FILE_NAME_RE.test(o.defaultName) ? o.defaultName : 'MatBew-Export.csv';
    const ext = path.extname(name).slice(1).toLowerCase();
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (typeof o.content === 'string') fs.writeFileSync(result.filePath, o.content, 'utf8');
    else if (o.content instanceof Uint8Array) fs.writeFileSync(result.filePath, o.content);
    else throw new Error('Ungültiger Inhalt.');
    return result.filePath;
  });

  // Beleg (z. B. PDF der Werkstatt) im Standardprogramm öffnen, etwa zum Ansehen oder Drucken.
  // Dafür kurz als Datei im Temp-Ordner abgelegt; der Ordner wird beim Beenden geleert.
  handle('mb:open-document', async (_event, opts: unknown) => {
    const o = (opts ?? {}) as { name?: unknown; content?: unknown };
    if (!(o.content instanceof Uint8Array) || o.content.length > 64 * 1024 * 1024) throw new Error('Ungültiger Inhalt.');
    const name = typeof o.name === 'string' && FILE_NAME_RE.test(o.name) ? o.name : '';
    if (!/\.(pdf|jpe?g|png|webp)$/i.test(name)) throw new Error('Dateityp nicht erlaubt.');
    const dir = path.join(documentTempDir(), randomUUID());
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, o.content);
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    return true;
  });

  handle('mb:open-backup-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Sicherung auswählen',
      filters: [{ name: 'MatBew-Sicherung', extensions: ['mbk'] }],
      properties: ['openFile'],
    });
    const file = result.canceled ? undefined : result.filePaths[0];
    if (!file) return null;
    // Nur die zuletzt gewählte Datei merken; eingelesen wird sie erst beim Wiederherstellen im Datenkern.
    pickedFiles.clear();
    const id = randomUUID();
    pickedFiles.set(id, file);
    return { name: path.basename(file), size: fs.statSync(file).size, picked: id };
  });

  const clampMargin = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(30, n) : 0;
  };

  handle('mb:printers', async (event) => {
    const printers = await event.sender.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean((p as { isDefault?: boolean }).isDefault) }));
  });

  handle('mb:print', (event, opts: unknown) => {
    const o = (opts ?? {}) as { widthMm?: unknown; heightMm?: unknown; marginMm?: unknown; landscape?: unknown; silent?: unknown; deviceName?: unknown; copies?: unknown };
    const w = Number(o.widthMm);
    const h = Number(o.heightMm);
    const pageSize = w > 5 && h > 5 && w < 1000 && h < 1000 ? { width: Math.round(w * 1000), height: Math.round(h * 1000) } : 'A4';
    const marginMm = clampMargin(o.marginMm);
    // Ränder für den Druckauftrag in Pixeln (96 dpi)
    const px = Math.round((marginMm / 25.4) * 96);
    return new Promise((resolve) => {
      event.sender.print(
        {
          silent: o.silent === true,
          printBackground: true,
          margins: marginMm > 0 ? { marginType: 'custom', top: px, bottom: px, left: px, right: px } : { marginType: 'none' },
          pageSize,
          landscape: o.landscape === true,
          copies: Math.min(20, Math.max(1, Math.round(Number(o.copies) || 1))),
          ...(typeof o.deviceName === 'string' && o.deviceName ? { deviceName: o.deviceName } : {}),
        },
        (success, reason) => resolve(success ? { ok: true } : { ok: false, error: reason === 'cancelled' ? '' : reason || 'Unbekannter Fehler' }),
      );
    });
  });

  handle('mb:print-pdf', async (event, opts: unknown) => {
    const o = (opts ?? {}) as { defaultName?: unknown; widthMm?: unknown; heightMm?: unknown; marginMm?: unknown; landscape?: unknown };
    const name = typeof o.defaultName === 'string' && FILE_NAME_RE.test(o.defaultName) ? o.defaultName : 'MatBew.pdf';
    const w = Number(o.widthMm);
    const h = Number(o.heightMm);
    const m = clampMargin(o.marginMm) / 25.4;
    const pdf = await event.sender.printToPDF({
      printBackground: true,
      preferCSSPageSize: false,
      landscape: o.landscape === true,
      margins: { top: m, bottom: m, left: m, right: m },
      pageSize: w > 5 && h > 5 ? { width: w / 25.4, height: h / 25.4 } : 'A4',
    });
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, pdf);
    return result.filePath;
  });

  handle('mb:open-data-folder', async () => {
    await shell.openPath(dataDir());
    return true;
  });

  handle('mb:get-autostart', () => app.getLoginItemSettings().openAtLogin);
  handle('mb:set-autostart', (_event, on: unknown) => {
    app.setLoginItemSettings({ openAtLogin: on === true });
    return app.getLoginItemSettings().openAtLogin;
  });

  // Serieller Scanner (COM-Port, z. B. Bluetooth-SPP oder USB-Seriell)
  handle('mb:serial-select', (_event, portId: unknown) => {
    const pending = pendingSerial;
    pendingSerial = null;
    if (!pending) return false;
    const port = pending.ports.find((p) => p.portId === portId);
    if (port) writeConfig({ ...config, serial: { portName: port.portName, displayName: port.displayName || port.portName } });
    pending.callback(port ? port.portId : '');
    return Boolean(port);
  });
  handle('mb:serial-config', () => config.serial ?? null);
  handle('mb:serial-forget', () => {
    writeConfig({ ...config, serial: null });
    return true;
  });
}

interface SerialPortInfo {
  portId: string;
  portName: string;
  displayName?: string;
  vendorId?: string;
  productId?: string;
}

let pendingSerial: { ports: SerialPortInfo[]; callback: (portId: string) => void } | null = null;

function setupSerial(): void {
  // navigator.serial.requestPort(): Liste an die Oberfläche geben, dort wählt der Nutzer
  session.defaultSession.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    pendingSerial?.callback('');
    const ports = (portList as SerialPortInfo[]).map((p) => ({
      portId: p.portId,
      portName: p.portName,
      displayName: p.displayName ?? p.portName,
      vendorId: p.vendorId,
      productId: p.productId,
    }));
    pendingSerial = { ports, callback };
    webContents.send('mb:serial-ports', ports);
  });
  // Nur der zuletzt gewählte Port gilt als erlaubt → navigator.serial.getPorts() liefert genau ihn
  // (so verbindet sich der Scanner nach einem Neustart automatisch wieder).
  session.defaultSession.setDevicePermissionHandler((details) => {
    if (details.deviceType !== 'serial' || !details.origin.startsWith(ORIGIN)) return false;
    const device = details.device as { portName?: string };
    return Boolean(config.serial && device.portName === config.serial.portName);
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

app.on('second-instance', () => showWindow());

/** Temp-Ordner für geöffnete Belege (beim Start und Beenden geleert). */
const documentTempDir = () => path.join(app.getPath('temp'), 'MatBew-Belege');
const clearDocumentTemp = () => {
  try {
    fs.rmSync(documentTempDir(), { recursive: true, force: true });
  } catch {
    // Datei noch im Viewer geöffnet – beim nächsten Start erneut
  }
};

app.on('will-quit', clearDocumentTemp);

app.on('before-quit', (event) => {
  if (!quitting) {
    event.preventDefault();
    void quit();
  }
});

app.whenReady().then(() => {
  clearDocumentTemp();
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.host !== HOST) return new Response('Nicht gefunden', { status: 404 });
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(DIST, relative));
    if (!file.startsWith(DIST + path.sep)) return new Response('Nicht gefunden', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const allowed = new Set(['serial', 'clipboard-sanitized-write', 'fullscreen']);
  // Kamera zum Scannen (nur Bild, kein Mikrofon); die Bilder bleiben im Programm
  const videoOnly = (types: string[] | undefined) => Array.isArray(types) && types.length > 0 && types.every((t) => t === 'video');
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const fromApp = (details.requestingUrl ?? wc.getURL()).startsWith(`${ORIGIN}/`);
    if (permission === 'media') return callback(fromApp && videoOnly((details as { mediaTypes?: string[] }).mediaTypes));
    callback(allowed.has(permission) && fromApp);
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (!requestingOrigin.startsWith(ORIGIN)) return false;
    if (permission === 'media') return (details as { mediaType?: string }).mediaType !== 'audio';
    return allowed.has(permission);
  });
  // Die Oberfläche darf keine Verbindungen ins Netz aufbauen (Daten laufen über die Programm-Brücke)
  const distUrl = `${pathToFileURL(DIST).toString()}/`;
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const { url } = details;
    const ok = url.startsWith(`${ORIGIN}/`) || url.startsWith(distUrl) || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('devtools:');
    callback({ cancel: !ok });
  });
  setupSerial();
  registerIpc();

  config = readConfig();
  startCore();
  createMainWindow();
});

app.on('window-all-closed', () => void quit());
