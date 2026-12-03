import { useEffect, useState } from 'react';
import type { BackupFile, BackupStatus, DriveEncryption } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ApiError, apiPost, apiPut, errorText, useApi } from '../../lib/api';
import { getDesktop, type DesktopState } from '../../lib/desktop';
import { formatBytes, formatDateTime, relativeDays } from '../../lib/format';
import { useSession } from '../../lib/session';

const ENCRYPTION_LABEL: Record<DriveEncryption, string> = { on: 'an', off: 'aus', suspended: 'angehalten', unknown: 'nicht ermittelbar' };

type RestoreSource =
  | { kind: 'folder'; file: BackupFile }
  | { kind: 'picked'; name: string; picked: string }
  | { kind: 'upload'; name: string; data: string };

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function BackupSettings({ desktop }: { desktop: DesktopState | null }) {
  const toast = useToast();
  const { data: status, error, reload } = useApi<BackupStatus>('/backups');
  const [form, setForm] = useState({ folder: '', secondFolder: '', intervalHours: 24, keep: 14, keepWeekly: 8, keepMonthly: 12 });
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState<{ password: string; repeat: string } | null>(null);
  const [restore, setRestore] = useState<RestoreSource | null>(null);
  const inApp = Boolean(desktop);

  useEffect(() => {
    if (status) {
      const { folder, secondFolder, intervalHours, keep, keepWeekly, keepMonthly } = status.settings;
      setForm({ folder, secondFolder, intervalHours, keep, keepWeekly, keepMonthly });
    }
  }, [status]);

  const run = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await fn();
      toast(message);
      reload();
      return true;
    } catch (err) {
      toast(errorText(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const chooseFolder = async (key: 'folder' | 'secondFolder') => {
    const picked = await getDesktop()?.chooseFolder(key === 'folder' ? 'Ordner für Sicherungen' : 'Zweiter Speicherort (z. B. USB-Festplatte)', form[key] || undefined);
    if (picked) setForm((f) => ({ ...f, [key]: picked }));
  };

  const upload = async () => {
    const d = getDesktop();
    if (d) {
      const f = await d.openBackupFile();
      if (f) setRestore({ kind: 'picked', name: f.name, picked: f.picked });
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.mbk';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (file) setRestore({ kind: 'upload', name: file.name, data: await fileToBase64(file) });
    };
    input.click();
  };

  if (error) return <p className="error-box">{error}</p>;
  if (!status) return <p className="muted">Lädt …</p>;
  const s = status.settings;
  const hasError = status.issues.some((i) => i.level === 'error');
  const usedIn = (folder: string) => status.files.filter((f) => f.folder === folder).reduce((sum, f) => sum + f.size, 0);
  const newestSize = status.files[0]?.size ?? status.databaseSize;
  const toggleDismissed = (id: string, dismissed: boolean) =>
    void run(() => apiPost('/status/dismiss', { id, dismissed }), dismissed ? 'Hinweis ausgeblendet.' : 'Hinweis wieder eingeblendet.');

  return (
    <div className="form-stack">
      <section className={`card ${hasError ? 'highlight-danger' : ''}`}>
        <div className="card-head">
          <h2>Status</h2>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => apiPost('/backups'), 'Sicherung erstellt.')}>
            <Icon name="database" /> Jetzt sichern
          </button>
        </div>
        <div className="stat-row">
          <div>
            <span className="muted small">Letzte Sicherung</span>
            <strong>{status.lastBackupAt ? `${formatDateTime(status.lastBackupAt)} (${relativeDays(status.lastBackupAt)})` : 'noch keine'}</strong>
          </div>
          <div>
            <span className="muted small">Datenbank</span>
            <strong>{formatBytes(status.databaseSize)}</strong>
          </div>
          <div>
            <span className="muted small">Verschlüsselung der Sicherungen</span>
            <strong>{s.encrypted ? 'AES-256 (an)' : 'aus'}</strong>
          </div>
          {/^[A-Z]:$/.test(status.dataDrive.drive) && (
            <div>
              <span className="muted small">BitLocker auf {status.dataDrive.drive}</span>
              <strong>{ENCRYPTION_LABEL[status.dataDrive.encryption]}</strong>
            </div>
          )}
        </div>
        {status.issues.map((issue) => (
          <div key={issue.id} className={`${issue.level === 'error' ? 'error-box' : 'warn-box'} small`}>
            <Icon name="alert" size={16} />
            <div className="status-issue-text">
              <strong>{issue.title}</strong>
              <span>{issue.detail}</span>
            </div>
            {issue.dismissible && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => toggleDismissed(issue.id, true)}>
                Ausblenden
              </button>
            )}
          </div>
        ))}
        {status.lastError && !status.issues.some((i) => i.id === 'backup-failed') && (
          <p className="muted small">Hinweis der letzten Sicherung: {status.lastError}</p>
        )}
        {status.dismissed.length > 0 && (
          <p className="muted small">
            Ausgeblendet: {status.dismissed.join(', ')}{' '}
            {status.dismissed.map((id) => (
              <button key={id} type="button" className="link" onClick={() => toggleDismissed(id, false)}>
                wieder einblenden
              </button>
            ))}
          </p>
        )}
        <table className="table compact">
          <thead>
            <tr>
              <th>Speicherort</th>
              <th>Zustand</th>
              <th>Letzte Sicherung dort</th>
              <th className="num">Belegt</th>
              <th className="num">Frei</th>
            </tr>
          </thead>
          <tbody>
            {status.folders.map((f) => (
              <tr key={f.role}>
                <td>
                  <div className="cell-main">{f.role === 'main' ? 'Sicherungsordner' : 'Zweiter Speicherort'}</div>
                  <div className="cell-sub mono">{f.path}</div>
                </td>
                <td>
                  {f.reachable ? (
                    <span className="badge badge-ok">{f.role === 'second' ? 'angeschlossen' : 'erreichbar'}</span>
                  ) : (
                    <span className={`badge ${f.role === 'second' ? 'badge-warn' : 'badge-danger'}`}>{f.role === 'second' ? 'nicht angeschlossen' : 'nicht erreichbar'}</span>
                  )}
                  {f.reachable && f.role === 'second' && /^[A-Z]:$/.test(f.drive) && <div className="cell-sub">BitLocker {ENCRYPTION_LABEL[f.encryption]}</div>}
                </td>
                <td className="nowrap">{f.lastBackupAt ? `${formatDateTime(f.lastBackupAt)} (${relativeDays(f.lastBackupAt)})` : 'noch nie'}</td>
                <td className="num nowrap">{f.reachable ? formatBytes(usedIn(f.path)) : '–'}</td>
                <td className="num nowrap">{f.freeBytes !== null ? formatBytes(f.freeBytes) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Alle Daten liegen ausschließlich auf diesem Rechner in <span className="mono">{status.dataDir}</span>.{' '}
          {inApp && (
            <button type="button" className="link" onClick={() => void getDesktop()?.openDataFolder()}>
              Ordner öffnen
            </button>
          )}
        </p>
      </section>

      <section className="card">
        <h2>Automatische Sicherung</h2>
        <div className="form-grid">
          <label className="field wide">
            <span>Sicherungsordner</span>
            <div className="input-with-btn">
              <input value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} className="mono" />
              {inApp && (
                <button type="button" className="btn btn-sm" onClick={() => void chooseFolder('folder')}>
                  Wählen …
                </button>
              )}
            </div>
          </label>
          <label className="field wide">
            <span>Zweiter Speicherort – z. B. externe Festplatte (empfohlen)</span>
            <div className="input-with-btn">
              <input
                value={form.secondFolder}
                onChange={(e) => setForm({ ...form, secondFolder: e.target.value })}
                className="mono"
                placeholder="z. B. E:\MatBew-Sicherung"
                disabled={!s.encrypted && !form.secondFolder}
              />
              {inApp && (
                <button type="button" className="btn btn-sm" disabled={!s.encrypted} onClick={() => void chooseFolder('secondFolder')}>
                  Wählen …
                </button>
              )}
            </div>
            {!s.encrypted ? (
              <small className="hint warn">
                Für einen zweiten Speicherort ist ein Sicherungspasswort Pflicht – sonst wären die Daten bei Verlust der Festplatte lesbar.{' '}
                <button type="button" className="link" onClick={() => setPw({ password: '', repeat: '' })}>
                  Sicherungspasswort festlegen
                </button>
              </small>
            ) : !form.secondFolder ? (
              <small className="hint warn">Ohne zweiten Speicherort gehen bei einem Festplattenschaden auch die Sicherungen verloren.</small>
            ) : (
              <small className="hint">
                Nur Laufwerke dieses Rechners – Netzwerkordner sind nicht erlaubt. Ist die Festplatte nicht angeschlossen, holt MatBew die Sicherung nach,
                sobald sie wieder da ist.
              </small>
            )}
          </label>
          <label className="field">
            <span>Sichern alle … Stunden</span>
            <input type="number" min={0} max={720} value={form.intervalHours} onChange={(e) => setForm({ ...form, intervalHours: Math.max(0, Number(e.target.value) || 0) })} />
            <small className="hint">0 = nur manuell. Zusätzlich wird beim Beenden gesichert, wenn sich etwas geändert hat.</small>
          </label>
        </div>
        <h3 className="mt">Aufbewahrung je Speicherort</h3>
        <div className="form-grid">
          <label className="field">
            <span>Neueste Sicherungen</span>
            <input type="number" min={1} max={1000} value={form.keep} onChange={(e) => setForm({ ...form, keep: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
          <label className="field">
            <span>Dazu Wochen</span>
            <input type="number" min={0} max={520} value={form.keepWeekly} onChange={(e) => setForm({ ...form, keepWeekly: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="field">
            <span>Dazu Monate</span>
            <input type="number" min={0} max={240} value={form.keepMonthly} onChange={(e) => setForm({ ...form, keepMonthly: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
        <p className="hint">
          Es bleiben die neuesten {form.keep} Sicherungen. Von älteren bleibt je Woche ({form.keepWeekly} Wochen) und je Monat ({form.keepMonthly} Monate) die
          letzte erhalten – höchstens {form.keep + form.keepWeekly + form.keepMonthly} Dateien, etwa {formatBytes((form.keep + form.keepWeekly + form.keepMonthly) * newestSize)}.
        </p>
        <div className="row end">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => apiPut('/backups/settings', form), 'Einstellungen gespeichert.')}>
            <Icon name="check" /> Speichern
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Verschlüsselung der Sicherungen</h2>
        <p className="muted small">
          Mit Sicherungspasswort werden alle Sicherungsdateien mit AES-256 verschlüsselt – Pflicht für den zweiten Speicherort (externe Festplatte).
          Das Passwort gut aufbewahren (z. B. versiegelt im Tresor): Ohne es lassen sich verschlüsselte Sicherungen auf einem anderen Rechner nicht
          wiederherstellen.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => setPw({ password: '', repeat: '' })}>
            <Icon name="lock" /> {s.encrypted ? 'Passwort ändern' : 'Sicherungspasswort festlegen'}
          </button>
          {s.encrypted && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={Boolean(s.secondFolder)}
              title={s.secondFolder ? 'Solange ein zweiter Speicherort eingestellt ist, bleibt die Verschlüsselung an.' : undefined}
              onClick={() =>
                window.confirm('Verschlüsselung ausschalten? Künftige Sicherungen werden unverschlüsselt gespeichert.') &&
                void run(() => apiPost('/backups/password', { password: null }), 'Verschlüsselung ausgeschaltet.')
              }
            >
              Ausschalten
            </button>
          )}
        </div>
      </section>

      <section className="card flush">
        <div className="card-head">
          <h2>Vorhandene Sicherungen</h2>
          <button type="button" className="btn btn-sm" onClick={() => void upload()}>
            <Icon name="file" /> Sicherungsdatei einspielen …
          </button>
        </div>
        {status.files.length === 0 ? (
          <p className="muted small pad">Noch keine Sicherungen vorhanden.</p>
        ) : (
          <table className="table compact">
            <thead>
              <tr>
                <th>Erstellt</th>
                <th>Datei</th>
                <th className="num">Größe</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {status.files.slice(0, 60).map((f) => (
                <tr key={`${f.folder}/${f.name}`}>
                  <td className="nowrap">
                    {formatDateTime(f.createdAt)} {f.encrypted && <Icon name="lock" size={14} className="muted" />}
                  </td>
                  <td>
                    <div className="cell-main mono small">{f.name}</div>
                    <div className="cell-sub mono">{f.folder}</div>
                  </td>
                  <td className="num nowrap">{formatBytes(f.size)}</td>
                  <td className="right">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRestore({ kind: 'folder', file: f })}>
                      Wiederherstellen
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {pw && (
        <Modal
          title="Sicherungspasswort"
          onClose={() => setPw(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPw(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pw.password.length < 10 || pw.password !== pw.repeat}
                onClick={async () => {
                  if (await run(() => apiPost('/backups/password', { password: pw.password }), 'Sicherungspasswort gesetzt – Sicherungen werden verschlüsselt.')) setPw(null);
                }}
              >
                Festlegen
              </button>
            </>
          }
        >
          <div className="form-stack">
            <label className="field">
              <span>Passwort (mind. 10 Zeichen)</span>
              <input type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoFocus autoComplete="new-password" />
            </label>
            <label className="field">
              <span>Wiederholen</span>
              <input type="password" value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} autoComplete="new-password" />
            </label>
            {pw.repeat && pw.password !== pw.repeat && <p className="error-box small">Die Passwörter stimmen nicht überein.</p>}
            <p className="muted small">Bereits vorhandene Sicherungen bleiben, wie sie sind. Die nächste Sicherung wird verschlüsselt erstellt.</p>
          </div>
        </Modal>
      )}

      {restore && <RestoreDialog source={restore} onClose={() => setRestore(null)} />}
    </div>
  );
}

function RestoreDialog({ source, onClose }: { source: RestoreSource; onClose: () => void }) {
  const toast = useToast();
  const { logout } = useSession();
  const [password, setPassword] = useState('');
  const [needPassword, setNeedPassword] = useState(source.kind === 'folder' && source.file.encrypted);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = source.kind === 'folder' ? source.file.name : source.name;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body =
        source.kind === 'folder'
          ? { name: source.file.name, password: password || null }
          : source.kind === 'picked'
            ? { picked: source.picked, password: password || null }
            : { data: source.data, password: password || null };
      await apiPost('/backups/restore', body);
      toast('Sicherung eingespielt. Bitte neu anmelden.');
      onClose();
      // Alle Sitzungen wurden beendet: sofort zur Anmeldung; danach werden alle Daten neu geladen.
      logout();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setNeedPassword(true);
        setError(password ? 'Das Passwort ist falsch.' : 'Diese Sicherung ist verschlüsselt – bitte das Sicherungspasswort eingeben.');
      } else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Sicherung wiederherstellen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-danger" disabled={busy || confirm.trim().toUpperCase() !== 'WIEDERHERSTELLEN'} onClick={() => void submit()}>
            Wiederherstellen
          </button>
        </>
      }
    >
      <div className="form-stack">
        <p className="warn-box">
          <Icon name="alert" size={18} />
          <span>
            Der aktuelle Datenbestand wird durch <strong className="mono">{name}</strong> ersetzt. Vorher wird automatisch eine Sicherung des jetzigen Stands angelegt. Alle Benutzer werden
            abgemeldet.
          </span>
        </p>
        {needPassword && (
          <label className="field">
            <span>Sicherungspasswort</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="off" />
          </label>
        )}
        <label className="field">
          <span>Zur Bestätigung „WIEDERHERSTELLEN“ eingeben</span>
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </label>
        {error && <p className="error-box small">{error}</p>}
        <p className="muted small">Bereits vergebene Material- und QR-Nummern werden auch nach dem Wiederherstellen nicht erneut vergeben.</p>
      </div>
    </Modal>
  );
}
