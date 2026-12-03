import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Core } from './core';
import { CertificateMismatchError, parseAddress, probeCertificate, remoteRequest } from './remoteClient';

let dir: string;
let core: Core;
let port: number;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matbew-net-'));
  core = Core.open({ dataDir: dir, appVersion: 'test', scheduler: false });
  await core.setNetwork({ enabled: true, port: 0 });
  port = core.serverInfo().network.port;
  expect(core.serverInfo().network.error).toBeNull();
}, 30_000);

afterAll(async () => {
  await core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Netzwerkzugang (HTTPS mit Zertifikat-Pinning)', () => {
  it('verbindet sich nur mit dem bestätigten Zertifikat', async () => {
    const probe = await probeCertificate('127.0.0.1', port);
    expect(probe.fingerprint).toBe(await core.fingerprint());

    const ok = await remoteRequest({ host: '127.0.0.1', port, ...probe }, { method: 'GET', path: '/hello' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ app: 'MatBew', needsSetup: true });

    const setup = await remoteRequest(
      { host: 'localhost', port, ...probe },
      { method: 'POST', path: '/setup', body: { orgName: 'Netz', admin: { username: 'admin', password: 'Test-Passwort-123' } } },
    );
    expect(setup.status).toBe(200);
    const token = (setup.body as { token: string }).token;
    const list = await remoteRequest({ host: '127.0.0.1', port, ...probe }, { method: 'GET', path: '/materials', token });
    expect(list).toEqual({ status: 200, body: [] });

    const wrong = { host: '127.0.0.1', port, certPem: probe.certPem, fingerprint: probe.fingerprint.replace(/^../, '00') };
    await expect(remoteRequest(wrong, { method: 'GET', path: '/hello' })).rejects.toBeInstanceOf(CertificateMismatchError);
  });

  it('erzeugt ein Zertifikat, das auch BoringSSL (Electron) als eigene Wurzel annimmt', async () => {
    const { certPem } = await probeCertificate('127.0.0.1', port);
    const cert = new X509Certificate(certPem);
    expect(cert.ca).toBe(true);
    expect(cert.checkIssued(cert)).toBe(true);
    expect(cert.keyUsage ?? []).toEqual(expect.arrayContaining(['1.3.6.1.5.5.7.3.1']));
    expect(cert.subjectAltName).toContain('IP Address:127.0.0.1');
  });

  it('liest Adressen mit und ohne Port', () => {
    expect(parseAddress('192.168.1.20', 47800)).toEqual({ host: '192.168.1.20', port: 47800 });
    expect(parseAddress('https://lager-pc:5000/', 47800)).toEqual({ host: 'lager-pc', port: 5000 });
    expect(() => parseAddress('', 47800)).toThrow();
  });
});
