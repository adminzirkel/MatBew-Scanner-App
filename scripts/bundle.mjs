/**
 * Bündelt den Programmteil (Electron-Hauptprozess + Datenserver) mit esbuild zu einzelnen
 * CommonJS-Dateien in build/. So braucht das Windows-Programm keine node_modules –
 * und keine nativen Module (SQLite ist in Electron/Node eingebaut: node:sqlite).
 *
 *   node scripts/bundle.mjs        → build/main.cjs (Programm)
 *   node scripts/bundle.mjs dev    → build/dev-server.cjs (Datenserver für die Entwicklung im Browser)
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const target = process.argv[2] ?? 'desktop';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  logLevel: 'warning',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
};

if (target === 'dev') {
  await build({ ...common, entryPoints: ['server/dev.ts'], outfile: 'build/dev-server.cjs' });
} else {
  await build({ ...common, entryPoints: ['desktop/main.ts'], outfile: 'build/main.cjs', external: ['electron'] });
}
