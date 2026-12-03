import { useEffect, useState } from 'react';
import type { BackupFile, BackupStatus } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ApiError, apiPost, apiPut, errorText, useApi } from '../../lib/api';
import { getDesktop, type DesktopState } from '../../lib/desktop';
import { formatBytes, formatDateTime, relativeDays } from '../../lib/format';

type RestoreSource = { kind: 'folder'; file: BackupFile } | { kind: 'upload'; name: string; data: string };

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function BackupSettings({ desktop }: { desktop: DesktopState | null }) {
  const toast = useToast();
  const { data: status, error, reload } = useApi<BackupStatus>('/backups');
  const [form, setForm] = useState({ folder: '', secondFolder: '', intervalHours: 24, keep: 30 });
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState<{ password: string; repeat: string } | null>(null);
  const [restore, setRestore] = useState<RestoreSource | null>(null);
  const inApp = Boolean(desktop);

  useEffect(() => {
    if (status) setForm({ folder: status.settings.folder, secondFolder: status.settings.secondFolder, intervalHours: status.settings.intervalHours, keep: status.settings.keep });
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
      if (f) setRestore({ kind: 'upload', name: f.name, data: f.data });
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
  const stale = !status.lastBackupAt || Date.now() - new Date(status.lastBackupAt).getTime() > Math.max(s.intervalHours, 24) * 2 * 3600_000;

  return (
    <div className="form-stack">
      <section className={`card ${status.lastError || stale ? 'highlight-danger' : ''}`}>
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
            <span className="muted small">Verschlüsselung</span>
            <strong>{s.encrypted ? 'AES-256 (an)' : 'aus'}</strong>
          </div>
        </div>
        {status.lastError && (
          <p className="error-box small">
            <Icon name="alert" size={16} /> Letzter Fehler: {status.lastError}
          </p>
        )}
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
            <span>Zweiter Speicherort – z. B. USB-Festplatte (empfohlen)</span>
            <div className="input-with-btn">
              <input value={form.secondFolder} onChange={(e) => setForm({ ...form, secondFolder: e.target.value })} className="mono" placeholder="z. B. E:\MatBew-Sicherung" />
              {inApp && (
                <button type="button" className="btn btn-sm" onClick={() => void chooseFolder('secondFolder')}>
                  Wählen …
                </button>
              )}
            </div>
            {!form.secondFolder ? (
              <small className="hint warn">Ohne zweiten Speicherort gehen bei einem Festplattenschaden auch die Sicherungen verloren.</small>
            ) : (
              <small className="hint">Nur Laufwerke dieses Rechners – Netzwerkordner sind nicht erlaubt.</small>
            )}
          </label>
          <label className="field">
            <span>Sichern alle … Stunden</span>
            <input type="number" min={0} max={720} value={form.intervalHours} onChange={(e) => setForm({ ...form, intervalHours: Math.max(0, Number(e.target.value) || 0) })} />
            <small className="hint">0 = nur manuell. Zusätzlich wird beim Beenden gesichert, wenn sich etwas geändert hat.</small>
          </label>
          <label className="field">
            <span>Aufbewahren (Anzahl je Ordner)</span>
            <input type="number" min={1} max={1000} value={form.keep} onChange={(e) => setForm({ ...form, keep: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
        </div>
        <div className="row end">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => apiPut('/backups/settings', form), 'Einstellungen gespeichert.')}>
            <Icon name="check" /> Speichern
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Verschlüsselung der Sicherungen</h2>
        <p className="muted small">
          Mit Sicherungspasswort werden alle Sicherungsdateien mit AES-256 verschlüsselt – wichtig, wenn sie auf einem USB-Laufwerk liegen, das auch außer Haus aufbewahrt wird. Das Passwort gut aufbewahren (z. B.
          versiegelt im Tresor): Ohne es lassen sich verschlüsselte Sicherungen nicht wiederherstellen.
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => setPw({ password: '', repeat: '' })}>
            <Icon name="lock" /> {s.encrypted ? 'Passwort ändern' : 'Sicherungspasswort festlegen'}
          </button>
          {s.encrypted && (
            <button
              type="button"
              className="btn btn-ghost"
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
      const body = source.kind === 'folder' ? { name: source.file.name, password: password || null } : { data: source.data, password: password || null };
      await apiPost('/backups/restore', body);
      toast('Sicherung eingespielt. Bitte neu anmelden.');
      onClose();
      // Sitzungen wurden beendet – neu laden führt zur Anmeldung
      setTimeout(() => window.location.reload(), 800);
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
