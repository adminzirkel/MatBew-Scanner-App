/**
 * Ende-zu-Ende-Rauchtest im Browser (Playwright/Chromium):
 * Datenserver (frische Testdaten) + Vite-Vorschau des Builds starten, dann die wichtigsten Abläufe
 * durchklicken – Einrichtung, Material anlegen, Ausgabe per Scanner-Eingabe, Ausgabeliste,
 * Rücknahme, Leihe, Prüfungen, Werkstatt, Listen zusammenfassen, Offen je Empfänger,
 * Bestandsnachweis, Kalender, CSV-Import, Inventur, Etiketten, Einstellungen – und Bildschirmfotos ablegen.
 * Die Webcam ersetzt eine Videodatei mit dem QR-Code eines Materials (Chromium „fake capture“).
 *
 *   npm run build && npm run e2e
 *   E2E_SHOTS=<Ordner> legt die Bildschirmfotos woanders ab (Standard: .e2e/).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const QRCode = require('qrcode');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shots = path.resolve(process.env.E2E_SHOTS ?? path.join(root, '.e2e'));
mkdirSync(shots, { recursive: true });
// Fotos und PDFs eines früheren Laufs entfernen (die Nummern ändern sich mit neuen Schritten)
for (const f of readdirSync(shots)) if (/\.(png|pdf)$/.test(f)) rmSync(path.join(shots, f));
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'matbew-e2e-'));
const cameraVideo = path.join(dataDir, 'kamera.y4m');

/**
 * Videodatei für die simulierte Webcam (Y4M, 640×480): QR-Code mittig, dunkel auf hell.
 * Chromium liest die Datei erst, wenn die Kamera geöffnet wird.
 */
function writeCameraVideo(text) {
  const W = 640;
  const H = 480;
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const scale = Math.floor(260 / n);
  const x0 = Math.floor((W - n * scale) / 2);
  const y0 = Math.floor((H - n * scale) / 2);
  const y = Buffer.alloc(W * H, 225);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.modules.get(r, c))
        for (let dy = 0; dy < scale; dy++) y.fill(20, (y0 + r * scale + dy) * W + x0 + c * scale, (y0 + r * scale + dy) * W + x0 + (c + 1) * scale);
  const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, chroma]);
  writeFileSync(cameraVideo, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}
const API_PORT = 47911;
const WEB_PORT = 4179;
const BASE = `http://127.0.0.1:${WEB_PORT}/`;

const procs = [];
function start(cmd, args, env) {
  const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => process.env.E2E_VERBOSE && process.stdout.write(`[${cmd}] ${d}`));
  p.stderr.on('data', (d) => process.env.E2E_VERBOSE && process.stderr.write(`[${cmd}] ${d}`));
  procs.push(p);
  return p;
}

