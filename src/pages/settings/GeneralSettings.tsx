import { useEffect, useRef, useState, type FormEvent } from 'react';
import { HOLIDAY_REGIONS, type HolidayRegion } from '../../../shared/holidays';
import type { AppSettings, ServerInfo } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { useToast } from '../../components/Toast';
import { apiPut, errorText, useApi } from '../../lib/api';
import { getDesktop, type DesktopState } from '../../lib/desktop';
import { readImage } from '../../lib/files';
import { useSession } from '../../lib/session';

export function GeneralSettings({ desktop }: { desktop: DesktopState | null }) {
  const { meta, reloadMeta } = useSession();
  const toast = useToast();
  const [form, setForm] = useState<AppSettings>(meta.settings);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => setForm(meta.settings), [meta.settings]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiPut('/settings', form);
      await reloadMeta();
      toast('Einstellungen gespeichert.');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const example = `${form.numberPrefix}${'1'.padStart(form.numberDigits, '0')}`;

  return (
    <form onSubmit={save} className="form-stack">
      <section className="card">
        <h2>Organisation</h2>
        <div className="form-grid">
          <label className="field wide">
            <span>Name der Organisation / Dienststelle</span>
            <input value={form.orgName} onChange={(e) => set('orgName', e.target.value)} maxLength={120} placeholder="erscheint auf Etiketten und der Ausgabeliste" />
          </label>
          <div className="field wide">
            <span>Logo</span>
            <div className="logo-row">
              <div className="logo-box">{form.orgLogo ? <img src={form.orgLogo} alt="Logo" /> : <span className="muted small">kein Logo</span>}</div>
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                  <Icon name="image" /> Bild wählen
                </button>
                {form.orgLogo && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => set('orgLogo', null)}>
                    Entfernen
                  </button>
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    set('orgLogo', await readImage(file, 600, true));
                  } catch (err) {
                    toast(errorText(err), 'error');
                  }
                }}
              />
            </div>
            <small className="hint">PNG mit transparentem Hintergrund oder SVG eignet sich am besten. Schwarz-weiß druckt auf Etikettendruckern am saubersten.</small>
          </div>
        </div>
      </section>

      <section className="card">
        <h2>Nummern</h2>
        <div className="form-grid">
          <label className="field">
            <span>Präfix der Materialnummer</span>
            <input value={form.numberPrefix} onChange={(e) => set('numberPrefix', e.target.value)} maxLength={10} />
          </label>
          <label className="field">
            <span>Stellen</span>
            <input type="number" min={1} max={10} value={form.numberDigits} onChange={(e) => set('numberDigits', Math.max(1, Math.min(10, Number(e.target.value) || 1)))} />
          </label>
          <label className="field">
            <span>Präfix der Ausgabenummer</span>
            <input value={form.issuePrefix} onChange={(e) => set('issuePrefix', e.target.value)} maxLength={10} />
          </label>
          <label className="field">
            <span>Präfix der Leihnummer</span>
            <input value={form.loanPrefix} onChange={(e) => set('loanPrefix', e.target.value)} maxLength={10} />
          </label>
        </div>
        <p className="muted small">
          Beispiel: <span className="mono">{example}</span> · Ausgabe <span className="mono">{form.issuePrefix}{new Date().getFullYear()}-0001</span> · Leihe{' '}
          <span className="mono">
            {form.loanPrefix}
            {new Date().getFullYear()}-0001
          </span>
          . Nummern und QR-Codes werden fortlaufend vergeben und nie wiederverwendet – auch nicht nach dem Löschen oder dem Einspielen einer älteren Sicherung. Änderungen gelten für neu angelegtes Material.
        </p>
      </section>

      <section className="card">
        <h2>Ausgabe & Sicherheit</h2>
        <div className="form-grid">
          <label className="field">
            <span>Frist der Ausgabeliste (Wochen)</span>
            <input
              type="number"
              min={1}
              max={104}
              value={form.issueDueWeeks}
              onChange={(e) => set('issueDueWeeks', Math.min(104, Math.max(1, Number(e.target.value) || 6)))}
            />
            <small className="hint">Danach wird die Materialausgabeliste neu unterschrieben. Vorgabe: 6 Wochen.</small>
          </label>
          <label className="field">
            <span>Erinnerung (Tage vor Ablauf)</span>
            <input
              type="number"
              min={0}
              max={90}
              value={form.dueReminderDays}
              onChange={(e) => set('dueReminderDays', Math.min(90, Math.max(0, Number(e.target.value) || 0)))}
            />
            <small className="hint">Ab dann erscheinen Ausgabelisten und Leihen auf der Startseite und oben in der Kopfleiste.</small>
          </label>
          <label className="field">
            <span>Standard-Leihdauer (Tage)</span>
            <input
              type="number"
              min={1}
              max={3650}
              value={form.defaultLoanDays ?? ''}
              placeholder="ohne Frist"
              onChange={(e) => set('defaultLoanDays', e.target.value ? Math.max(1, Number(e.target.value)) : null)}
            />
            <small className="hint">Schlägt beim Verleihen ein Rückgabedatum vor (leer: 14 Tage).</small>
          </label>
          <label className="field">
            <span>Automatisch abmelden nach (Minuten)</span>
            <input type="number" min={0} max={1440} value={form.autoLogoutMinutes} onChange={(e) => set('autoLogoutMinutes', Math.max(0, Number(e.target.value) || 0))} />
            <small className="hint">0 = nie. Empfohlen an gemeinsam genutzten Ausgabeplätzen.</small>
          </label>
        </div>
      </section>

      <section className="card">
        <h2>Kalender</h2>
        <div className="form-grid">
          <label className="field">
            <span>Feiertage</span>
            <select value={form.holidayRegion} onChange={(e) => set('holidayRegion', e.target.value as HolidayRegion)}>
              {(Object.keys(HOLIDAY_REGIONS) as HolidayRegion[]).map((key) => (
                <option key={key} value={key}>
                  {HOLIDAY_REGIONS[key]}
                </option>
              ))}
            </select>
            <small className="hint">Gesetzliche Feiertage im Kalender, ohne Internet berechnet. Vorgabe: nur bundesweite Feiertage.</small>
          </label>
        </div>
      </section>

      {desktop && <AutostartCard />}
      <AboutCard />

      <div className="form-actions">
        <div className="spacer" />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon name="check" /> Speichern
        </button>
      </div>
    </form>
  );
}

function AutostartCard() {
  const toast = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    getDesktop()
      ?.getAutostart()
      .then(setOn)
      .catch(() => setOn(null));
  }, []);
  if (on === null) return null;
  return (
    <section className="card">
      <h2>Programm</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={async (e) => {
            const next = await getDesktop()!.setAutostart(e.target.checked);
            setOn(next);
            toast(next ? 'MatBew startet mit Windows.' : 'Autostart ausgeschaltet.');
          }}
        />
        <span>
          <strong>Mit Windows starten</strong> – MatBew öffnet sich nach der Anmeldung an Windows.
        </span>
      </label>
    </section>
  );
}

function AboutCard() {
  const { data } = useApi<ServerInfo>('/server');
  if (!data) return null;
  return (
    <section className="card">
      <h2>Über MatBew</h2>
      <p>
        Version <strong data-testid="app-version">{data.appVersion}</strong>
      </p>
      <p className="muted small">
        Daten: <span className="mono">{data.dataDir}</span>. Eine neue Version installieren Sie mit der Installationsdatei aus den GitHub-Releases über die
        vorhandene – die Daten bleiben erhalten. MatBew selbst sucht nicht im Internet nach Updates.
      </p>
    </section>
  );
}
