/**
 * Erzeugt das Programmsymbol desktop/icon.png (512 × 512) aus public/favicon.svg.
 * electron-builder macht daraus das Windows-Symbol (.ico).
 * Benötigt Playwright mit Chromium.  Aufruf: npm run icons
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/opt/node-tools/node_modules/playwright'));
}

const svg = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8');
const size = 512;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: size, height: size } });
await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
await page.screenshot({ path: 'desktop/icon.png', omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
await browser.close();
console.log('erstellt desktop/icon.png');
