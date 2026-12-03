/**
 * HTTP-Schnittstelle NUR für die Entwicklung im Browser (npm run dev:server).
 * Lauscht ausschließlich auf 127.0.0.1 – im Programm gibt es keinen Netzwerkdienst,
 * dort läuft alles über die Programm-Brücke (IPC).
 */
import http from 'node:http';
import type { ApiRequest, ApiResponse } from './api';

const MAX_BODY = 160 * 1024 * 1024; // Wiederherstellung einer hochgeladenen Sicherung
const MAX_BODY_DEFAULT = 12 * 1024 * 1024;

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'",
};

export interface Listener {
  close(): Promise<void>;
  port: number;
}

export function listenLocal(handle: (req: ApiRequest) => Promise<ApiResponse>, port: number): Promise<Listener> {
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      const data = JSON.stringify(body ?? null);
      res.writeHead(status, { ...HEADERS, 'Content-Length': Buffer.byteLength(data) });
      res.end(data);
    };
    const url = req.url ?? '/';
    if (!url.startsWith('/api/')) return send(404, { error: 'Nicht gefunden.' });
    const method = (req.method ?? 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return send(405, { error: 'Methode nicht erlaubt.' });
    const limit = url.startsWith('/api/backups/restore') ? MAX_BODY : MAX_BODY_DEFAULT;
    const chunks: Buffer[] = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        aborted = true;
        send(413, { error: 'Anfrage zu groß.' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      let body: unknown = undefined;
      if (chunks.length) {
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, { error: 'Ungültige Anfrage (kein JSON).' });
        }
      }
      const auth = req.headers.authorization ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
      handle({ method, path: url.slice(4), body, token, client: 'entwicklung' })
        .then((r) => send(r.status, r.body))
        .catch(() => send(500, { error: 'Interner Fehler.' }));
    });
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : port,
        close: () =>
          new Promise<void>((r) => {
            server.close(() => r());
            server.closeAllConnections();
          }),
      });
    });
  });
}
