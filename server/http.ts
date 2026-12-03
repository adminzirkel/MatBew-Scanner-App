/**
 * Netzwerkzugang des Datenservers (für weitere Arbeitsplätze im Netzwerk).
 *
 * - Nur HTTPS (TLS). Das Zertifikat erzeugt der Server beim ersten Start selbst (10 Jahre gültig).
 *   Arbeitsplätze vertrauen genau diesem Zertifikat („Fingerabdruck“, beim Verbinden bestätigt) –
 *   ein fremder Rechner im Netz kann sich so nicht als Server ausgeben.
 * - Nur Pfade unter /api, JSON, begrenzte Größe, Sicherheits-Header.
 */
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { ApiRequest, ApiResponse } from './api';

export interface TlsMaterial {
  cert: string;
  key: string;
  fingerprint: string;
}

/** SHA-256-Fingerabdruck „AB:CD:…“ → kurz und lesbar zum Vergleichen: „ABCD-EF12-…“ (die ersten 16 Bytes). */
export function shortFingerprint(fp: string): string {
  const hex = fp.replace(/:/g, '').toUpperCase();
  return (hex.slice(0, 32).match(/.{4}/g) ?? []).join('-');
}

export function certFingerprint(certPem: string): string {
  return new X509Certificate(certPem).fingerprint256;
}

export function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

export async function ensureCertificate(dir: string, serverName: string): Promise<TlsMaterial> {
  const certFile = path.join(dir, 'zertifikat.pem');
  const keyFile = path.join(dir, 'schluessel.pem');
  if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
    const cert = fs.readFileSync(certFile, 'utf8');
    return { cert, key: fs.readFileSync(keyFile, 'utf8'), fingerprint: certFingerprint(cert) };
  }
  const { generate } = await import('selfsigned');
  const now = new Date();
  const hostname = os.hostname();
  const pems = await generate([{ name: 'commonName', value: `MatBew-Server ${serverName || hostname}`.slice(0, 64) }], {
    keyType: 'ec',
    curve: 'P-256',
    algorithm: 'sha256',
    notBeforeDate: new Date(now.getTime() - 86_400_000),
    notAfterDate: new Date(now.getTime() + 10 * 365 * 86_400_000),
    extensions: [
      // Selbst signierte Wurzel: Der Arbeitsplatz vertraut genau diesem Zertifikat (ca + Fingerabdruck).
      // Ohne keyCertSign lehnt BoringSSL (Electron) das Zertifikat als eigenen Aussteller ab.
      { name: 'basicConstraints', cA: true, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyCertSign: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 2, value: hostname },
          { type: 7, ip: '127.0.0.1' },
          ...localAddresses().map((ip) => ({ type: 7 as const, ip })),
        ],
      },
    ],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert, 'utf8');
  return { cert: pems.cert, key: pems.private, fingerprint: certFingerprint(pems.cert) };
}

const MAX_BODY = 160 * 1024 * 1024; // Wiederherstellung einer hochgeladenen Sicherung
const MAX_BODY_DEFAULT = 12 * 1024 * 1024;

const SECURITY_HEADERS = {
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

/**
 * Schnittstelle im Netzwerk anbieten. Mit `tls` als HTTPS (Normalbetrieb), ohne nur für die
 * Entwicklung (dann ausschließlich auf 127.0.0.1).
 */
export function listen(
  handle: (req: ApiRequest) => Promise<ApiResponse>,
  opts: { port: number; tls?: TlsMaterial; host?: string },
): Promise<Listener> {
  const onRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const send = (status: number, body: unknown) => {
      const data = JSON.stringify(body ?? null);
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': Buffer.byteLength(data) });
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
      const client = `${req.socket.remoteAddress ?? '?'}`.replace(/^::ffff:/, '');
      handle({ method, path: url.slice(4), body, token, client })
        .then((r) => send(r.status, r.body))
        .catch(() => send(500, { error: 'Interner Fehler.' }));
    });
  };

  const server = opts.tls
    ? https.createServer({ cert: opts.tls.cert, key: opts.tls.key, minVersion: 'TLSv1.2' }, onRequest)
    : http.createServer(onRequest);
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? (opts.tls ? '0.0.0.0' : '127.0.0.1'), () => {
      server.off('error', reject);
      const address = server.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : opts.port,
        close: () =>
          new Promise<void>((r) => {
            server.close(() => r());
            server.closeAllConnections();
          }),
      });
    });
  });
}
