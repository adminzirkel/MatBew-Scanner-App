/**
 * Test des echten Programms (Electron): startet einen Server-PC und einen Arbeitsplatz mit je
 * eigenem Programmordner und prüft das Zusammenspiel – Einrichtung, Netzwerkzugang mit TLS,
 * Verbinden per Fingerabdruck, gemeinsame Daten, Abschottung vom Internet, Sicherung beim Beenden.
 *
 *   npm run build && xvfb-run -a npm run desktop:smoke      (Linux mit virtuellem Bildschirm)
 *   MATBEW_DESKTOP_EXE=<Pfad>  testet ein fertig gepacktes Programm statt „electron .“
 */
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
const PORT = 47950 + Math.floor(Math.random() * 40);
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

const serverData = tmp('daten');
let server;
let client;
try {
  console.log('1) Server-PC startet');
  server = await launch({ MATBEW_USER_DATA_DIR: tmp('server-prog'), MATBEW_AUTO_SERVER_DIR: serverData });
  const sp = server.page;
  check(sp.url().startsWith('app://matbew/'), `eigene Herkunft app://matbew (${sp.url()})`);
  const state = await sp.evaluate(() => window.matbew.state());
  check(state.mode === 'server' && state.dataDir === serverData, 'Betriebsart Server mit eigenem Datenordner');
  const blocked = await sp.evaluate(() => fetch('https://example.com/').then(() => 'erreicht', () => 'gesperrt'));
  check(blocked === 'gesperrt', 'Keine Verbindungen ins Internet');

  console.log('2) Einrichtung und Daten');
  await sp.getByText('Organisation und Administrator').waitFor();
  await sp.getByLabel('Name der Organisation').fill('Testlager');
  await sp.getByLabel('Passwort (mind. 8 Zeichen)').fill(PASSWORD);
  await sp.getByLabel('Passwort wiederholen').fill(PASSWORD);
  await sp.getByRole('button', { name: 'Einrichtung abschließen' }).click();
  await sp.getByText('Guten').first().waitFor();
  check(true, 'Administrator eingerichtet, Übersicht erscheint');
  await sp.evaluate(() => (location.hash = '#/material/neu'));
  await sp.getByLabel('Bezeichnung *').fill('Wärmebildkamera');
  await sp.getByText(/Danach Etikett/).click();
  await sp.getByRole('button', { name: 'Anlegen' }).click();
  await sp.getByRole('heading', { name: /Wärmebildkamera/ }).waitFor();
  check(true, 'Material auf dem Server angelegt');
  const printers = await sp.evaluate(() => window.matbew.printers());
  check(Array.isArray(printers), `Druckerliste abrufbar (${printers.length} Drucker)`);
  check(existsSync(join(serverData, 'matbew.sqlite')), 'Datenbank im Datenordner');

  console.log('3) Netzwerkzugang mit TLS');
  await sp.evaluate(() => (location.hash = '#/einstellungen/verbindung'));
  await sp.getByLabel('Port').fill(String(PORT));
  await sp.getByRole('button', { name: 'Netzwerkzugang einschalten' }).click();
  await sp.getByText('So verbinden Sie einen Arbeitsplatz').waitFor();
  const serverFingerprint = (await sp.locator('.fingerprint').first().textContent())?.trim();
  check(/^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/.test(serverFingerprint ?? ''), `Zertifikat erzeugt (${serverFingerprint})`);
  check(existsSync(join(serverData, 'tls', 'zertifikat.pem')), 'Zertifikat im Datenordner');

  console.log('4) Arbeitsplatz verbindet sich');
  client = await launch({ MATBEW_USER_DATA_DIR: tmp('arbeitsplatz-prog') });
  const cp = client.page;
  await cp.getByText('Mit einem MatBew-Server verbinden').click();
  await cp.getByLabel('Server-Adresse').fill(`127.0.0.1:${PORT}`);
  await cp.getByRole('button', { name: 'Verbindung prüfen' }).click();
  await cp.locator('.fingerprint, .error-box').first().waitFor();
  if (await cp.locator('.error-box').count()) throw new Error(`Verbindung fehlgeschlagen: ${await cp.locator('.error-box').textContent()}`);
  const shown = (await cp.locator('.fingerprint').textContent())?.trim();
  check(shown === serverFingerprint, 'Arbeitsplatz zeigt denselben Fingerabdruck wie der Server');
  await cp.getByRole('button', { name: /Stimmt überein/ }).click();
  await cp.getByRole('heading', { name: 'Anmelden' }).waitFor();
  await cp.getByLabel('Benutzername').fill('admin');
  await cp.getByLabel('Passwort').fill('falsch-falsch');
  await cp.getByRole('button', { name: 'Anmelden' }).click();
  await cp.locator('.error-box').waitFor();
  check(true, 'Falsches Passwort wird abgewiesen');
  await cp.getByLabel('Passwort').fill(PASSWORD);
  await cp.getByRole('button', { name: 'Anmelden' }).click();
  await cp.getByText('Guten').first().waitFor();
  await cp.evaluate(() => (location.hash = '#/material'));
  await cp.getByText('Wärmebildkamera').waitFor();
  check(true, 'Arbeitsplatz sieht die zentral gespeicherten Daten');
  const cstate = await cp.evaluate(() => window.matbew.state());
  check(cstate.mode === 'client' && cstate.client?.fingerprint === serverFingerprint, 'Arbeitsplatz merkt sich den Server samt Zertifikat');

  // Änderung am Arbeitsplatz erscheint am Server (Änderungsstand wird abgefragt)
  await cp.evaluate(() => (location.hash = '#/personen'));
  await cp.getByRole('button', { name: 'Person anlegen' }).click();
  await cp.getByLabel('Nachname *').fill('Vogel');
  await cp.getByRole('button', { name: 'Speichern' }).click();
  await cp.getByRole('heading', { name: /Vogel/ }).waitFor();
  await sp.evaluate(() => (location.hash = '#/personen'));
  await sp.getByText('Vogel').first().waitFor();
  check(true, 'Änderung vom Arbeitsplatz erscheint auf dem Server');

  console.log('5) Beenden mit Sicherung');
  await client.app.close();
  client = null;
  await server.app.close();
  server = null;
  const backups = existsSync(join(serverData, 'Sicherungen')) ? readdirSync(join(serverData, 'Sicherungen')).filter((f) => f.endsWith('.mbk')) : [];
  check(backups.length >= 1, `Sicherung beim Beenden erstellt (${backups.join(', ')})`);

  if (problems.length) throw new Error(`Probleme in der Oberfläche:\n${problems.join('\n')}`);
  console.log('\nProgrammtest erfolgreich.');
} catch (err) {
  console.error(err);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await client?.app.close().catch(() => undefined);
  await server?.app.close().catch(() => undefined);
  for (const d of temp) rmSync(d, { recursive: true, force: true });
}
