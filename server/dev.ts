/**
 * Datenserver für die Entwicklung im Browser (npm run dev:server + npm run dev):
 * Daten im Ordner .devdata, Schnittstelle nur auf 127.0.0.1:47801 (Vite leitet /api weiter).
 */
import path from 'node:path';
import { Core } from './core';
import { listenLocal } from './devHttp';

declare const __APP_VERSION__: string;

const dataDir = path.resolve(process.env.MATBEW_DATA_DIR ?? '.devdata');
const port = Number(process.env.MATBEW_DEV_PORT ?? 47801);
const core = Core.open({ dataDir, appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev', log: (m) => console.log(`[matbew] ${m}`) });

void listenLocal((req) => core.handle(req), port).then((listener) => {
  console.log(`[matbew] Entwicklungs-Datenserver: http://127.0.0.1:${listener.port}/api – Daten in ${dataDir}`);
  const stop = async () => {
    await listener.close();
    await core.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
});