async function waitFor(url, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      // noch nicht bereit
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Zeitüberschreitung: ${url}`);
}

function cleanup() {
  for (const p of procs) p.kill('SIGTERM');
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // ignorieren
  }
}

let step = 0;
async function shot(page, name) {
  step += 1;
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shots, `${String(step).padStart(2, '0')}-${name}.png`), fullPage: false });
}

const errors = [];
let browser = null;

const t0 = Date.now();
const log = (m) => console.log(`[e2e ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

async function main() {
  log('Starte Datenserver und Vorschau');
  start('node', ['build/dev-server.cjs'], { MATBEW_DATA_DIR: dataDir, MATBEW_DEV_PORT: String(API_PORT) });
  start('npx', ['vite', 'preview', '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], { MATBEW_DEV_API: `http://127.0.0.1:${API_PORT}` });
  await waitFor(`http://127.0.0.1:${API_PORT}/api/hello`);
  await waitFor(BASE);
  log('Server bereit, starte Browser');

  writeCameraVideo('kein Code');
  browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cameraVideo}`],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-DE', permissions: ['camera'] });
  await context.addInitScript(() => {
    window.__printed = 0;
    window.print = () => {
      window.__printed += 1;
    };
  });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });

  // ------------------------------------------------------------ Einrichtung
  log('Einrichtung');
  await page.goto(BASE);
  await page.getByText('Organisation und Administrator').waitFor();
  await page.getByLabel('Name der Organisation').fill('Materialgruppe Nord');
  await page.getByLabel('Anzeigename').fill('Anna Admin');
  await page.getByLabel('Passwort (mind. 8 Zeichen)').fill('Sicher-1234');
  await page.getByLabel('Passwort wiederholen').fill('Sicher-1234');
  await shot(page, 'einrichtung');
  await page.getByRole('button', { name: 'Einrichtung abschließen' }).click();
  await page.getByText('Guten').first().waitFor();

  const api = (method, p, body) =>
    page.evaluate(
      async ({ method, p, body }) => {
        const token = sessionStorage.getItem('matbew-sitzung');
        const r = await fetch(`/api${p}`, {
          method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = await r.json();
        if (r.status !== 200) throw new Error(`${method} ${p}: ${data.error}`);
        return data;
      },
      { method, p, body },
    );

  // ------------------------------------------------------------ Stammdaten: Fahrzeug, Prüfart, Zubehör (Oberfläche)
  log('Stammdaten');
  await page.goto(`${BASE}#/einstellungen/stammdaten`);
  const radioCategory = page.locator('li[data-category="Funkgerät"]');
  await radioCategory.getByRole('button', { name: '3 FSP' }).waitFor();
  await page.getByRole('button', { name: 'Fahrzeug', exact: true }).click();
  await page.getByLabel('Kennzeichen / Name').fill('Y-123 456');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Fahrzeug gespeichert.').waitFor();
  await page.getByRole('button', { name: 'Prüfart', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Sichtprüfung');
  await page.getByRole('dialog').getByLabel('Frist', { exact: true }).fill('6');
  await page.getByRole('dialog').getByLabel('Einheit der Frist').selectOption('months');
  await page.getByRole('dialog').getByLabel('Funkgerät').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await page.locator('li[data-inspection-type="Sichtprüfung"]').getByText('alle 6 Monate').waitFor();
  await shot(page, 'stammdaten');

  // ------------------------------------------------------------ Testdaten
  log('Testdaten');
  for (const name of ['Werkzeug', 'Schutzausrüstung', 'Verbrauchsmaterial']) await api('POST', '/categories', { name, color: '#64748b' });
  const ePruefung = await api('POST', '/inspection-types', { name: 'E-Prüfung', intervalValue: 12, intervalUnit: 'months' });
  const meta = await api('GET', '/meta');
  const cat = (name) => meta.categories.find((c) => c.name.startsWith(name))?.id ?? null;
  const vehicleId = meta.vehicles[0].id;
  const base = {
    kind: 'single', quantity: 1, unit: 'EA', consumable: false, minQuantity: null, locationId: meta.locations[0]?.id ?? null, vehicleId: null,
    manufacturer: '', model: '', serialNumber: '', supplyNumber: '', accessories: {}, description: '', notes: '', status: 'active', custom: {},
  };
  await api('POST', '/materials', { material: { ...base, name: 'Akkuschrauber 18 V', categoryId: cat('Werkzeug'), manufacturer: 'Makita', serialNumber: 'MK-55821' } });
  await api('POST', '/materials', { material: { ...base, name: 'Handfunkgerät HRT', categoryId: cat('Funkgerät'), manufacturer: 'Sepura', model: 'SC20', supplyNumber: '5820-12-345-6789' }, count: 3 });
  await api('POST', '/materials', { material: { ...base, name: 'Warnweste Gr. L', kind: 'bulk', quantity: 40, minQuantity: 10, categoryId: cat('Schutz') } });
  await api('POST', '/materials', { material: { ...base, name: 'Kabelbinder 300 mm', kind: 'bulk', quantity: 500, consumable: true, categoryId: cat('Verbrauch') } });
  await api('POST', '/materials', {
    material: { ...base, name: 'Messgerät Isolation', categoryId: null, status: 'repair', inspections: [{ typeId: ePruefung.id, lastDone: null, nextDue: '2020-01-01' }] },
  });

  // ------------------------------------------------------------ Material anlegen (Oberfläche)
  log('Material anlegen');
  await page.goto(`${BASE}#/material/neu`);
  await page.getByLabel('Bezeichnung *').fill('Fahrzeugfunkgerät FuG 9');
  await page.getByLabel('Kategorie').selectOption({ label: 'Funkgerät' });
  await page.getByLabel('Fahrzeug').selectOption({ label: 'Y-123 456' });
  await page.getByLabel('Hersteller', { exact: true }).fill('Muster Funk');
  await page.getByRole('textbox', { name: /^Seriennummer/ }).fill('FUG9-778812');
  // Zubehör und Prüfungen der Kategorie werden vorbelegt
  const fspInput = page.locator('input[data-accessory="FSP"]');
  if ((await fspInput.inputValue()) !== '3') throw new Error('FSP nicht mit 3 vorbelegt');
  await fspInput.fill('2');
  await page.getByLabel('Sichtprüfung: zuletzt geprüft').fill('2026-01-31');
  if ((await page.getByLabel('Sichtprüfung: nächste Prüfung').inputValue()) !== '2026-07-31') throw new Error('Nächste Prüfung nicht aus der Frist berechnet');
  if (await page.getByText('Kaufdatum').count()) throw new Error('Kaufdatum sollte entfallen');
  await shot(page, 'material-anlegen');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('heading', { name: 'Etiketten drucken' }).waitFor();
  await page.locator('.label-tile').getByText('FUG9-778812').first().waitFor();
  const fug = (await api('GET', '/materials?search=FUG9'))[0];
  if (fug.vehicleId !== vehicleId || fug.accessories[meta.accessoryTypes[0].id] !== 2 || fug.inspectionDue !== '2026-07-31' || fug.unit !== 'EA') {
    throw new Error(`Material mit Fahrzeug, FSP und Prüfung falsch angelegt: ${JSON.stringify(fug)}`);
  }
  await shot(page, 'etiketten-drucken');
  await page.getByRole('button', { name: /^Drucken$/ }).click();
  await page.getByText('Druckauftrag gesendet').waitFor();
  if ((await page.evaluate(() => window.__printed)) < 1) throw new Error('Etikettendruck wurde nicht ausgelöst');

  await page.getByText('A4-Etikettenbogen').click();
  await shot(page, 'etiketten-bogen');

  // ------------------------------------------------------------ Übersicht und Liste
  log('Listen');
  await page.goto(`${BASE}#/material`);
  await page.getByText('Akkuschrauber 18 V').waitFor();
  await shot(page, 'materialliste');

  const materials = await api('GET', '/materials');
  const drill = materials.find((m) => m.name === 'Akkuschrauber 18 V');
  const radio = materials.find((m) => m.name === 'Handfunkgerät HRT');
  const vest = materials.find((m) => m.name === 'Warnweste Gr. L');
  const ties = materials.find((m) => m.name === 'Kabelbinder 300 mm');

  await page.goto(`${BASE}#/material/${drill.id}`);
  await page.getByRole('heading', { name: /Akkuschrauber/ }).waitFor();
  await shot(page, 'material-detail');

  // Prüfung durchgeführt: nächster Termin aus der Frist
  await page.goto(`${BASE}#/material/${fug.id}`);
  const visualCheck = page.locator('li[data-inspection="Sichtprüfung"]');
  await visualCheck.getByText(/zuletzt am 31\.01\.2026/).waitFor();
  await page.locator('.details').getByText('2 FSP').waitFor();
  await page.locator('.details').getByText('Y-123 456').waitFor();
  await visualCheck.getByRole('button', { name: 'Prüfung durchgeführt' }).click();
  await page.getByRole('dialog', { name: 'Sichtprüfung durchgeführt' }).getByRole('button', { name: 'Eintragen' }).click();
  await page.getByText(/Sichtprüfung eingetragen, nächste Prüfung/).waitFor();
  const fugAfter = await api('GET', `/materials/${fug.id}`);
  if (!fugAfter.material.inspectionDue || fugAfter.material.inspectionDue <= '2026-07-31' || fugAfter.movements[0].type !== 'inspection') {
    throw new Error(`Prüfung durchgeführt nicht gebucht: ${JSON.stringify(fugAfter.inspections)}`);
  }
  await shot(page, 'material-pruefung');

  // ------------------------------------------------------------ Ausgabe mit Scanner (Tastatur-Modus)
  log('Ausgabe');
  const scan = async (text) => {
    await page.keyboard.type(text, { delay: 6 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
  };
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${drill.code}`);
  await scan(`MB1.${radio.code}`);
  await scan(`MB1.${vest.code}`);
  await scan(`MB1.${vest.code}`);
  await scan(`MB1.${ties.code}`);
  await page.getByLabel('Artikelbezeichnung Zeile 1').waitFor();
  const rows = await page.locator('.sheet-grid tbody tr').count();
  if (rows !== 4) throw new Error(`Erwartet 4 Zeilen in der Ausgabeliste, gefunden ${rows}`);
  const cellValue = (label) => page.getByLabel(label, { exact: true }).inputValue();
  // automatisch eingetragen: Bezeichnung, Seriennummer bzw. Versorgungsnummer, Menge, Datum
  if ((await cellValue('Versorgungsnummer Zeile 1')) !== 'MK-55821') throw new Error('Seriennummer nicht in der Spalte Versorgungsnummer');
  if ((await cellValue('Versorgungsnummer Zeile 2')) !== '5820-12-345-6789') throw new Error('Versorgungsnummer nicht übernommen');
  if ((await cellValue('Menge Zeile 3')) !== '2') throw new Error('Zweiter Scan der Warnweste hat die Menge nicht erhöht');
  // das Datum ist der Buchungstag: beim Buchen keine eigene Spalte (änderbar auf der gebuchten Liste)
  if (await page.getByLabel('Datum der Ausgabe Zeile 4', { exact: true }).count()) throw new Error('Ausgabe: Datumsspalte sollte ausgeblendet sein');
  // Empfänger in Zeile 1 eintragen und mit dem Ausfüllkästchen bis Zeile 3 herunterziehen
  await page.getByLabel('Empfänger Zeile 1', { exact: true }).fill('OFw Krüger');
  const handle = await page.locator('.fill-handle').boundingBox();
  const target = await page.getByLabel('Empfänger Zeile 3', { exact: true }).boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();
  for (const row of [1, 2, 3]) {
    if ((await cellValue(`Empfänger Zeile ${row}`)) !== 'OFw Krüger') throw new Error(`Herunterziehen: Zeile ${row} ohne Empfänger`);
  }
  // markierte Zeilen gemeinsam ändern
  await page.getByLabel('Zeile 4 markieren').click();
  await page.getByLabel('Empfänger für markierte Zeilen').fill('HptGefr Becker');
  await page.locator('.grid-selection').getByRole('button', { name: 'Übernehmen' }).click();
  if ((await cellValue('Empfänger Zeile 4')) !== 'HptGefr Becker') throw new Error('Empfänger für markierte Zeilen nicht übernommen');
  // Zubehör: FSP nur beim Funkgerät wählbar (höchstens 3 am Gerät), Vorgabe 0
  if (await page.getByLabel('FSP Zeile 1', { exact: true }).count()) throw new Error('FSP-Auswahl beim Akkuschrauber');
  const fspRow = page.getByLabel('FSP Zeile 2', { exact: true });
  if ((await fspRow.inputValue()) !== '0') throw new Error('FSP nicht mit 0 vorbelegt');
  if ((await fspRow.locator('option').count()) !== 4) throw new Error('FSP-Auswahl: erwartet 0 bis 3');
  await fspRow.selectOption('2');
  // Frist der Ausgabeliste: Vorgabe 6 Wochen
  const in6Weeks = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 42);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  if ((await page.getByLabel('Frist (neu unterschreiben bis)').inputValue()) !== in6Weeks) throw new Error('Frist nicht mit 6 Wochen vorbelegt');
  await page.getByLabel('Einheit/Teileinheit').fill('2./Beispielbataillon 1');
  await page.getByLabel('Zweck / Einsatz').fill('Übung Nord');
  await shot(page, 'ausgabe');
  await page.getByRole('button', { name: 'Ausgabe buchen' }).click();
  await page.getByText(/Ausgabe A-\d{4}-0001 gebucht/).first().waitFor();
  await page.getByText('OFw Krüger, HptGefr Becker').waitFor();
  await shot(page, 'ausgabe-gebucht');
  await page.getByRole('link', { name: 'Ausgabeliste drucken' }).click();
  await page.getByRole('heading', { name: /Ausgabe/ }).first().waitFor();
  await page.waitForFunction(() => window.__printed >= 2, null, { timeout: 5000 });
  await page.locator('.sheet-preview .msheet').first().waitFor();
  await page.locator('.sheet-preview .msheet').getByText('Handfunkgerät HRT + 2 FSP').waitFor();
  await page.locator('.sheet-preview .msheet').getByText('1 EA').first().waitFor();
  // Korrektur nach dem Buchen: Empfänger in Zeile 2 ändern
  await page.getByLabel('Empfänger Zeile 2', { exact: true }).fill('StUffz Beispiel');
  await page.getByLabel('Empfänger Zeile 2', { exact: true }).press('Enter');
  await page.locator('.sheet-preview .msheet').getByText('StUffz Beispiel').waitFor();
  const [booked] = await api('GET', '/issues');
  if (
    booked.unitName !== '2./Beispielbataillon 1' ||
    booked.lines[1].recipient !== 'StUffz Beispiel' ||
    booked.lines[0].recipient !== 'OFw Krüger' ||
    booked.dueAt !== in6Weeks ||
    !booked.lines[3].sheetDate ||
    booked.lines[1].accessories[0]?.qty !== 2
  ) {
    throw new Error(`Ausgabeliste nicht korrigiert: ${JSON.stringify(booked)}`);
  }
  await shot(page, 'ausgabe-detail');
  await page.emulateMedia({ media: 'print' });
  const sheetPdf = await page.pdf({ path: path.join(shots, 'ausgabeliste.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  const pdfPages = (sheetPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  if (pdfPages !== 1) throw new Error(`Ausgabeliste: erwartet 1 Seite (A4 quer), erzeugt ${pdfPages}`);

  // ------------------------------------------------------------ Rücknahme
  log('Rücknahme');
  // dieselbe Seite: Ausgegebenes landet beim Scannen in der Rücknahme
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${drill.code}`);
  const returnCard = page.getByRole('region', { name: 'Rücknahme' });
  await returnCard.locator('.table.cart').getByText('Akkuschrauber 18 V').waitFor();
  if (await page.locator('.sheet-grid').count()) throw new Error('Ausgegebenes Gerät landet auf der Ausgabeliste statt in der Rücknahme');
  // Mengenartikel teils im Lager, teils ausgegeben: nachfragen
  await scan(`MB1.${vest.code}`);
  const directionDialog = page.getByRole('dialog', { name: /Warnweste Gr\. L/ });
  await directionDialog.getByRole('button', { name: /Zurücknehmen/ }).click();
  await returnCard.locator('.table.cart').getByText('Warnweste Gr. L').waitFor();
  await shot(page, 'ruecknahme');
  await returnCard.locator('.table.cart tr').filter({ hasText: 'Warnweste Gr. L' }).getByRole('button', { name: 'Aus der Rücknahme entfernen' }).click();
  await page.getByRole('button', { name: 'Rücknahme buchen' }).click();
  await page.getByText('vollständig zurückgegeben').or(page.getByText('noch Teile offen')).first().waitFor();
  // offene Teile nach Empfänger suchen
  await page.getByLabel('Offene Ausgaben suchen').fill('Krüger');
  await page.locator('.mini-list').getByText('Warnweste Gr. L').waitFor();

  // ------------------------------------------------------------ Erinnerung, Übersicht, Nachdruck, neu unterschreiben
  log('Neu unterschreiben');
  // Frist läuft in 3 Tagen ab (wie nach knapp 6 Wochen)
  const in3Days = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  await api('PUT', `/issues/${booked.id}`, { dueAt: in3Days });
  await page.goto(`${BASE}#/`);
  // Änderung kam direkt über die Schnittstelle: Kopfleiste neu laden
  await page.reload();
  await page.getByRole('region', { name: 'Heute zu tun' }).locator(`li[data-due="${booked.number}"]`).getByText('in 3 Tagen').waitFor();
  // keine Zahlen mehr im Menü – Hinweise stehen nur noch in der Kopfleiste
  if (await page.locator('.nav-link .nav-badge').count()) throw new Error('Menü zeigt noch Zahlen');
  await shot(page, 'uebersicht-fristen');
  // Kopfleiste: ein Feld „Hinweise“, Aufklappliste führt zur Ansicht „Läuft ab“
  await page.getByRole('button', { name: /^Hinweise:/ }).click();
  const hintsMenu = page.getByRole('menu', { name: 'Hinweise' });
  await hintsMenu.getByRole('menuitem', { name: /1 Liste läuft bald ab/ }).waitFor();
  await shot(page, 'hinweise');
  await hintsMenu.getByRole('menuitem', { name: /1 Liste läuft bald ab/ }).click();
  await page.getByRole('heading', { name: 'Ausgabelisten' }).waitFor();
  await page.getByRole('navigation', { name: 'Übersichten' }).getByRole('link', { name: 'Ausgabelisten' }).waitFor();
  await page.locator('.segmented .active').getByText('Läuft ab').waitFor();
  await page.locator('.table tbody tr').filter({ hasText: booked.number }).waitFor();
  if ((await page.locator('.table tbody tr').count()) !== 1) throw new Error('Ansicht „Läuft ab“: erwartet genau eine Liste');
  const printedList = await page.evaluate(() => window.__printed);
  await page.getByLabel(`${booked.number} drucken`).click();
  await page.waitForFunction((n) => window.__printed > n, printedList, { timeout: 5000 });
  await shot(page, 'ausgabelisten');
  await page.getByRole('link', { name: booked.number }).click();
  await page.getByRole('heading', { name: /Ausgabe A-/ }).waitFor();
  await page.getByText('Läuft ab', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Neu unterschreiben' }).click();
  const renewDialog = page.getByRole('dialog');
  await renewDialog.getByLabel('Warnweste Gr. L übernehmen').uncheck();
  await shot(page, 'neu-unterschreiben');
  const printedRenew = await page.evaluate(() => window.__printed);
  await renewDialog.getByRole('button', { name: 'Neue Liste mit 1 Zeile anlegen und drucken' }).click();
  await page.getByText(/neu unterschrieben aus/).waitFor();
  await page.waitForFunction((n) => window.__printed > n, printedRenew, { timeout: 5000 });
  await page.locator('.sheet-preview .msheet').getByText('Handfunkgerät HRT + 2 FSP').waitFor();
  const renewed = (await api('GET', '/issues')).find((i) => i.renewedFrom === booked.id);
  const oldList = await api('GET', `/issues/${booked.id}`);
  const oldRadio = oldList.lines.find((l) => l.materialId === radio.id);
  if (
    !renewed ||
    renewed.lines.length !== 1 ||
    renewed.lines[0].recipient !== 'StUffz Beispiel' ||
    renewed.lines[0].accessories[0]?.qty !== 2 ||
    renewed.dueAt !== in6Weeks ||
    oldRadio.transferredTo !== renewed.id ||
    oldList.closedAt
  ) {
    throw new Error(`Neu unterschreiben falsch: ${JSON.stringify({ renewed, oldRadio })}`);
  }
  await shot(page, 'neu-unterschrieben');
  await page.goto(`${BASE}#/ausgaben/${booked.id}`);
  await page.getByRole('link', { name: `neu unterschrieben: ${renewed.number}` }).waitFor();
  await page.locator('.sheet-preview .msheet').getByText(`neu: ${renewed.number}`).waitFor();

  // Rücknahme mit fehlendem FSP: wird am Gerät abgezogen und kommentiert
  const radio3 = materials.filter((m) => m.name === 'Handfunkgerät HRT')[2];
  await api('POST', '/issues', { unitName: '', dueAt: null, purpose: '', note: '', lines: [{ materialId: radio3.id, quantity: 1, recipient: 'Gefr Funk', accessories: [{ typeId: meta.accessoryTypes[0].id, qty: 3 }] }] });
  // frühere Adresse #/ruecknahme führt auf dieselbe Seite
  await page.goto(`${BASE}#/ruecknahme`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${radio3.code}`);
  await page.getByLabel('FSP zurück Zeile 1', { exact: true }).selectOption('2');
  await page.getByText('Fehlt: 1 FSP').waitFor();
  await shot(page, 'ruecknahme-fsp');
  await page.getByRole('button', { name: 'Rücknahme buchen' }).click();
  await page.getByText('1 Position zurückgenommen.').waitFor();
  const radioAfter = await api('GET', `/materials/${radio3.id}`);
  if (radioAfter.material.accessories[meta.accessoryTypes[0].id] !== 2 || !/1 FSP fehlt/.test(radioAfter.material.notes)) {
    throw new Error(`Fehlender FSP nicht vermerkt: ${JSON.stringify(radioAfter.material)}`);
  }

  // ------------------------------------------------------------ Leihe: Schalter auf der Ausgabeseite, gedruckt wird die Ausgabeliste
  log('Leihe');
  const radio2 = materials.filter((m) => m.name === 'Handfunkgerät HRT')[1];
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.getByLabel('Leihe (Entleiher und Rückgabedatum)').check();
  const in14Days = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  if ((await page.getByLabel('Rückgabe bis *').inputValue()) !== in14Days) throw new Error('Leihe: Rückgabedatum nicht mit der Leihdauer vorbelegt');
  await page.getByLabel('Entleiher *').fill('Hptm Leihmann');
  await page.getByLabel('Zweck / Einsatz').fill('Übung Süd');
  await page.evaluate(() => document.activeElement?.blur());
  await scan(`MB1.${ties.code}`);
  await page.locator('.error-box').getByText(/Verbrauchsmaterial und kann nicht verliehen werden/).waitFor();
  await scan(`MB1.${radio2.code}`);
  await page.getByLabel('Artikelbezeichnung Zeile 1').waitFor();
  if (await page.getByLabel('Empfänger Zeile 1', { exact: true }).count()) throw new Error('Leihe: Empfängerspalte sollte fehlen');
  await shot(page, 'leihe');
  await page.getByRole('button', { name: 'Leihe buchen' }).click();
  await page.getByText(/Leihe L-\d{4}-0001 gebucht/).first().waitFor();
  await page.getByRole('link', { name: 'Ausgabeliste drucken' }).click();
  await page.getByRole('heading', { name: /Leihe L-/ }).waitFor();
  await page.waitForFunction(() => window.__printed >= 3, null, { timeout: 5000 });
  await page.locator('.sheet-preview .msheet').getByText('Hptm Leihmann').waitFor();
  await shot(page, 'leihe-detail');
  await page.emulateMedia({ media: 'print' });
  const loanPdf = await page.pdf({ path: path.join(shots, 'leihe-ausgabeliste.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  const loanText = loanPdf.toString('latin1');
  const loanPages = (loanText.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  const loanBox = loanText.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
  if (loanPages !== 1 || !loanBox || Number(loanBox[1]) <= Number(loanBox[2])) throw new Error(`Leihe: erwartet 1 Seite Ausgabeliste A4 quer, erzeugt ${loanPages} (${loanBox?.slice(1).join(' × ')})`);
  const [loanIssue] = await api('GET', '/issues?kind=loan');
  if (loanIssue.kind !== 'loan' || loanIssue.recipients !== 'Hptm Leihmann' || !loanIssue.dueAt) throw new Error(`Leihe falsch gebucht: ${JSON.stringify(loanIssue)}`);
  await page.goto(`${BASE}#/ausgaben?art=loan`);
  await page.locator('.table').getByText('Hptm Leihmann').waitFor();
  if (await page.locator('.table').getByText('StUffz Beispiel').count()) throw new Error('Filter Leihen zeigt auch Ausgaben');

  // ------------------------------------------------------------ Scannen per Webcam
  log('Webcam');
  writeCameraVideo(`MB1.${drill.code}`);
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.getByRole('button', { name: 'Mit Kamera scannen' }).click();
  const cameraPanel = page.getByRole('dialog', { name: 'Kamera-Scanner' });
  await cameraPanel.getByText(`Erkannt: MB1.${drill.code}`).waitFor({ timeout: 20000 });
  if ((await page.getByLabel('Artikelbezeichnung Zeile 1').inputValue()) !== 'Akkuschrauber 18 V') throw new Error('Kamera-Scan hat das Material nicht übernommen');
  // derselbe Code vor der Kamera wird nicht mehrfach gemeldet
  await page.waitForTimeout(1500);
  if ((await page.locator('.sheet-grid tbody tr').count()) !== 1) throw new Error('Kamera-Scan wurde mehrfach gemeldet');
  await shot(page, 'webcam-ausgabe');
  // Kamera bleibt beim Seitenwechsel offen
  await page.goto(`${BASE}#/einstellungen/scanner`);
  await page.getByRole('heading', { name: 'Webcam (Kamera)' }).waitFor();
  await cameraPanel.waitFor();
  await page.getByRole('button', { name: 'Kamera schließen' }).first().click();
  await cameraPanel.waitFor({ state: 'detached' });

  // ------------------------------------------------------------ Zustände und Kommentar
  log('Zustände und Kommentar');
  const meter = materials.find((m) => m.name === 'Messgerät Isolation');
  await page.goto(`${BASE}#/material/${meter.id}`);
  await page.locator('.comment-card').getByRole('button', { name: 'Hinzufügen' }).click();
  await page.getByLabel('Kommentar', { exact: true }).fill('Messspitze locker, Anzeige flackert');
  await page.locator('.comment-card').getByRole('button', { name: 'Speichern' }).click();
  await page.locator('.comment-text').getByText('Messspitze locker, Anzeige flackert').waitFor();
  await shot(page, 'material-kommentar');
  await page.goto(`${BASE}#/material`);
  const statusFilter = page.getByLabel('Zustand');
  const labels = await statusFilter.locator('option').allTextContents();
  if (labels.join('|') !== 'Alle Zustände|Verfügbar|Ausgegeben oder verliehen|Ausgegeben (MAL)|Leihe|Vorgemerkt|Instandsetzung|Ausgemustert') throw new Error(`Zustandsfilter: ${labels.join('|')}`);
  await statusFilter.selectOption('loan');
  // gefilterte Liste abwarten: nicht verliehenes Material verschwindet
  await page.locator('.table tbody tr').filter({ hasText: 'Akkuschrauber 18 V' }).waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.table').getByText(radio2.supplyNumber).waitFor();
  if ((await page.locator('.table tbody tr').count()) !== 1) throw new Error('Filter Leihe: erwartet genau ein Material');
  await page.locator('.table').getByText('Leihe', { exact: true }).first().waitFor();
  await statusFilter.selectOption('repair');
  await page.locator('.table').getByText('Messgerät Isolation').waitFor();
  await page.locator('.cell-comment').getByText('Messspitze locker, Anzeige flackert').waitFor();
  await shot(page, 'materialliste-instandsetzung');

  // ------------------------------------------------------------ Satz (SE)
  log('Satz');
  await page.goto(`${BASE}#/material/neu`);
  await page.getByLabel('Bezeichnung *').fill('Werkzeugsatz Funk');
  await page.getByRole('button', { name: 'Satz (SE)' }).click();
  await page.getByRole('textbox', { name: /^Seriennummer/ }).fill('WZS-1001');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('heading', { name: 'Etiketten drucken' }).waitFor();
  const kit = (await api('GET', '/materials?search=WZS-1001'))[0];
  if (kit?.kind !== 'single' || kit.unit !== 'SE') throw new Error(`Satz falsch angelegt: ${JSON.stringify(kit)}`);
  await page.goto(`${BASE}#/material?suche=WZS-1001`);
  await page.locator('.table').getByText('Satz', { exact: true }).waitFor();
  // gleiche Versorgungsnummer ohne Seriennummer: Hinweis „Kennung nicht eindeutig“
  await page.goto(`${BASE}#/material/neu`);
  await page.getByLabel('Bezeichnung *').fill('Zweites Messgerät');
  await page.getByRole('textbox', { name: /^Versorgungsnummer/ }).fill('5820-12-345-6789');
  await page.getByRole('note', { name: 'Kennung nicht eindeutig' }).waitFor();
  await shot(page, 'material-kennung-doppelt');
  await page.getByRole('textbox', { name: /^Seriennummer/ }).fill('ZM-1');
  await page.getByRole('note', { name: 'Kennung nicht eindeutig' }).waitFor({ state: 'detached' });

  // ------------------------------------------------------------ Mehrere Listen zusammenfassen
  log('Listen zusammenfassen');
  const krueger = (materialId) => ({ unitName: '2./Beispielbataillon 1', dueAt: null, purpose: '', note: '', lines: [{ materialId, quantity: 1, recipient: 'OFw Krüger' }] });
  const kitIssue = await api('POST', '/issues', krueger(kit.id));
  const radioIssue = await api('POST', '/issues', krueger(radio3.id));
  await page.goto(`${BASE}#/ausgaben/${kitIssue.id}`);
  await page.locator('.sheet-preview .msheet').getByText('1 SE').waitFor();
  await page.goto(`${BASE}#/ausgaben`);
  await page.getByLabel(`${kitIssue.number} markieren`).check();
  await page.getByLabel(`${radioIssue.number} markieren`).check();
  await page.getByRole('button', { name: 'Zusammenfassen und neu unterschreiben' }).click();
  const mergeDialog = page.getByRole('dialog', { name: /^Listen zusammenfassen/ });
  await mergeDialog.getByText('Werkzeugsatz Funk').waitFor();
  await shot(page, 'listen-zusammenfassen');
  const printedMerge = await page.evaluate(() => window.__printed);
  await mergeDialog.getByRole('button', { name: 'Neue Liste mit 2 Zeilen anlegen und drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedMerge, { timeout: 5000 });
  await page.locator('.sheet-preview .msheet').getByText('Werkzeugsatz Funk').waitFor();
  const oldKit = await api('GET', `/issues/${kitIssue.id}`);
  const oldRadioIssue = await api('GET', `/issues/${radioIssue.id}`);
  const merged = await api('GET', `/issues/${oldKit.lines[0].transferredTo}`);
  if (merged.lines.length !== 2 || merged.renewedFromAll.length !== 2 || !oldKit.closedAt || oldRadioIssue.lines[0].transferredTo !== merged.id) {
    throw new Error(`Zusammenfassen falsch: ${JSON.stringify({ merged, oldKit })}`);
  }
  await page.getByText(/zusammengefasst aus/).first().waitFor();
  await page.getByRole('link', { name: radioIssue.number, exact: true }).waitFor();
  await shot(page, 'listen-zusammengefasst');

  // ------------------------------------------------------------ Offen je Empfänger
  log('Offen je Empfänger');
  await page.goto(`${BASE}#/empfaenger`);
  await page.locator('.pick-list').getByRole('button', { name: /OFw Krüger/ }).click();
  for (const name of ['Warnweste Gr. L', 'Werkzeugsatz Funk', 'Handfunkgerät HRT']) await page.locator('.table').getByText(name).first().waitFor();
  const printedRecipient = await page.evaluate(() => window.__printed);
  await page.getByRole('button', { name: 'Zum Abhaken drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedRecipient, { timeout: 5000 });
  await shot(page, 'offen-je-empfaenger');
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: path.join(shots, 'offen-je-empfaenger.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });

  // ------------------------------------------------------------ Bestandsnachweis
  log('Bestandsnachweis');
  await page.goto(`${BASE}#/material`);
  await page.getByText('Akkuschrauber 18 V').waitFor();
  await page.getByRole('button', { name: 'Bestandsnachweis' }).click();
  const stockDialog = page.getByRole('dialog', { name: 'Bestandsnachweis' });
  await stockDialog.getByRole('button', { name: 'Fahrzeug', exact: true }).click();
  await stockDialog.locator('.stock-groups').getByText('Y-123 456').waitFor();
  await stockDialog.locator('.stock-groups').getByText('Ohne Fahrzeug').waitFor();
  await shot(page, 'bestandsnachweis');
  await page.emulateMedia({ media: 'print' });
  const stockPdf = await page.pdf({ path: path.join(shots, 'bestandsnachweis.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  const stockBox = stockPdf.toString('latin1').match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
  if (!stockBox || Number(stockBox[1]) >= Number(stockBox[2])) throw new Error('Bestandsnachweis: erwartet A4 hoch');
  const printedStock = await page.evaluate(() => window.__printed);
  await stockDialog.getByRole('button', { name: 'Drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedStock, { timeout: 5000 });

  // ------------------------------------------------------------ Prüfungen per Scan
  log('Prüfungen');
  await page.goto(`${BASE}#/pruefungen`);
  await page.locator('.table').getByText('Messgerät Isolation').waitFor();
  await page.getByLabel('Prüfart', { exact: true }).selectOption({ label: 'E-Prüfung' });
  await shot(page, 'pruefungen-faellig');
  await page.getByLabel('Zeitraum').selectOption({ label: 'Alle Termine' });
  await page.locator('.table').getByText('Messgerät Isolation').waitFor();
  await page.getByRole('tab', { name: 'Prüfen (Scan)' }).click();
  await page.getByRole('heading', { name: 'Prüfen', exact: true }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${meter.code}`);
  await page.locator('.scan-result-ok').getByText(/Messgerät Isolation“: E-Prüfung eingetragen, nächste/).waitFor();
  await scan(`MB1.${meter.code}`);
  await page.locator('.scan-result-warn').getByText(/bereits eingetragen/).waitFor();
  await shot(page, 'pruefungen-scan');
  const records = await api('GET', '/inspections/records');
  const meterRecord = records.find((r) => r.materialId === meter.id);
  const meterChecked = await api('GET', `/materials/${meter.id}`);
  // die Prüfung auf der Materialseite (Sichtprüfung) steht ebenfalls im Protokoll
  if (records.filter((r) => r.materialId === meter.id).length !== 1 || !records.some((r) => r.typeName === 'Sichtprüfung') || meterRecord?.result !== 'passed' || !(meterChecked.material.inspectionDue > '2026-01-01')) {
    throw new Error(`Prüfung per Scan falsch: ${JSON.stringify({ records, due: meterChecked.material.inspectionDue })}`);
  }
  await page.getByRole('tab', { name: 'Prüfprotokoll' }).click();
  await page.locator('.table').getByText('Messgerät Isolation').waitFor();
  const printedProtocol = await page.evaluate(() => window.__printed);
  await page.getByRole('button', { name: 'Prüfprotokoll drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedProtocol, { timeout: 5000 });
  await shot(page, 'pruefprotokoll');
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: path.join(shots, 'pruefprotokoll.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });

  // ------------------------------------------------------------ Werkstatt: Abgabe mit Beleg, Rückkehr per Scan
  log('Werkstatt');
  await page.goto(`${BASE}#/material/${meter.id}`);
  await page.getByRole('button', { name: 'Weitere' }).click();
  await page.getByRole('menuitem', { name: 'An Werkstatt abgeben' }).click();
  await page.getByRole('heading', { name: 'Werkstatt: Abgabe & Rückkehr' }).waitFor();
  await page.getByRole('region', { name: 'Abgabe' }).getByText('Messgerät Isolation').waitFor();
  // Mangel aus dem Kommentar vorbelegt
  if ((await page.locator('input[aria-label^="Mangel "]').first().inputValue()) !== 'Messspitze locker, Anzeige flackert') throw new Error('Werkstatt: Mangel nicht aus dem Kommentar übernommen');
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${drill.code}`);
  await page.getByLabel('Mangel MK-55821').fill('Akku lädt nicht');
  await page.getByLabel('Werkstatt', { exact: true }).fill('Instandsetzung Nord');
  await page.getByLabel('Auftragsnummer der Werkstatt').fill('WA-4711');
  const photo = await QRCode.toBuffer('Übergabebeleg WA-4711', { type: 'png', width: 480 });
  const pdfDoc = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'latin1');
  await page.getByTestId('document-file').setInputFiles([
    { name: 'Beleg-Foto.png', mimeType: 'image/png', buffer: photo },
    { name: 'Übergabebeleg.pdf', mimeType: 'application/pdf', buffer: pdfDoc },
  ]);
  await page.locator('.doc-thumbs li').nth(1).waitFor();
  await shot(page, 'werkstatt-abgabe');
  await page.getByRole('button', { name: 'An Werkstatt übergeben' }).click();
  await page.getByRole('heading', { name: /Werkstattauftrag/ }).waitFor();
  await page.getByText('Auftrag WA-4711').first().waitFor();
  if ((await page.locator('.doc-list li').count()) !== 2) throw new Error('Werkstatt: erwartet 2 Belege am Auftrag');
  const [order] = await api('GET', '/workshop/orders?status=open');
  const meterInShop = await api('GET', `/materials/${meter.id}`);
  const drillInShop = await api('GET', `/materials/${drill.id}`);
  if (order?.items.length !== 2 || order.documents.length !== 2 || meterInShop.material.status !== 'repair' || drillInShop.material.status !== 'repair') {
    throw new Error(`Werkstatt-Abgabe falsch: ${JSON.stringify(order)}`);
  }
  await shot(page, 'werkstatt-auftrag');
  await page.getByRole('button', { name: 'Beleg Beleg-Foto.jpg anzeigen' }).click();
  const docDialog = page.getByRole('dialog', { name: /Beleg-Foto\.jpg/ });
  await docDialog.locator('.doc-view img').waitFor();
  const printedDoc = await page.evaluate(() => window.__printed);
  await docDialog.getByRole('button', { name: 'Drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedDoc, { timeout: 5000 });
  await shot(page, 'werkstatt-beleg');
  await page.keyboard.press('Escape');
  await docDialog.waitFor({ state: 'detached' });

  // alte Adresse leitet auf die gemeinsame Seite um; der Scan erkennt das Gerät in der Werkstatt
  await page.goto(`${BASE}#/werkstatt/rueckkehr`);
  await page.getByRole('heading', { name: 'Werkstatt: Abgabe & Rückkehr' }).waitFor();
  await page.getByText('In der Werkstatt (2)').waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${drill.code}`);
  await page.getByRole('region', { name: 'Rückkehr' }).getByLabel('Bemerkung MK-55821').fill('Akku getauscht');
  await page.locator('.mini-list li').filter({ hasText: 'Messgerät Isolation' }).getByRole('button', { name: 'Zurück' }).click();
  await shot(page, 'werkstatt-rueckkehr');
  await page.getByRole('button', { name: 'Rückkehr buchen' }).click();
  await page.getByText('2 Geräte aus der Werkstatt zurück.').waitFor();
  const closedOrder = await api('GET', `/workshop/orders/${order.id}`);
  const drillBack = await api('GET', `/materials/${drill.id}`);
  const meterBack = await api('GET', `/materials/${meter.id}`);
  if (!closedOrder.closedAt || drillBack.material.status !== 'active' || meterBack.material.status !== 'active') {
    throw new Error(`Werkstatt-Rückkehr falsch: ${JSON.stringify({ closedOrder, drill: drillBack.material.status, meter: meterBack.material.status })}`);
  }
  await page.goto(`${BASE}#/material/${drill.id}`);
  await page.locator('.workshop-history').getByText(order.number).waitFor();
  await page.locator('.workshop-history').getByText('Mangel: Akku lädt nicht').waitFor();
  await shot(page, 'material-werkstatt');

  // ------------------------------------------------------------ Kalender: Reihe, einzelner Termin, Fristen, Druck, Journal
  log('Kalender');
  const localDate = (offset) =>
    page.evaluate((n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    }, offset);
  const calToday = await localDate(0);
  const calNext = await localDate(14);
  const calMoved = await localDate(15);
  const deDate = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  await page.goto(`${BASE}#/kalender`);
  await page.locator('.cal-month').waitFor();
  await page.getByRole('button', { name: 'Neuer Termin' }).click();
  const eventDialog = page.getByRole('dialog', { name: 'Neuer Termin' });
  await eventDialog.getByLabel('Titel').fill('Prüfung der Kammer');
  if ((await eventDialog.getByLabel('Datum').inputValue()) !== calToday) throw new Error('Neuer Termin: Datum nicht mit heute vorbelegt');
  await eventDialog.getByLabel('Ganztägig (ohne Uhrzeit)').uncheck();
  await eventDialog.getByLabel('Beginn', { exact: true }).fill('09:00');
  await eventDialog.getByLabel('Ende (optional)').fill('10:30');
  await eventDialog.getByLabel('Ort').fill('Kammer');
  await eventDialog.getByLabel('Wiederholen').selectOption('weekly');
  await eventDialog.getByLabel('Wiederholen alle … Wochen').fill('2');
  await eventDialog.locator('.event-preview').getByText(/Alle 2 Wochen am \w+/).waitFor();
  await eventDialog.getByLabel('Erinnerung').selectOption('1');
  await eventDialog.getByLabel('Verknüpfen mit').selectOption('inspection');
  await eventDialog.getByLabel('Prüfart').selectOption({ label: 'Sichtprüfung' });
  await shot(page, 'kalender-termin');
  await eventDialog.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Termin „Prüfung der Kammer“ angelegt.').waitFor();
  const panel = page.locator('.cal-day-panel');
  await panel.getByText('09:00–10:30 Uhr').waitFor();
  await panel.getByRole('link', { name: 'Jetzt prüfen' }).waitFor();
  await page.getByRole('button', { name: /^Hinweise:/ }).click();
  await page.getByRole('menu', { name: 'Hinweise' }).getByText('Heute: 09:00 Prüfung der Kammer').waitFor();
  await page.keyboard.press('Escape');
  if (await page.getByRole('menu', { name: 'Hinweise' }).count()) throw new Error('Hinweise schließen nicht mit Escape');
  const series = await api('GET', `/calendar?from=${calToday}&to=${await localDate(41)}`);
  const seriesDays = series.days.filter((d) => d.events.some((e) => e.title === 'Prüfung der Kammer')).map((d) => d.date);
  if (seriesDays.join() !== [calToday, calNext, await localDate(28)].join()) throw new Error(`Reihe alle 2 Wochen: ${seriesDays.join()}`);

  // nur einen Termin der Reihe um einen Tag verschieben
  await page.goto(`${BASE}#/kalender?monat=${calNext.slice(0, 7)}&tag=${calNext}`);
  await panel.getByRole('button', { name: '„Prüfung der Kammer“ bearbeiten' }).click();
  await page.getByRole('button', { name: /Nur diesen Termin/ }).click();
  const singleDialog = page.getByRole('dialog', { name: 'Einzelnen Termin bearbeiten' });
  await singleDialog.getByLabel('Datum').fill(calMoved);
  await singleDialog.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText(`Termin am ${deDate(calNext)} geändert.`).waitFor();
  await panel.getByText('Prüfung der Kammer').waitFor({ state: 'detached' });
  await page.goto(`${BASE}#/kalender?monat=${calMoved.slice(0, 7)}&tag=${calMoved}`);
  await panel.getByText('einzeln geändert').waitFor();

  // Frist einer Ausgabeliste am Tag der Frist
  const openIssues = await api('GET', '/issues?status=open');
  const dueIssue = openIssues.find((i) => i.dueAt && i.dueAt >= calToday && i.kind === 'issue');
  if (!dueIssue) throw new Error('Kalender: keine offene Ausgabeliste mit Frist');
  await page.goto(`${BASE}#/kalender?monat=${dueIssue.dueAt.slice(0, 7)}&tag=${dueIssue.dueAt}`);
  await panel.getByRole('link', { name: dueIssue.number }).waitFor();
  await panel.getByText('neu unterschreiben').first().waitFor();
  await page.goto(`${BASE}#/kalender`);
  await page.locator('.cal-day.today .cal-chip.kind-event').filter({ hasText: 'Prüfung der Kammer' }).waitFor();
  await shot(page, 'kalender-monat');
  const printedCal = await page.evaluate(() => window.__printed);
  await page.getByRole('button', { name: 'Monat drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedCal, { timeout: 5000 });
  if (!(await page.locator('.print-root .cal-sheet').count())) throw new Error('Kalender: Monatsblatt fehlt im Druck');
  await page.getByRole('tab', { name: 'Liste' }).click();
  await page.locator('.cal-list-day.today').getByText('Prüfung der Kammer').waitFor();
  await shot(page, 'kalender-liste');

  // Feiertage des Bundeslands (Einstellungen → Allgemein)
  await page.goto(`${BASE}#/einstellungen/allgemein`);
  await page.getByLabel('Feiertage').selectOption('BY');
  await page.getByRole('button', { name: 'Speichern' }).last().click();
  await page.getByText('Einstellungen gespeichert.').waitFor();
  const nextYear = Number(calToday.slice(0, 4)) + 1;
  await page.goto(`${BASE}#/kalender?monat=${nextYear}-01`);
  await page.locator('.cal-month').getByText('Heilige Drei Könige').waitFor();

  // Startseite und Journal
  await page.goto(`${BASE}#/`);
  const todo = page.getByRole('region', { name: 'Heute zu tun' });
  await todo.getByText('Prüfung der Kammer').waitFor();
  await todo.getByRole('link', { name: 'Jetzt prüfen' }).first().waitFor();
  await page.goto(`${BASE}#/einstellungen/protokoll`);
  await page.getByLabel('Bereich').selectOption('calendar');
  await page.locator('.table tbody tr').filter({ hasText: 'einzeln geändert, verschoben auf' }).waitFor();
  const calRows = await page.locator('.table tbody tr').count();
  if (calRows !== 2) throw new Error(`Journal „Kalender“: erwartet 2 Einträge, gefunden ${calRows}`);
  await shot(page, 'journal-kalender');

  // ------------------------------------------------------------ Vormerkung: anlegen, Anzeige am Gerät, Kalender, Warnung, Ausgabe per Scan
  log('Vormerkung');
  const resDate = await localDate(3);
  const resRadio = { ...base, name: 'Handfunkgerät HRT', categoryId: cat('Funkgerät'), manufacturer: 'Sepura', model: 'SC20' };
  await api('POST', '/materials', { material: { ...resRadio, serialNumber: 'SC20-90001' } });
  await api('POST', '/materials', { material: { ...resRadio, serialNumber: 'SC20-90002' } });
  const [resA] = await api('GET', '/materials?search=SC20-90001');
  const [resB] = await api('GET', '/materials?search=SC20-90002');
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.getByLabel('Ausgabe am').fill(resDate);
  await page.getByRole('heading', { name: 'Ausgabe vormerken' }).waitFor();
  await page.getByLabel('Zweck / Einsatz').fill('Übung West');
  await page.evaluate(() => document.activeElement?.blur());
  await scan(`MB1.${resA.code}`);
  await page.getByLabel('Empfänger Zeile 1', { exact: true }).fill('OFw Vormerk');
  await page.evaluate(() => document.activeElement?.blur());
  await shot(page, 'vormerken');
  await page.getByRole('button', { name: 'Vormerken' }).click();
  await page.getByRole('heading', { name: /Vormerkung VM-\d{4}-0001 angelegt/ }).waitFor();
  const [reservation] = await api('GET', '/reservations');
  if (reservation.plannedDate !== resDate || reservation.lines[0].materialId !== resA.id || reservation.lines[0].recipient !== 'OFw Vormerk') {
    throw new Error(`Vormerkung falsch angelegt: ${JSON.stringify(reservation)}`);
  }
  // Das Gerät bleibt verfügbar und ist als vorgemerkt gekennzeichnet
  const resShort = `${resDate.slice(8, 10)}.${resDate.slice(5, 7)}.`;
  await page.goto(`${BASE}#/material/${resA.id}`);
  await page.locator('.badge-reserved').getByText(`Vorgemerkt ${resShort}`).first().waitFor();
  await page.getByRole('region', { name: 'Vormerkungen' }).getByRole('link', { name: reservation.number }).waitFor();
  await shot(page, 'material-vorgemerkt');
  const resADetail = await api('GET', `/materials/${resA.id}`);
  if (resADetail.material.status !== 'active' || resADetail.material.reservation?.id !== reservation.id) throw new Error(`Vorgemerktes Gerät: ${JSON.stringify(resADetail.material)}`);
  await page.goto(`${BASE}#/material?status=reserved`);
  await page.locator('.table').getByText('SC20-90001').waitFor();
  if (await page.locator('.table').getByText('SC20-90002').count()) throw new Error('Filter „Vorgemerkt“ zeigt nicht vorgemerktes Material');
  await page.goto(`${BASE}#/vormerkungen`);
  await page.locator('.table').getByText('OFw Vormerk').waitFor();
  await shot(page, 'vormerkungen');
  // im Kalender am Ausgabetag
  await page.goto(`${BASE}#/kalender?monat=${resDate.slice(0, 7)}&tag=${resDate}`);
  await page.locator('.cal-chip.kind-reservations').first().waitFor();
  await panel.getByRole('link', { name: reservation.number }).waitFor();
  await panel.getByText('Ausgabe · OFw Vormerk · Übung West · 1 Zeile').waitFor();
  await shot(page, 'kalender-vormerkung');
  await page.goto(`${BASE}#/`);
  await page.getByRole('region', { name: 'Nächste Termine' }).getByText(`${reservation.number} · OFw Vormerk`).waitFor();

  // normale Ausgabe des vorgemerkten Geräts: Warnung und Rückfrage (hier abgebrochen)
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${resA.code}`);
  await page.getByText(`SC20-90001 ist vorgemerkt: ${reservation.number}`).first().waitFor();
  let reservedQuestion = '';
  page.once('dialog', (d) => {
    reservedQuestion = d.message();
    void d.dismiss();
  });
  await page.getByRole('button', { name: 'Ausgabe buchen' }).click();
  await page.waitForTimeout(500);
  if (!/Vorgemerktes Material/.test(reservedQuestion) || !reservedQuestion.includes(reservation.number)) throw new Error(`Rückfrage bei vorgemerktem Material fehlt: „${reservedQuestion}“`);
  if ((await api('GET', `/materials/${resA.id}`)).material.issuedQty) throw new Error('Vorgemerktes Gerät trotz Abbruch ausgegeben');

  // ausgeben: anderes Gerät derselben Kategorie per Scan statt des vorgemerkten
  await page.goto(`${BASE}#/vormerkungen/${reservation.id}`);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Jetzt ausgeben' }).click();
  await page.getByRole('heading', { name: `Vormerkung ${reservation.number} ausgeben` }).waitFor();
  await page.locator('.handover-box').getByText('0 von 1 gescannt').waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${resB.code}`);
  await page.getByText('SC20-90002 statt SC20-90001 eingetragen.').first().waitFor();
  await page.locator('.handover-box').getByText('1 von 1 gescannt').waitFor();
  if ((await page.getByLabel('Empfänger Zeile 1', { exact: true }).inputValue()) !== 'OFw Vormerk') throw new Error('Ausgabe der Vormerkung: Empfänger nicht übernommen');
  await shot(page, 'vormerkung-ausgeben');
  await page.getByRole('button', { name: 'Ausgabe buchen' }).click();
  await page.getByText(`aus Vormerkung ${reservation.number}`).waitFor();
  const resDone = await api('GET', `/reservations/${reservation.id}`);
  const resAAfter = await api('GET', `/materials/${resA.id}`);
  const resBAfter = await api('GET', `/materials/${resB.id}`);
  if (resDone.status !== 'issued' || !resDone.issueId || resAAfter.material.reservation || resAAfter.material.issuedQty || resBAfter.material.issuedQty !== 1) {
    throw new Error(`Ausgabe der Vormerkung falsch: ${JSON.stringify({ resDone, a: resAAfter.material, b: resBAfter.material })}`);
  }
  await page.goto(`${BASE}#/einstellungen/protokoll`);
  await page.getByLabel('Bereich').selectOption('issue');
  await page.locator('.table tbody tr').filter({ hasText: `Vormerkung ${reservation.number} ausgegeben als` }).waitFor();
  await page.locator('.table tbody tr').filter({ hasText: 'Ausgabe vorgemerkt' }).waitFor();

  // ------------------------------------------------------------ Rücknahme und Ausgabe in einem Schritt (Gerätetausch)
  log('Tausch');
  await api('POST', '/materials', { material: { ...resRadio, serialNumber: 'SC20-91001' } });
  await api('POST', '/materials', { material: { ...resRadio, serialNumber: 'SC20-91002' } });
  const [swapOld] = await api('GET', '/materials?search=SC20-91001');
  const [swapNew] = await api('GET', '/materials?search=SC20-91002');
  await api('POST', '/issues', { unitName: '', dueAt: null, purpose: '', note: '', lines: [{ materialId: swapOld.id, quantity: 1, recipient: 'Gefr Tausch' }] });
  await page.goto(`${BASE}#/ausgabe`);
  await page.getByRole('heading', { name: 'Ausgabe & Rücknahme' }).waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${swapOld.code}`);
  await scan(`MB1.${swapNew.code}`);
  await page.getByRole('region', { name: 'Rücknahme' }).getByText('Gefr Tausch').waitFor();
  if ((await page.getByLabel('Versorgungsnummer Zeile 1', { exact: true }).inputValue()) !== 'SC20-91002') throw new Error('Tausch: neues Gerät nicht auf der Ausgabeliste');
  await page.getByLabel('Empfänger Zeile 1', { exact: true }).fill('Gefr Tausch');
  await page.evaluate(() => document.activeElement?.blur());
  await shot(page, 'ausgabe-und-ruecknahme');
  await page.getByRole('button', { name: 'Rücknahme und Ausgabe buchen' }).click();
  await page.getByText('Außerdem 1 Position zurückgenommen.').waitFor();
  const swapOldAfter = await api('GET', `/materials/${swapOld.id}`);
  const swapNewAfter = await api('GET', `/materials/${swapNew.id}`);
  if (swapOldAfter.material.issuedQty !== 0 || swapNewAfter.material.issuedQty !== 1) {
    throw new Error(`Tausch falsch gebucht: ${JSON.stringify({ old: swapOldAfter.material.issuedQty, neu: swapNewAfter.material.issuedQty })}`);
  }

  // ------------------------------------------------------------ Weitere Seiten
  log('Weitere Seiten');
  for (const [hash, name, text] of [
    ['#/', 'uebersicht', 'Aktuell ausgegeben'],
    ['#/ausgaben', 'ausgaben', 'Ausgabelisten'],
    ['#/bewegungen', 'bewegungen', 'Bewegungen'],
    ['#/empfaenger', 'empfaenger', 'Offen je Empfänger'],
    ['#/etiketten', 'etiketten', 'Standard'],
  ]) {
    await page.goto(`${BASE}${hash}`);
    await page.getByText(text).first().waitFor();
    await shot(page, name);
  }
  // Etiketten stehen unter Einstellungen, die Übersichten als Reiter
  if (!page.url().endsWith('#/einstellungen/etiketten')) throw new Error(`#/etiketten leitet nicht weiter: ${page.url()}`);
  await page.locator('.settings-nav').getByRole('link', { name: 'Etiketten' }).waitFor();
  await page.goto(`${BASE}#/bewegungen`);
  await page.getByRole('navigation', { name: 'Übersichten' }).getByRole('link', { name: 'Vormerkungen' }).click();
  await page.getByRole('heading', { name: 'Vormerkungen' }).waitFor();
  if (!(await page.locator('.nav-link.active', { hasText: 'Übersichten' }).count())) throw new Error('Menüpunkt „Übersichten“ ist bei Vormerkungen nicht markiert');

  // ------------------------------------------------------------ CSV-Import
  log('CSV-Import');
  await page.goto(`${BASE}#/material`);
  await page.getByRole('link', { name: 'CSV-Import' }).click();
  await page.getByRole('heading', { name: 'Material importieren' }).waitFor();
  const csv =
    '\ufeffBezeichnung;Menge;Lagerort;Kategorie;Seriennr.;Fahrzeug;Kaufdatum;QR-Code\r\n' +
    'Messschieber digital;1;Werkstatt;Messtechnik;MS-001;Y-999 001;01.02.2024;MB1.ALT\r\n' +
    'Messschieber digital;1;Werkstatt;Messtechnik;MS-001;;;\r\n' +
    'Atemschutzmaske FFP2;200;Hauptlager;Schutzausrüstung;;;;\r\n' +
    ';1;Werkstatt;;;;;\r\n';
  await page.getByTestId('import-file').setInputFiles({ name: 'Bestand.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await page.getByText('Spalten zuordnen').waitFor();
  await shot(page, 'import-zuordnen');
  await page.getByRole('button', { name: 'Prüfen', exact: true }).click();
  await page.getByTestId('import-summary').getByText('2 werden angelegt').waitFor();
  await page.getByText(/Wird neu angelegt: Kategorie „Messtechnik“.*Fahrzeug „Y-999 001“/).waitFor();
  await shot(page, 'import-pruefung');
  await page.getByRole('button', { name: '2 Materialien importieren' }).click();
  await page.getByRole('button', { name: '2 Materialien anlegen' }).click();
  await page.getByRole('heading', { name: '2 Materialien importiert' }).waitFor();
  await shot(page, 'import-fertig');
  const imported = await api('GET', '/materials?search=Messschieber');
  const importedVehicle = (await api('GET', '/meta')).vehicles.find((v) => v.name === 'Y-999 001');
  if (imported.length !== 1 || !importedVehicle || imported[0].vehicleId !== importedVehicle.id || imported[0].code === 'MB1.ALT') {
    throw new Error(`CSV-Import fehlerhaft: ${JSON.stringify(imported)}`);
  }
  await page.getByRole('button', { name: 'Etiketten drucken' }).click();
  await page.getByText('Messschieber digital').first().waitFor();

  // ------------------------------------------------------------ Inventur
  log('Inventur');
  await page.goto(`${BASE}#/inventur`);
  await page.getByText('Noch keine Inventur abgeschlossen').waitFor();
  await page.getByRole('button', { name: 'Inventur beginnen' }).click();
  await page.getByRole('dialog', { name: 'Inventur beginnen' }).getByRole('button', { name: 'Beginnen' }).click();
  await page.getByText('Inventur INV-0001 begonnen.').waitFor();
  await page.locator('.stocktake-scan').waitFor();
  await page.locator('body').click({ position: { x: 700, y: 120 } });
  await scan(`MB1.${drill.code}`);
  await page.locator('.scan-result-ok').getByText('MK-55821 Akkuschrauber 18 V erfasst.').waitFor();
  await scan(`MB1.${radio.code}`);
  await page.locator('.scan-result-warn').getByText(/ausgegeben an StUffz Beispiel/).waitFor();
  await scan(`MB1.${imported[0].code}`);
  await page.locator('.scan-result-warn').getByText('gehört zum Lagerort „Werkstatt“').waitFor();
  await scan(`MB1.${vest.code}`);
  const countDialog = page.getByRole('dialog', { name: 'Zählen: Warnweste Gr. L' });
  await countDialog.getByLabel('Gezählte Menge').fill('36');
  await shot(page, 'inventur-zaehlen');
  await countDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await page.locator('.scan-result-warn').getByText(/36 EA gezählt \(erwartet 38 EA\)/).waitFor();
  await shot(page, 'inventur-erfassung');
  await page.locator('.segmented').getByRole('button', { name: /Abweichungen/ }).click();
  await page.locator('.stocktake-table').getByText('Falscher Lagerort').waitFor();
  await shot(page, 'inventur-abweichungen');
  await page.getByRole('button', { name: 'Abschließen' }).click();
  const closeDialog = page.getByRole('dialog', { name: 'Inventur INV-0001 abschließen' });
  await closeDialog.getByText(/als fehlend vermerkt/).waitFor();
  await shot(page, 'inventur-abschliessen');
  await closeDialog.getByRole('button', { name: 'Inventur abschließen' }).click();
  await page.getByText('Inventur INV-0001 abgeschlossen.').waitFor();
  await page.locator('.title-number + .badge').getByText('Abgeschlossen').waitFor();
  const printedBefore = await page.evaluate(() => window.__printed);
  await page.getByRole('button', { name: 'Protokoll drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedBefore, { timeout: 5000 });
  await shot(page, 'inventur-ergebnis');
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: path.join(shots, 'inventurprotokoll.pdf'), format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  await page.emulateMedia({ media: 'screen' });
  const vestAfter = await api('GET', `/materials/${vest.id}`);
  if (vestAfter.material.quantity !== 36 + vestAfter.material.issuedQty) throw new Error(`Inventur: Bestand Warnweste nicht übernommen (${vestAfter.material.quantity})`);
  const shifted = await api('GET', `/materials/${imported[0].id}`);
  if (shifted.material.locationId !== meta.locations[0].id || !shifted.material.lastSeenAt) throw new Error('Inventur: Lagerort nicht zugeordnet');
  await page.goto(`${BASE}#/inventur`);
  await page.locator('.table').getByText('INV-0001').waitFor();
  await shot(page, 'inventur-liste');

  // Etiketten-Editor: Element verschieben und speichern
  log('Etiketten-Editor');
  const layouts = await api('GET', '/label-layouts');
  await page.goto(`${BASE}#/etiketten/layout/${layouts[0].id}`);
  await page.locator('.el-overlay').first().waitFor();
  const overlay = page.locator('.el-overlay').nth(1);
  const box = await overlay.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 12, { steps: 6 });
  await page.mouse.up();
  await page.getByText('Nicht gespeichert').waitFor();
  await shot(page, 'etiketten-editor');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Layout gespeichert.').waitFor();

  for (const tab of ['allgemein', 'stammdaten', 'ausgabeliste', 'scanner', 'benutzer', 'sicherung', 'protokoll']) {
    await page.goto(`${BASE}#/einstellungen/${tab}`);
    await page.locator('.settings-body .card').first().waitFor();
    if (tab === 'sicherung') {
      await page.getByRole('button', { name: 'Jetzt sichern' }).click();
      await page.getByText('Sicherung erstellt.').waitFor();
    }
    if (tab === 'allgemein') {
      const version = (await page.getByTestId('app-version').textContent()) ?? '';
      if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error(`Version fehlt unter Einstellungen → Allgemein: „${version}“`);
    }
    if (tab === 'scanner') {
      await scan(`MB1.${radio.code}`);
      await page.locator('.scan-log').getByText(radio.supplyNumber).first().waitFor();
    }
    await shot(page, `einstellungen-${tab}`);
  }

  // Lange Ausgabeliste: Seite 1 mit 19 Zeilen, Folgeseite mit 21 Zeilen
  log('Lange Ausgabeliste');
  const long = await api('POST', '/issues', {
    unitName: '3./Beispielbataillon 1',
    dueAt: null,
    purpose: 'Ausbildung',
    note: '',
    lines: Array.from({ length: 25 }, (_, i) => ({ materialId: ties.id, quantity: 2, recipient: `Gefr Muster ${i + 1}` })),
  });
  await page.goto(`${BASE}#/ausgaben/${long.id}`);
  await page.locator('.sheet-preview .msheet').nth(1).getByText('Gefr Muster 25').waitFor();
  const printedLong = await page.evaluate(() => window.__printed);
  await page.getByRole('button', { name: 'Ausgabeliste drucken' }).click();
  await page.waitForFunction((n) => window.__printed > n, printedLong, { timeout: 5000 });
  await page.emulateMedia({ media: 'print' });
  const longPdf = await page.pdf({ path: path.join(shots, 'ausgabeliste-lang.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  const longPages = (longPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  if (longPages !== 2) throw new Error(`Lange Ausgabeliste: erwartet 2 Seiten, erzeugt ${longPages}`);

  // Hinweis, wenn die externe Festplatte fehlt (Ordner unter einer Datei lässt sich nicht anlegen)
  log('Sicherungshinweis');
  writeFileSync(path.join(dataDir, 'laufwerk-e'), '');
  await api('POST', '/backups/password', { password: 'Sicherung-Geheim-1' });
  await api('PUT', '/backups/settings', { secondFolder: path.join(dataDir, 'laufwerk-e', 'MatBew') });
  await page.goto(`${BASE}#/`);
  await page.reload(); // Einstellungen wurden direkt über die Schnittstelle geändert
  await page.getByRole('region', { name: 'Hinweise zur Datensicherung' }).getByText('Externe Festplatte anschließen').waitFor();
  await page.locator('.hints-btn.tone-error, .hints-btn.tone-warn').waitFor();
  await page.getByRole('button', { name: /^Hinweise:/ }).click();
  await page.getByRole('menu', { name: 'Hinweise' }).getByRole('menuitem', { name: /Externe Festplatte anschließen/ }).waitFor();
  await shot(page, 'uebersicht-sicherungshinweis');
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}#/einstellungen/sicherung`);
  await page.getByText('nicht angeschlossen', { exact: true }).waitFor();
  await shot(page, 'sicherung-festplatte-fehlt');
  await page.getByText('Aufbewahrung je Speicherort').scrollIntoViewIfNeeded();
  await shot(page, 'sicherung-aufbewahrung');

  // Dunkles Layout
  log('Dunkles Layout');
  await page.goto(`${BASE}#/`);
  await page.getByTitle('Dunkles Layout').click();
  await page.getByText('Aktuell ausgegeben').waitFor();
  await shot(page, 'uebersicht-dunkel');

  await browser.close();
  writeFileSync(path.join(shots, 'fehler.txt'), errors.join('\n'));
  if (errors.length) throw new Error(`Fehler in der Oberfläche:\n${errors.join('\n')}`);
  console.log(`E2E erfolgreich – ${step} Bildschirmfotos in ${shots}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close().catch(() => undefined);
    cleanup();
    setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
  });
