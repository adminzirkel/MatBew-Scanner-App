/**
 * Test des echten Programms (Electron): Einrichtung, Material anlegen, Daten nur im lokalen
 * Datenordner, kein Netzwerkdienst, keine Verbindungen ins Internet, Sicherungen nur auf Laufwerken
 * dieses Rechners, Sicherung beim Beenden und Neustart mit erhaltenen Daten.
 *
 *   npm run build && xvfb-run -a npm run desktop:smoke      (Linux mit virtuellem Bildschirm)
 *   MATBEW_DESKTOP_EXE=<Pfad>  testet ein fertig gepacktes Programm statt „electron .“
 *   MATBEW_SMOKE_SYSTEM_DIR=1  nutzt den echten Datenordner (C:\ProgramData\MatBew) und prüft unter
 *                              Windows die Rechte – nur auf Testrechnern (GitHub Actions)!
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
let electron;
try {
  ({ _electron: electron } = require('playwright'));
} catch {
  ({ _electron: electron } = require('/opt/node-tools/node_modules/playwright'));
}
const electronPath = require('electron');

const root = resolve('.');
const temp = [];
const tmp = (name) => {
  const dir = mkdtempSync(join(tmpdir(), `matbew-${name}-`));
  temp.push(dir);
  return dir;
};
const PASSWORD = 'Test-Passwort-123';
const problems = [];

function check(cond, msg) {
  if (!cond) throw new Error(`FEHLER: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

const packaged = process.env.MATBEW_DESKTOP_EXE;
async function launch(env) {
  const e = { ...process.env, ...env };
  delete e.NODE_OPTIONS; // in Electron nicht erlaubte Optionen der Umgebung
  const app = await electron.launch({
    executablePath: packaged ?? electronPath,
    args: packaged ? ['--no-sandbox'] : [root, '--no-sandbox'],
    env: e,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (err) => problems.push(`JS-Fehler: ${err.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT|example\.com|401/.test(m.text())) problems.push(`Konsole: ${m.text()}`);
  });
  page.on('dialog', (d) => void d.accept());
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const systemDir = process.env.MATBEW_SMOKE_SYSTEM_DIR === '1';
const programDir = tmp('programm');
const env = systemDir ? { MATBEW_USER_DATA_DIR: programDir } : { MATBEW_USER_DATA_DIR: programDir, MATBEW_DATA_DIR: tmp('daten') };
let run;
try {
  console.log('1) Erster Start');
  run = await launch(env);
  let page = run.page;
  check(page.url().startsWith('app://matbew/'), `eigene Herkunft app://matbew (${page.url()})`);
  const state = await page.evaluate(() => window.matbew.state());
  const dataDir = state.dataDir;
  check(!state.error && (systemDir || dataDir === env.MATBEW_DATA_DIR), `Datenbank im lokalen Datenordner geöffnet (${dataDir})`);
  if (systemDir && process.platform === 'win32') {
    const base = join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'MatBew');
    check(dataDir.startsWith(base), 'Datenordner unter ProgramData');
    const acl = execFileSync('icacls', [base], { encoding: 'utf8' });
    check(/(S-1-5-32-545|BUILTIN\\Users|VORDEFINIERT\\Benutzer):\(OI\)\(CI\)\(M\)/.test(acl), 'Alle Windows-Benutzer dürfen die Daten ändern');
  }
  const bridge = await page.evaluate(() => Object.keys(window.matbew));
  check(!bridge.some((k) => /server|probe|connect|mode/i.test(k)), 'Keine Funktionen zum Verbinden mit anderen Rechnern');
  const blocked = await page.evaluate(() => fetch('https://example.com/').then(() => 'erreicht', () => 'gesperrt'));
  check(blocked === 'gesperrt', 'Keine Verbindungen ins Internet');
  const servers = await run.app.evaluate(() => process._getActiveHandles().filter((h) => h?.constructor?.name === 'Server').length);
  check(servers === 0, 'Kein Netzwerkdienst geöffnet');

  console.log('2) Einrichtung und Daten');
  await page.getByText('Organisation und Administrator').waitFor();
  check(await page.getByText('ausschließlich auf diesem Rechner').isVisible(), 'Einrichtung nennt den lokalen Speicherort');
  await page.getByLabel('Name der Organisation').fill('Testlager');
  await page.getByLabel('Passwort (mind. 8 Zeichen)').fill(PASSWORD);
  await page.getByLabel('Passwort wiederholen').fill(PASSWORD);
  await page.getByRole('button', { name: 'Einrichtung abschließen' }).click();
  await page.getByText('Guten').first().waitFor();
  check(true, 'Administrator eingerichtet, Übersicht erscheint');
  await page.evaluate(() => (location.hash = '#/material/neu'));
  await page.getByLabel('Bezeichnung *').fill('Wärmebildkamera');
  await page.getByText(/Danach Etikett/).click();
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('heading', { name: /Wärmebildkamera/ }).waitFor();
  check(true, 'Material angelegt');
  // CSV-Import über die echte Dateiauswahl, Datei in ANSI (Windows-1252) wie aus älterem Excel
  await page.evaluate(() => (location.hash = '#/personen/import'));
  await page.getByTestId('import-file').setInputFiles({
    name: 'Personen.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name;Vorname;Abteilung\r\nMüller;Jörg;Lager\r\n', 'latin1'),
  });
  await page.getByRole('button', { name: 'Prüfen', exact: true }).click();
  await page.getByRole('button', { name: '1 Person importieren' }).click();
  await page.getByRole('button', { name: '1 Person anlegen' }).click();
  await page.getByRole('heading', { name: '1 Person importiert' }).waitFor();
  const imported = await page.evaluate(() => window.matbew.api('GET', '/persons?search=M%C3%BCller', undefined, sessionStorage.getItem('matbew-sitzung')));
  check(imported.body?.[0]?.firstName === 'Jörg', 'CSV-Import (ANSI-Datei mit Umlauten)');
  const printers = await page.evaluate(() => window.matbew.printers());
  check(Array.isArray(printers), `Druckerliste abrufbar (${printers.length} Drucker)`);
  check(existsSync(join(dataDir, 'matbew.sqlite')), 'Datenbank liegt im Datenordner');

  console.log('3) Datensicherung');
  const rejected = await page.evaluate(() =>
    window.matbew.api('PUT', '/backups/settings', { secondFolder: '//nas/sicherung' }, sessionStorage.getItem('matbew-sitzung')),
  );
  check(rejected.status === 400 && /Netzwerk/.test(rejected.body?.error ?? ''), 'Netzwerkordner als Sicherungsziel abgewiesen');
  const backupInfo = await page.evaluate(() => window.matbew.api('GET', '/backups', undefined, sessionStorage.getItem('matbew-sitzung')));
  check(backupInfo.status === 200 && Array.isArray(backupInfo.body.issues), `Zustand der Datensicherung abrufbar (BitLocker ${backupInfo.body.dataDrive?.drive}: ${backupInfo.body.dataDrive?.encryption})`);
  await page.evaluate(() => (location.hash = '#/einstellungen/sicherung'));
  await page.getByRole('button', { name: /Jetzt sichern/ }).click();
  await page.getByText('Sicherung erstellt').first().waitFor();
  check(true, 'Sicherung auf Knopfdruck');

  console.log('4) Beenden mit Sicherung');
  await page.evaluate(() => (location.hash = '#/personen'));
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await page.getByLabel('Nachname *').fill('Vogel');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('heading', { name: /Vogel/ }).waitFor();
  await run.app.close();
  run = null;
  const backups = existsSync(join(dataDir, 'Sicherungen')) ? readdirSync(join(dataDir, 'Sicherungen')).filter((f) => f.endsWith('.mbk')) : [];
  check(backups.some((f) => f.includes('beim-beenden')), `Sicherung beim Beenden erstellt (${backups.join(', ')})`);

  console.log('5) Neustart');
  run = await launch(env);
  page = run.page;
  await page.getByRole('heading', { name: 'Anmelden' }).waitFor();
  await page.getByLabel('Benutzername').fill('admin');
  await page.getByLabel('Passwort').fill('falsch-falsch');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.locator('.error-box').waitFor();
  check(true, 'Falsches Passwort wird abgewiesen');
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.getByText('Guten').first().waitFor();
  await page.evaluate(() => (location.hash = '#/material'));
  await page.getByText('Wärmebildkamera').waitFor();
  await page.evaluate(() => (location.hash = '#/personen'));
  await page.getByText('Vogel').first().waitFor();
  check(true, 'Daten nach dem Neustart vorhanden');
  await run.app.close();
  run = null;

  if (problems.length) throw new Error(`Probleme in der Oberfläche:\n${problems.join('\n')}`);
  console.log('\nProgrammtest erfolgreich.');
} catch (err) {
  console.error(err);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await run?.app.close().catch(() => undefined);
  for (const d of temp) rmSync(d, { recursive: true, force: true });
}
