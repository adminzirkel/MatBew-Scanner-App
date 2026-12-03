/**
 * Verbindung eines Arbeitsplatzes zum Datenserver über HTTPS.
 *
 * Der Arbeitsplatz vertraut genau einem Zertifikat: dem, dessen Fingerabdruck beim Einrichten
 * bestätigt wurde (Zertifikat-Pinning). Stimmt der Fingerabdruck nicht, wird die Verbindung
 * abgebrochen, bevor Anmeldedaten gesendet werden.
 */
import https from 'node:https';
import tls from 'node:tls';
import type { ApiRequest, ApiResponse } from './api';
import { certFingerprint } from './http';

export interface RemoteTarget {
  host: string;
  port: number;
  certPem: string;
  fingerprint: string;
}

export function parseAddress(input: string, defaultPort: number): { host: string; port: number } {
  const text = input.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const m = /^\[?([^\]]+?)\]?(?::(\d{1,5}))?$/.exec(text);
  if (!m || !m[1]) throw new Error('Ungültige Adresse.');
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (!(port > 0 && port < 65536)) throw new Error('Ungültiger Port.');
  return { host: m[1], port };
}

/** Zertifikat des Servers abholen (ohne etwas zu senden) – zum Anzeigen und Bestätigen des Fingerabdrucks. */
export function probeCertificate(host: string, port: number, timeoutMs = 8000): Promise<{ certPem: string; fingerprint: string }> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, rejectUnauthorized: false, servername: /^[\d.]+$|:/.test(host) ? undefined : host }, () => {
      const cert = socket.getPeerCertificate(false);
      socket.end();
      if (!cert?.raw) return reject(new Error('Der Server hat kein Zertifikat gesendet.'));
      const b64 = cert.raw.toString('base64').match(/.{1,64}/g)!.join('\n');
      const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
      resolve({ certPem, fingerprint: certFingerprint(certPem) });
    });
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error('Zeitüberschreitung – Server nicht erreichbar.'));
    });
    socket.once('error', (err: NodeJS.ErrnoException) => reject(new Error(connectionMessage(err))));
  });
}

function connectionMessage(err: NodeJS.ErrnoException): string {
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'Verbindung abgelehnt – läuft MatBew auf dem Server mit eingeschaltetem Netzwerkzugang?';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Servername nicht gefunden.';
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Server nicht erreichbar (Netzwerk oder Firewall prüfen).';
    case 'ECONNRESET':
      return 'Verbindung unterbrochen.';
    default:
      return err.message;
  }
}

export class CertificateMismatchError extends Error {
  constructor() {
    super(
      'Das Zertifikat des Servers hat sich geändert. Aus Sicherheitsgründen wird keine Verbindung aufgebaut. ' +
        'Wenn der Server neu eingerichtet wurde, die Verbindung in den Einstellungen neu einrichten.',
    );
  }
}

/** Anfrage an den Server senden – nur, wenn sein Zertifikat dem gespeicherten entspricht. */
export function remoteRequest(target: RemoteTarget, req: Omit<ApiRequest, 'client'>, timeoutMs = 30_000): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const payload = req.body === undefined ? undefined : Buffer.from(JSON.stringify(req.body), 'utf8');
    let mismatch = false;
    const request = https.request(
      {
        host: target.host,
        port: target.port,
        method: req.method,
        path: `/api${req.path}`,
        ca: target.certPem,
        // Der Rechnername/die IP ist egal – entscheidend ist der bestätigte Fingerabdruck.
        checkServerIdentity: (_host, cert) => {
          if (cert.fingerprint256 !== target.fingerprint) {
            mismatch = true;
            return new CertificateMismatchError();
          }
          return undefined;
        },
        servername: /^[\d.]+$|:/.test(target.host) ? undefined : target.host,
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          ...(req.token ? { Authorization: `Bearer ${req.token}` } : {}),
        },
        timeout: timeoutMs,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = { error: 'Ungültige Antwort vom Server.' };
          }
          resolve({ status: res.statusCode ?? 500, body });
        });
      },
    );
    request.on('timeout', () => request.destroy(Object.assign(new Error('Zeitüberschreitung'), { code: 'ETIMEDOUT' })));
    request.on('error', (err: NodeJS.ErrnoException) => {
      if (mismatch || err instanceof CertificateMismatchError) return reject(new CertificateMismatchError());
      if (err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || err.code === 'SELF_SIGNED_CERT_IN_CHAIN' || err.code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
        return reject(new CertificateMismatchError());
      }
      reject(new Error(connectionMessage(err)));
    });
    if (payload) request.write(payload);
    request.end();
  });
}
