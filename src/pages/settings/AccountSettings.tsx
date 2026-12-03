import { ROLE_LABELS } from '../../../shared/types';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import { PasswordForm } from '../LoginPage';

export function AccountSettings() {
  const { user } = useSession();
  const toast = useToast();
  return (
    <div className="form-stack">
      <section className="card">
        <h2>Mein Konto</h2>
        <dl className="details">
          <dt>Name</dt>
          <dd>{user.displayName}</dd>
          <dt>Benutzername</dt>
          <dd className="mono">{user.username}</dd>
          <dt>Rolle</dt>
          <dd>{ROLE_LABELS[user.role]}</dd>
          <dt>Letzte Anmeldung</dt>
          <dd>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : '—'}</dd>
        </dl>
      </section>
      <section className="card">
        <h2>Passwort ändern</h2>
        <PasswordForm onDone={() => toast('Passwort geändert.')} />
      </section>
    </div>
  );
}
