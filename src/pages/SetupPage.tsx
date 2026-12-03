import { useState, type FormEvent } from 'react';
import type { LoginResult } from '../../shared/types';
import { Icon } from '../components/Icons';
import { apiPost, errorText, setToken } from '../lib/api';
import type { DesktopState } from '../lib/desktop';

/** Ersteinrichtung: Organisation und Administrator. Die Daten liegen ausschließlich auf diesem Rechner. */
export function SetupPage({ desktop, onDone }: { desktop: DesktopState | null; onDone: () => void }) {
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
    <div className="auth-screen">
      <form className="auth-card auth-wide" onSubmit={submit}>
        <div className="auth-brand">
          <div className="brand-mark big">
            <Icon name="box" size={30} />
          </div>
          <div>
            <h1>MatBew einrichten</h1>
            <p className="muted">Materialbewirtschaftung mit QR-Etiketten</p>
          </div>
        </div>
        <div className="info-box">
          <p>
            <Icon name="lock" size={16} /> Alle Daten werden ausschließlich auf diesem Rechner gespeichert
            {desktop ? (
              <>
                {' '}
                (<span className="mono">{desktop.dataDir}</span>)
              </>
            ) : null}
            . MatBew baut keine Verbindungen zu anderen Rechnern oder ins Internet auf.
          </p>
        </div>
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
    </div>
  );
}
