import { useState, type FormEvent } from 'react';
import type { LoginResult } from '../../shared/types';
import { Icon } from '../components/Icons';
import { apiPost, errorText, setToken } from '../lib/api';
import { getDesktop, type DesktopState, type ProbeResult } from '../lib/desktop';

type ModeStep = 'choose' | 'server' | 'client';

export function SetupPage({ desktop, step, onDone }: { desktop: DesktopState | null; step: 'mode' | 'admin'; onDone: () => void }) {
  return (
    <div className="auth-screen">
      <div className="auth-card auth-wide">
        <div className="auth-brand">
          <div className="brand-mark big">
            <Icon name="box" size={30} />
          </div>
          <div>
            <h1>MatBew einrichten</h1>
            <p className="muted">Materialbewirtschaftung mit QR-Etiketten</p>
          </div>
        </div>
        {step === 'mode' ? <ModeSetup desktop={desktop!} onDone={onDone} /> : <AdminSetup onDone={onDone} />}
      </div>
    </div>
  );
}

function ModeSetup({ desktop, onDone }: { desktop: DesktopState; onDone: () => void }) {
  const [step, setStep] = useState<ModeStep>('choose');
  const [dataDir, setDataDir] = useState(desktop.defaultDataDir);
  const [address, setAddress] = useState('');
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = getDesktop()!;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'choose') {
    return (
      <>
        <p>Wie soll dieser Rechner MatBew nutzen?</p>
        <div className="mode-grid">
          <button type="button" className="mode-card" onClick={() => setStep('server')}>
            <Icon name="database" size={28} />
            <strong>Dieser PC speichert die Daten</strong>
            <span>Für den ersten bzw. zentralen Rechner. Die Datenbank liegt hier, weitere Arbeitsplätze können sich verbinden.</span>
          </button>
          <button type="button" className="mode-card" onClick={() => setStep('client')}>
            <Icon name="wifi" size={28} />
            <strong>Mit einem MatBew-Server verbinden</strong>
            <span>Für weitere Arbeitsplätze. Alle Daten bleiben zentral auf dem Server.</span>
          </button>
        </div>
      </>
    );
  }

  if (step === 'server') {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await d.setupServer({ dataDir });
            onDone();
          });
        }}
      >
        <h2>Datenordner</h2>
        <p className="muted">
          Hier liegen Datenbank, Zertifikat und – standardmäßig – die automatischen Sicherungen. Empfehlung: ein lokaler Ordner auf
          einem Laufwerk mit BitLocker-Verschlüsselung. Sicherungen zusätzlich auf ein NAS oder einen USB-Datenträger (Einstellungen →
          Datensicherung).
        </p>
        <div className="field">
          <span>Ordner</span>
          <div className="input-with-btn">
            <input value={dataDir} onChange={(e) => setDataDir(e.target.value)} required />
            <button
              type="button"
              className="btn"
              onClick={() =>
                void d.chooseFolder('Datenordner wählen', dataDir).then((p) => {
                  if (p) setDataDir(p);
                })
              }
            >
              Ändern …
            </button>
          </div>
        </div>
        {error && <p className="error-box">{error}</p>}
        <div className="row end">
          <button type="button" className="btn" onClick={() => setStep('choose')}>
            Zurück
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Weiter
          </button>
        </div>
      </form>
    );
  }

  return (
    <div>
      <h2>Server verbinden</h2>
      {!probe ? (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void run(async () => setProbe(await d.probeServer(address)));
          }}
        >
          <p className="muted">
            Adresse des Server-PCs (Rechnername oder IP-Adresse, optional mit Port). Sie steht auf dem Server unter Einstellungen → Server & Netzwerk.
          </p>
          <label className="field">
            <span>Server-Adresse</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="z. B. 192.168.1.20 oder LAGER-PC:47800" required autoFocus />
          </label>
          {error && <p className="error-box">{error}</p>}
          <div className="row end">
            <button type="button" className="btn" onClick={() => setStep('choose')}>
              Zurück
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Verbinde …' : 'Verbindung prüfen'}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <div className="info-box">
            <p>
              Gefunden: <strong>{probe.serverName}</strong> ({probe.host}:{probe.port}, Version {probe.version})
            </p>
            <p>Bitte den Fingerabdruck mit der Anzeige auf dem Server vergleichen (Einstellungen → Server & Netzwerk):</p>
            <p className="fingerprint">{probe.fingerprint}</p>
            <p className="muted small">
              Nur wenn beide übereinstimmen, ist sichergestellt, dass sich dieser Arbeitsplatz mit dem richtigen Server verbindet. Die
              Verbindung ist verschlüsselt (TLS).
            </p>
          </div>
          {error && <p className="error-box">{error}</p>}
          <div className="row end">
            <button type="button" className="btn" onClick={() => setProbe(null)}>
              Abbrechen
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await d.connectServer({ host: probe.host, port: probe.port, serverName: probe.serverName });
                  onDone();
                })
              }
            >
              <Icon name="check" /> Stimmt überein – verbinden
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AdminSetup({ onDone }: { onDone: () => void }) {
  const [orgName, setOrgName] = useState('');
  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return setError('Die Passwörter stimmen nicht überein.');
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost<LoginResult>('/setup', { orgName, admin: { username, displayName: displayName || username, password } });
      setToken(r.token);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <h2>Organisation und Administrator</h2>
      <p className="muted">Der Administrator verwaltet Benutzer, Einstellungen und Datensicherung. Weitere Benutzer legen Sie danach an.</p>
      <label className="field">
        <span>Name der Organisation (für Etiketten und Ausgabelisten)</span>
        <input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="z. B. Materialgruppe Nord" autoFocus />
      </label>
      <div className="grid-2">
        <label className="field">
          <span>Benutzername</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" />
        </label>
        <label className="field">
          <span>Anzeigename</span>
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="z. B. Max Mustermann" />
        </label>
        <label className="field">
          <span>Passwort (mind. 8 Zeichen)</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </label>
        <label className="field">
          <span>Passwort wiederholen</span>
          <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required autoComplete="new-password" />
        </label>
      </div>
      {error && <p className="error-box">{error}</p>}
      <div className="row end">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Einrichtung abschließen
        </button>
      </div>
    </form>
  );
}
