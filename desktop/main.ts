/**
 * MatBew für Windows (Electron).
 *
 * Zwei Betriebsarten – beim ersten Start gewählt:
 * - **Server** („Dieser PC speichert die Daten“): Der Datenserver läuft in diesem Programm,
 *   die Datenbank liegt im gewählten Datenordner. Optional dürfen sich weitere Arbeitsplätze
 *   per HTTPS verbinden.
 * - **Arbeitsplatz** („Mit Server verbinden“): Alle Daten liegen auf dem Server, dieses Programm
 *   zeigt sie nur an. Die Verbindung vertraut genau dem beim Einrichten bestätigten Zertifikat.
 *
 * Die Oberfläche (dist/) läuft abgeschottet (contextIsolation, sandbox) und erreicht Daten und
 * System nur über die wenigen, geprüften Funktionen in preload.cjs.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, Tray, nativeImage, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ApiResponse } from '../server/api';
import { Core, DEFAULT_PORT } from '../server/core';
import { shortFingerprint } from '../server/http';
import { parseAddress, probeCertificate, remoteRequest, type RemoteTarget } from '../server/remoteClient';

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

// Nur für automatische Tests: eigener Programmordner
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
  mode: 'server' | 'client' | null;
  server?: { dataDir: string };
  client?: RemoteTarget & { serverName: string };
  serial?: SerialChoice | null;
}

const configFile = () => path.join(app.getPath('userData'), 'matbew-programm.json');

function readConfig(): ProgramConfig {
  try {
    return { mode: null, ...(JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Partial<ProgramConfig>) };
  } catch {
    return { mode: null };
  }
}

function writeConfig(next: ProgramConfig): void {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  const tmp = `${configFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, configFile());
  config = next;
}

let config: ProgramConfig = { mode: null };
let core: Core | null = null;
let coreError: string | null = null;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function defaultDataDir(): string {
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

async function startCore(dataDir: string): Promise<void> {
  coreError = null;
  try {
    core = Core.open({ dataDir, appVersion: __APP_VERSION__, log });
    await core.startNetwork();
  } catch (err) {
    core = null;
    coreError = (err as Error).message;
    log(`Datenserver konnte nicht starten: ${coreError}`);
  }
  updateTray();
}

// ---------------------------------------------------------------------------
// Fenster
// ---------------------------------------------------------------------------

function createMainWindow(show = true): void {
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
    if (!show) return;
    mainWindow?.maximize();
    mainWindow?.show();
  });
  // Server mit Netzwerkzugang: Fenster schließen = im Hintergrund weiterlaufen (Infobereich)
  mainWindow.on('close', (event) => {
    if (!quitting && config.mode === 'server' && core?.serverInfo().network.enabled) {
      event.preventDefault();
      mainWindow?.hide();
      updateTray(true);
    }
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

function updateTray(hint = false): void {
  const needed = config.mode === 'server' && Boolean(core?.serverInfo().network.enabled);
  if (!needed) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('MatBew – Datenserver läuft');
    tray.on('double-click', showWindow);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'MatBew öffnen', click: showWindow },
        { type: 'separator' },
        { label: 'Beenden (Server stoppen)', click: () => void quit() },
      ]),
    );
  }
  if (hint && process.platform === 'win32') {
    tray.displayBalloon({
      title: 'MatBew läuft weiter',
      content: 'Der Datenserver bleibt für die anderen Arbeitsplätze erreichbar. Beenden über das Symbol im Infobereich.',
      iconType: 'info',
    });
  }
}

async function quit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  try {
    // Bei ungesicherten Änderungen beim Beenden noch eine Sicherung anlegen
    await core?.close({ backup: true });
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
  return {
    mode: config.mode,
    version: __APP_VERSION__,
    defaultDataDir: defaultDataDir(),
    dataDir: config.mode === 'server' ? config.server?.dataDir ?? null : null,
    serverError: coreError,
    client:
      config.mode === 'client' && config.client
        ? {
            host: config.client.host,
            port: config.client.port,
            serverName: config.client.serverName,
            fingerprint: shortFingerprint(config.client.fingerprint),
          }
        : null,
  };
}

const probes = new Map<string, { certPem: string; fingerprint: string }>();

const FILE_NAME_RE = /^[\w äöüÄÖÜß.,()+-]{1,150}\.(csv|pdf|mbk|json|png)$/i;

function registerIpc(): void {
  handle('mb:state', () => state());

  handle('mb:api', async (_event, method: unknown, apiPath: unknown, body: unknown, token: unknown): Promise<ApiResponse> => {
    if (typeof method !== 'string' || typeof apiPath !== 'string' || !apiPath.startsWith('/')) {
      return { status: 400, body: { error: 'Ungültige Anfrage.' } };
    }
    const req = { method, path: apiPath, body, token: typeof token === 'string' ? token : undefined };
    if (config.mode === 'server') {
      if (!core) return { status: 503, body: { error: coreError ?? 'Der Datenserver ist nicht gestartet.' } };
      return core.handle({ ...req, client: 'lokal' });
    }
    if (config.mode === 'client' && config.client) {
      try {
        return await remoteRequest(config.client, req, apiPath.startsWith('/backups/restore') ? 300_000 : 30_000);
      } catch (err) {
        return { status: 0, body: { error: (err as Error).message } };
      }
    }
    return { status: 503, body: { error: 'MatBew ist noch nicht eingerichtet.' } };
  });

  handle('mb:setup-server', async (_event, opts: unknown) => {
    const dataDir = typeof (opts as { dataDir?: unknown })?.dataDir === 'string' ? (opts as { dataDir: string }).dataDir : defaultDataDir();
    if (!path.isAbsolute(dataDir)) throw new Error('Bitte einen vollständigen Ordnerpfad angeben.');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK);
    writeConfig({ ...config, mode: 'server', server: { dataDir } });
    await core?.close();
    await startCore(dataDir);
    if (coreError) throw new Error(coreError);
    return state();
  });

  handle('mb:probe-server', async (_event, address: unknown) => {
    const { host, port } = parseAddress(String(address ?? ''), DEFAULT_PORT);
    const probe = await probeCertificate(host, port);
    const target = { host, port, ...probe };
    const hello = await remoteRequest(target, { method: 'GET', path: '/hello' }, 10_000);
    const body = hello.body as { app?: string; serverName?: string; version?: string; needsSetup?: boolean };
    if (hello.status !== 200 || body?.app !== 'MatBew') throw new Error('Unter dieser Adresse läuft kein MatBew-Server.');
    probes.set(`${host}:${port}`, probe);
    return { host, port, fingerprint: shortFingerprint(probe.fingerprint), serverName: body.serverName ?? host, version: body.version ?? '', needsSetup: Boolean(body.needsSetup) };
  });

  handle('mb:connect-server', (_event, opts: unknown) => {
    const o = (opts ?? {}) as { host?: unknown; port?: unknown; serverName?: unknown };
    const key = `${String(o.host)}:${Number(o.port)}`;
    const probe = probes.get(key);
    if (!probe) throw new Error('Bitte die Verbindung zuerst prüfen.');
    writeConfig({
      ...config,
      mode: 'client',
      client: { host: String(o.host), port: Number(o.port), serverName: String(o.serverName ?? o.host).slice(0, 100), ...probe },
    });
    return state();
  });

  handle('mb:reset-mode', async () => {
    // Nur die Verbindung/Betriebsart dieses Rechners wird zurückgesetzt – keine Daten gelöscht.
    await core?.close({ backup: true });
    core = null;
    const { client: _c, ...rest } = config;
    writeConfig({ ...rest, mode: null });
    updateTray();
    return state();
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

  handle('mb:open-backup-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Sicherung auswählen',
      filters: [{ name: 'MatBew-Sicherung', extensions: ['mbk'] }],
      properties: ['openFile'],
    });
    const file = result.canceled ? undefined : result.filePaths[0];
    if (!file) return null;
    const size = fs.statSync(file).size;
    if (size > 110 * 1024 * 1024) throw new Error('Datei zu groß. Bitte in den Sicherungsordner des Servers legen und dort auswählen.');
    return { name: path.basename(file), data: fs.readFileSync(file).toString('base64') };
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
    if (config.mode !== 'server' || !config.server) return false;
    await shell.openPath(config.server.dataDir);
    return true;
  });

  handle('mb:get-autostart', () => app.getLoginItemSettings().openAtLogin);
  handle('mb:set-autostart', (_event, on: unknown) => {
    app.setLoginItemSettings({ openAtLogin: on === true, args: ['--hintergrund'] });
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

app.on('before-quit', (event) => {
  if (!quitting) {
    event.preventDefault();
    void quit();
  }
});

app.whenReady().then(async () => {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.host !== HOST) return new Response('Nicht gefunden', { status: 404 });
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.normalize(path.join(DIST, relative));
    if (!file.startsWith(DIST + path.sep)) return new Response('Nicht gefunden', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const allowed = new Set(['serial', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && (details.requestingUrl ?? wc.getURL()).startsWith(`${ORIGIN}/`));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    return allowed.has(permission) && requestingOrigin.startsWith(ORIGIN);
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
  // Nur für automatische Tests: Server-Betrieb ohne Einrichtungsdialog
  if (!config.mode && process.env.MATBEW_AUTO_SERVER_DIR) {
    writeConfig({ ...config, mode: 'server', server: { dataDir: process.env.MATBEW_AUTO_SERVER_DIR } });
  }
  if (config.mode === 'server' && config.server) await startCore(config.server.dataDir);

  const hidden = process.argv.includes('--hintergrund') && config.mode === 'server' && core?.serverInfo().network.enabled;
  createMainWindow(!hidden);
  if (hidden) updateTray();
});

app.on('window-all-closed', () => {
  if (config.mode === 'server' && core?.serverInfo().network.enabled && !quitting) return; // läuft im Infobereich weiter
  void quit();
});
