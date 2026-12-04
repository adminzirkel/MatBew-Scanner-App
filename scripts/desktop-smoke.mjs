/**
 * Test des echten Programms (Electron): Einrichtung, Material anlegen, Daten nur im lokalen
 * Datenordner, kein Netzwerkdienst, keine Verbindungen ins Internet, Sicherungen nur auf Laufwerken
 * dieses Rechners, CSV-Import, Wiederherstellen aus einer Datei, Sicherung beim Beenden, Neustart
 * mit erhaltenen Daten und eine Terminreihe im Kalender.
 *
 *   npm run build && xvfb-run -a npm run desktop:smoke      (Linux mit virtuellem Bildschirm)
 *   MATBEW_DESKTOP_EXE=<Pfad>  testet ein fertig gepacktes Programm statt „electron .“
 *   MATBEW_SMOKE_SYSTEM_DIR=1  nutzt den echten Datenordner (C:\ProgramData\MatBew) und prüft unter
 *                              Windows die Rechte – nur auf Testrechnern (GitHub Actions)!
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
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
    // simulierte Kamera und Mikrofon (Chromium), um die Freigaben zu prüfen
    args: [...(packaged ? [] : [root]), '--no-sandbox', '--use-fake-device-for-media-stream'],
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
  const media = await page.evaluate(async () => {
    const tryMedia = (constraints) =>
      navigator.mediaDevices.getUserMedia(constraints).then(
        (s) => {
          s.getTracks().forEach((t) => t.stop());
          return 'erlaubt';
        },
        (e) => e.name,
      );
    return { video: await tryMedia({ video: true }), audio: await tryMedia({ audio: true }) };
  });
  check(media.video === 'erlaubt' && media.audio === 'NotAllowedError', `Kamera zum Scannen erlaubt, Mikrofon gesperrt (${media.video}/${media.audio})`);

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
  await page.evaluate(() => (location.hash = '#/material/import'));
  await page.getByTestId('import-file').setInputFiles({
    name: 'Bestand.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Bezeichnung;VersNr\r\nSchraubstock Größe 3;5120-12-111-2222\r\n', 'latin1'),
  });
  await page.getByRole('button', { name: 'Prüfen', exact: true }).click();
  await page.getByRole('button', { name: '1 Material importieren' }).click();
  await page.getByRole('button', { name: '1 Material anlegen' }).click();
  await page.getByRole('heading', { name: '1 Material importiert' }).waitFor();
  const imported = await page.evaluate(() => window.matbew.api('GET', '/materials?search=Schraubstock', undefined, sessionStorage.getItem('matbew-sitzung')));
  check(imported.body?.[0]?.name === 'Schraubstock Größe 3' && imported.body[0].supplyNumber === '5120-12-111-2222', 'CSV-Import (ANSI-Datei mit Umlauten)');
  // Inventur: beginnen und ein Material über die Nummer erfassen
  await page.evaluate(() => (location.hash = '#/inventur'));
  await page.getByRole('button', { name: 'Inventur beginnen' }).click();
  await page.getByLabel('Lagerort').selectOption({ label: 'Alle Lagerorte' });
  await page.getByRole('button', { name: 'Beginnen', exact: true }).click();
  const camera = await page.evaluate(() => window.matbew.api('GET', '/materials?search=W%C3%A4rmebild', undefined, sessionStorage.getItem('matbew-sitzung')));
  await page.getByLabel('Nummer oder Code').fill(camera.body[0].number);
  await page.getByLabel('Nummer oder Code').press('Enter');
  await page.locator('.scan-result-ok').getByText(/Wärmebildkamera erfasst/).waitFor();
  check(true, 'Inventur begonnen, Material erfasst');
  const printers = await page.evaluate(() => window.matbew.printers());
  check(Array.isArray(printers), `Druckerliste abrufbar (${printers.length} Drucker)`);
  // Werkstatt: Übergabebeleg (PDF) über die Programmbrücke speichern und unverändert wieder lesen
  const pdfData = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64')}`;
  const shop = await page.evaluate(
    ({ materialId, data }) =>
      window.matbew.api(
        'POST',
        '/workshop/orders',
        { workshop: 'Instandsetzung Test', orderNumber: '', note: '', items: [{ materialId, defect: 'Display dunkel' }], documents: [{ fileName: 'Übergabe.pdf', data }] },
        sessionStorage.getItem('matbew-sitzung'),
      ),
    { materialId: camera.body[0].id, data: pdfData },
  );
  check(shop.status < 300 && shop.body.documents?.length === 1, 'Werkstatt: Abgabe mit Übergabebeleg');
  const shopDoc = await page.evaluate((docId) => window.matbew.api('GET', `/workshop/documents/${docId}`, undefined, sessionStorage.getItem('matbew-sitzung')), shop.body.documents[0].id);
  check(shopDoc.body?.data === pdfData && shopDoc.body.fileName === 'Übergabe.pdf', 'Werkstatt: Beleg unverändert gespeichert');
  const docRejected = await page.evaluate(() =>
    Promise.all(
      ['Beleg.exe', '../Beleg.pdf', '..\\Beleg.pdf'].map((name) =>
        window.matbew.openDocument({ name, content: new Uint8Array([37, 80, 68, 70]) }).then(
          () => 'geöffnet',
          () => 'abgewiesen',
        ),
      ),
    ),
  );
  check(docRejected.every((r) => r === 'abgewiesen'), 'Beleg öffnen: nur PDF und Bilder mit sicherem Dateinamen');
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

  // Wiederherstellen aus einer Datei außerhalb des Sicherungsordners: der Dateidialog liefert nur
  // eine Kennung, der Datenkern liest die Datei selbst (keine Größengrenze durch Übertragung).
  const newest = readdirSync(join(dataDir, 'Sicherungen'))
    .filter((f) => f.endsWith('_manuell.mbk'))
    .sort()
    .pop();
  const outside = join(tmp('extern'), 'Uebertrag.mbk');
  copyFileSync(join(dataDir, 'Sicherungen', newest), outside);
  await page.evaluate(() => window.matbew.api('POST', '/materials', { name: 'Nach der Sicherung' }, sessionStorage.getItem('matbew-sitzung')));
  await run.app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, outside);
  await page.getByRole('button', { name: /Sicherungsdatei einspielen/ }).click();
  await page.getByText('Uebertrag.mbk').waitFor();
  await page.getByLabel(/WIEDERHERSTELLEN/).fill('WIEDERHERSTELLEN');
  await page.getByRole('dialog').getByRole('button', { name: 'Wiederherstellen' }).click();
  await page.getByLabel('Benutzername').waitFor();
  await page.getByLabel('Benutzername').fill('admin');
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.locator('.sidebar').waitFor();
  const restored = await page.evaluate(() => window.matbew.api('GET', '/materials', undefined, sessionStorage.getItem('matbew-sitzung')));
  const restoredNames = (restored.body ?? []).map((m) => m.name);
  check(restoredNames.includes('Wärmebildkamera') && !restoredNames.includes('Nach der Sicherung'), 'Sicherungsdatei von außerhalb wiederhergestellt');

  console.log('4) Beenden mit Sicherung');
  await page.evaluate(() => (location.hash = '#/ausgabe'));
  await page.getByLabel('Material suchen').fill('Schraubstock');
  await page.locator('.suggestion').getByText('Schraubstock Größe 3').click();
  await page.getByLabel('Empfänger Zeile 1', { exact: true }).fill('Fw Vogel');
  await page.getByRole('button', { name: 'Ausgabe buchen' }).click();
  await page.getByRole('heading', { name: /Ausgabe A-\d{4}-0001 gebucht/ }).waitFor();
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
  // erst die Materialseite abwarten (auf der Startseite steht das Material mehrfach)
  await page.getByRole('heading', { name: 'Material', exact: true }).waitFor();
  await page.locator('.content table').getByText('Wärmebildkamera').first().waitFor();
  await page.evaluate(() => (location.hash = '#/ausgaben'));
  await page.getByText('Fw Vogel').first().waitFor();
  await page.evaluate(() => (location.hash = '#/inventur'));
  // der ausgegebene Schraubstock wird in der Inventur nicht als offen gezählt
  await page.locator('.stocktake-card').getByText('1 von 1 erfasst', { exact: false }).waitFor();
  check(true, 'Daten nach dem Neustart vorhanden (auch die laufende Inventur)');
  const calendar = await page.evaluate(async () => {
    const token = sessionStorage.getItem('matbew-sitzung');
    const local = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    };
    const weekday = ((new Date(`${local(0)}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const created = await window.matbew.api(
      'POST',
      '/calendar/events',
      { title: 'Prüfung der Kammer', date: local(0), startTime: '09:00', repeat: { freq: 'weekly', interval: 2, weekdays: [weekday] } },
      token,
    );
    const range = await window.matbew.api('GET', `/calendar?from=${local(0)}&to=${local(27)}`, undefined, token);
    return {
      status: created.status,
      days: (range.body?.days ?? []).filter((d) => d.events.length).map((d) => d.date),
      expected: [local(0), local(14)],
    };
  });
  check(calendar.status === 200 && calendar.days.join() === calendar.expected.join(), `Kalender: Terminreihe alle 2 Wochen (${calendar.days.join(', ')})`);
  const reserved = await page.evaluate(async () => {
    const token = sessionStorage.getItem('matbew-sitzung');
    const local = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    };
    const camera = (await window.matbew.api('GET', '/materials?search=Wärmebildkamera', undefined, token)).body[0];
    const created = await window.matbew.api(
      'POST',
      '/reservations',
      { kind: 'issue', plannedDate: local(2), returnDate: null, unitName: '', purpose: 'Übung', note: '', lines: [{ materialId: camera.id, quantity: 1, recipient: 'Fw Vogel' }] },
      token,
    );
    const detail = await window.matbew.api('GET', `/materials/${camera.id}`, undefined, token);
    const range = await window.matbew.api('GET', `/calendar?from=${local(2)}&to=${local(2)}`, undefined, token);
    return {
      status: created.status,
      number: created.body?.number,
      material: detail.body?.material?.reservation?.number,
      calendar: (range.body?.days?.[0]?.reservations ?? []).map((r) => r.number),
    };
  });
  check(
    reserved.status === 200 && reserved.material === reserved.number && reserved.calendar.includes(reserved.number),
    `Vormerkung: am Gerät und im Kalender (${JSON.stringify(reserved)})`,
  );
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
