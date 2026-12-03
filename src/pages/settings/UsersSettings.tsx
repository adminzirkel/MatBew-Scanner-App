import { useState } from 'react';
import { ROLE_LABELS, type Role, type User } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { apiPost, apiPut, errorText, useApi } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';

const ROLE_HELP: Record<Role, string> = {
  admin: 'Alles, inkl. Einstellungen, Benutzer, Datensicherung',
  staff: 'Material anlegen und pflegen, ausgeben, zurücknehmen, Etiketten',
  viewer: 'Nur ansehen und suchen',
};

/** Zufälliges, gut lesbares Startpasswort. */
function randomPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function UsersSettings() {
  const { user: me } = useSession();
  const toast = useToast();
  const { data: users, reload } = useApi<User[]>('/users');
  const [edit, setEdit] = useState<{ user?: User; username: string; displayName: string; role: Role; password: string } | null>(null);
  const [reset, setReset] = useState<{ user: User; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      if (edit.user) await apiPut(`/users/${edit.user.id}`, { displayName: edit.displayName, role: edit.role });
      else await apiPost('/users', { username: edit.username, displayName: edit.displayName, role: edit.role, password: edit.password, mustChangePassword: true });
      toast(edit.user ? 'Benutzer gespeichert.' : `Benutzer „${edit.username}“ angelegt. Startpasswort weitergeben – es muss bei der ersten Anmeldung geändert werden.`);
      setEdit(null);
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (u: User) => {
    try {
      await apiPut(`/users/${u.id}`, { active: !u.active });
      toast(u.active ? 'Benutzer deaktiviert.' : 'Benutzer aktiviert.');
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const doReset = async () => {
    if (!reset) return;
    try {
      await apiPost(`/users/${reset.user.id}/password`, { password: reset.password, mustChange: true });
      toast('Passwort zurückgesetzt. Der Benutzer muss es bei der nächsten Anmeldung ändern.');
      setReset(null);
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <section className="card flush">
      <div className="card-head">
        <h2>Benutzer</h2>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => setEdit({ username: '', displayName: '', role: 'staff', password: randomPassword() })}>
          <Icon name="plus" /> Benutzer anlegen
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Rolle</th>
            <th>Letzte Anmeldung</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(users ?? []).map((u) => (
            <tr key={u.id} className={u.active ? '' : 'inactive'}>
              <td>
                <div className="cell-main">
                  {u.displayName} {u.id === me.id && <span className="badge badge-muted">Sie</span>}
                </div>
                <div className="cell-sub">
                  {u.username}
                  {!u.active && ' · deaktiviert'}
                  {u.mustChangePassword && ' · muss Passwort ändern'}
                </div>
              </td>
              <td>{ROLE_LABELS[u.role]}</td>
              <td className="small">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}</td>
              <td className="right nowrap">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEdit({ user: u, username: u.username, displayName: u.displayName, role: u.role, password: '' })}>
                  Bearbeiten
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setReset({ user: u, password: randomPassword() })}>
                  Passwort
                </button>
                {u.id !== me.id && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void toggleActive(u)}>
                    {u.active ? 'Deaktivieren' : 'Aktivieren'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small pad">Benutzer werden nicht gelöscht, sondern deaktiviert – so bleibt nachvollziehbar, wer was gebucht hat.</p>

      {edit && (
        <Modal
          title={edit.user ? `Benutzer „${edit.user.username}“` : 'Neuer Benutzer'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
                Speichern
              </button>
            </>
          }
        >
          <div className="form-stack">
            {!edit.user && (
              <label className="field">
                <span>Benutzername (Anmeldung)</span>
                <input value={edit.username} onChange={(e) => setEdit({ ...edit, username: e.target.value })} autoFocus autoComplete="off" />
              </label>
            )}
            <label className="field">
              <span>Anzeigename</span>
              <input value={edit.displayName} onChange={(e) => setEdit({ ...edit, displayName: e.target.value })} placeholder="z. B. Anna Schmidt" />
            </label>
            <div className="field">
              <span>Rolle</span>
              <div className="choice-list">
                {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                  <button key={r} type="button" className={`choice ${edit.role === r ? 'active' : ''}`} onClick={() => setEdit({ ...edit, role: r })} disabled={edit.user?.id === me.id && r !== 'admin'}>
                    <Icon name={r === 'admin' ? 'shield' : r === 'staff' ? 'box' : 'search'} />
                    <span>
                      <strong>{ROLE_LABELS[r]}</strong>
                      <small>{ROLE_HELP[r]}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
            {!edit.user && (
              <label className="field">
                <span>Startpasswort</span>
                <div className="input-with-btn">
                  <input value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} className="mono" autoComplete="off" />
                  <button type="button" className="btn btn-sm" onClick={() => setEdit({ ...edit, password: randomPassword() })}>
                    Neu
                  </button>
                </div>
                <small className="hint">Mindestens 8 Zeichen. Muss bei der ersten Anmeldung geändert werden.</small>
              </label>
            )}
          </div>
        </Modal>
      )}

      {reset && (
        <Modal
          title={`Passwort von „${reset.user.username}“ zurücksetzen`}
          onClose={() => setReset(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setReset(null)}>
                Abbrechen
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void doReset()}>
                Zurücksetzen
              </button>
            </>
          }
        >
          <label className="field">
            <span>Neues vorläufiges Passwort</span>
            <div className="input-with-btn">
              <input value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} className="mono" autoComplete="off" />
              <button type="button" className="btn btn-sm" onClick={() => setReset({ ...reset, password: randomPassword() })}>
                Neu
              </button>
            </div>
            <small className="hint">Alle Sitzungen des Benutzers werden beendet. Das Passwort muss bei der nächsten Anmeldung geändert werden.</small>
          </label>
        </Modal>
      )}
    </section>
  );
}
