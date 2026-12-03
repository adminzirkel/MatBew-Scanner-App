import { useState, type FormEvent } from 'react';
import type { LoginResult, User } from '../../shared/types';
import { Icon } from '../components/Icons';
import { apiPost, errorText, setToken } from '../lib/api';
import type { DesktopState } from '../lib/desktop';

export function LoginPage({
  hello,
  desktop,
  onLoggedIn,
}: {
  hello: { serverName: string; version: string } | null;
  desktop: DesktopState | null;
  onLoggedIn: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost<LoginResult>('/auth/login', { username, password });
      setToken(r.token);
      onLoggedIn();
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <div className="brand-mark big">
            <Icon name="box" size={30} />
          </div>
          <div>
            <h1>Anmelden</h1>
            <p className="muted">
              MatBew {hello?.version ?? ''}
              {desktop?.mode === 'client' && desktop.client ? ` · Server ${desktop.client.serverName}` : ''}
            </p>
          </div>
        </div>
        <label className="field">
          <span>Benutzername</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" required />
        </label>
        <label className="field">
          <span>Passwort</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="error-box">{error}</p>}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Anmelden …' : 'Anmelden'}
        </button>
      </form>
    </div>
  );
}

export function ChangePasswordPage({ user, onDone, onCancel }: { user: User; onDone: () => void; onCancel: () => void }) {
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>Neues Passwort festlegen</h1>
        <p className="muted">Hallo {user.displayName}, bitte legen Sie vor der ersten Nutzung ein eigenes Passwort fest.</p>
        <PasswordForm onDone={onDone} />
        <button type="button" className="btn btn-ghost btn-block" onClick={onCancel}>
          Abmelden
        </button>
      </div>
    </div>
  );
}

export function PasswordForm({ onDone }: { onDone: () => void }) {
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== repeat) return setError('Die neuen Passwörter stimmen nicht überein.');
    setBusy(true);
    setError(null);
    try {
      await apiPost('/auth/password', { oldPassword, newPassword });
      setOld('');
      setNew('');
      setRepeat('');
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <label className="field">
        <span>Bisheriges Passwort</span>
        <input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} required autoComplete="current-password" />
      </label>
      <label className="field">
        <span>Neues Passwort (mind. 8 Zeichen)</span>
        <input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} required minLength={8} autoComplete="new-password" />
      </label>
      <label className="field">
        <span>Neues Passwort wiederholen</span>
        <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required autoComplete="new-password" />
      </label>
      {error && <p className="error-box">{error}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        Passwort speichern
      </button>
    </form>
  );
}
