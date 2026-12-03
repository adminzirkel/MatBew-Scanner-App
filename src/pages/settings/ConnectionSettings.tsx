import { useEffect, useState } from 'react';
import type { ServerInfo } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { useToast } from '../../components/Toast';
import { apiPut, errorText, useApi } from '../../lib/api';
import { getDesktop, type DesktopState } from '../../lib/desktop';
import { useCan } from '../../lib/session';

export function ConnectionSettings({ desktop }: { desktop: DesktopState | null }) {
  const admin = useCan('admin');
  const isClient = desktop?.mode === 'client';
  return (
    <div className="form-stack">
      {isClient && desktop?.client && <ClientCard desktop={desktop} />}
      {admin && <ServerCard isClient={isClient} />}
      {!admin && !isClient && <p className="muted">Die Servereinstellungen kann nur ein Administrator ändern.</p>}
      {desktop && <ModeCard desktop={desktop} />}
    </div>
  );
}

function ClientCard({ desktop }: { desktop: DesktopState }) {
  const c = desktop.client!;
  return (
    <section className="card">
      <h2>Verbunden mit Server</h2>
      <dl className="details">
        <dt>Server</dt>
        <dd>{c.serverName}</dd>
        <dt>Adresse</dt>
        <dd className="mono">
          {c.host}:{c.port}
        </dd>
        <dt>Zertifikat</dt>
        <dd className="mono">{c.fingerprint}</dd>
      </dl>
      <p className="muted small">
        Die Verbindung ist verschlüsselt (TLS). Dieser Arbeitsplatz vertraut nur genau diesem Server-Zertifikat – eine untergeschobene Gegenstelle wird abgewiesen.
      </p>
    </section>
  );
}

function ServerCard({ isClient }: { isClient: boolean }) {
  const toast = useToast();
  const { data: info, error, reload } = useApi<ServerInfo>('/server');
  const [name, setName] = useState('');
  const [port, setPort] = useState(47800);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!info) return;
    setName(info.serverName);
    setPort(info.network.port);
  }, [info]);

  const save = async (body: Record<string, unknown>, message: string) => {
    setBusy(true);
    try {
      await apiPut('/server', body);
      toast(message);
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="error-box">{error}</p>;
  if (!info) return <p className="muted">Lädt …</p>;
  const net = info.network;

  return (
    <>
      <section className="card">
        <h2>Server</h2>
        <div className="form-grid">
          <label className="field">
            <span>Name des Servers</span>
            <div className="input-with-btn">
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              <button type="button" className="btn btn-sm" disabled={busy || !name.trim() || name === info.serverName} onClick={() => void save({ serverName: name }, 'Servername gespeichert.')}>
                Speichern
              </button>
            </div>
            <small className="hint">Wird an den Arbeitsplätzen angezeigt.</small>
          </label>
          <div className="field">
            <span>Version</span>
            <strong>{info.appVersion}</strong>
          </div>
        </div>
        <p className="muted small">
          Datenordner: <span className="mono">{info.dataDir}</span>
        </p>
      </section>

      <section className={`card ${net.enabled ? '' : 'highlight'}`}>
        <div className="card-head">
          <h2>Zugriff für weitere Arbeitsplätze</h2>
          <span className={`badge badge-${net.enabled ? 'ok' : 'muted'}`}>{net.enabled ? 'An' : 'Aus'}</span>
        </div>
        <p className="muted small">
          Ist der Netzwerkzugang an, können sich andere Windows-PCs mit MatBew (Betriebsart „Arbeitsplatz“) mit diesem Server verbinden. Alle Daten bleiben zentral auf diesem Server-PC; die
          Übertragung ist verschlüsselt und jeder Benutzer muss sich anmelden.
        </p>
        {net.error && <p className="error-box small">{net.error}</p>}
        <div className="form-grid">
          <label className="field">
            <span>Port</span>
            <input type="number" min={1024} max={65535} value={port} onChange={(e) => setPort(Number(e.target.value))} disabled={busy} />
          </label>
        </div>
        <div className="row">
          {net.enabled ? (
            <>
              <button type="button" className="btn" disabled={busy || port === net.port} onClick={() => void save({ port }, 'Port geändert.')}>
                Port übernehmen
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || isClient}
                onClick={() =>
                  window.confirm('Netzwerkzugang ausschalten? Verbundene Arbeitsplätze verlieren die Verbindung.') && void save({ enabled: false }, 'Netzwerkzugang ausgeschaltet.')
                }
              >
                Ausschalten
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save({ enabled: true, port }, 'Netzwerkzugang eingeschaltet.')}>
              <Icon name="wifi" /> Netzwerkzugang einschalten
            </button>
          )}
        </div>
      </section>

      {net.enabled && (
        <section className="card">
          <h2>So verbinden Sie einen Arbeitsplatz</h2>
          <ol className="steps">
            <li>MatBew auf dem Arbeitsplatz-PC installieren und „Arbeitsplatz“ wählen.</li>
            <li>
              Eine dieser Adressen eingeben:
              <div className="address-list">
                {net.addresses.length === 0 && <span className="muted">Keine Netzwerkadresse gefunden.</span>}
                {net.addresses.map((a) => (
                  <code key={a} className="address">
                    {a}:{net.port}
                  </code>
                ))}
              </div>
            </li>
            <li>
              Den angezeigten Zertifikats-Fingerabdruck mit diesem vergleichen und bestätigen:
              <p className="fingerprint">{net.fingerprint}</p>
            </li>
          </ol>
          <p className="info-box small">
            <Icon name="info" size={16} />
            <span>
              Fragt Windows nach der Firewall, „Private Netzwerke“ erlauben. Sonst in der Windows-Firewall eine eingehende Regel für TCP-Port {net.port} anlegen. Den Port nicht ins Internet
              freigeben.
            </span>
          </p>
        </section>
      )}
    </>
  );
}

function ModeCard({ desktop }: { desktop: DesktopState }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="card">
      <h2>Betriebsart dieses PCs</h2>
      <p className="small">
        {desktop.mode === 'server' ? (
          <>
            <strong>Server</strong> – dieser PC speichert die Daten.
          </>
        ) : (
          <>
            <strong>Arbeitsplatz</strong> – dieser PC arbeitet mit den Daten des Servers.
          </>
        )}
      </p>
      <p className="muted small">
        {desktop.mode === 'server'
          ? 'Beim Wechsel wird vorher gesichert; die Daten bleiben im Datenordner erhalten und können später wieder verwendet werden.'
          : 'Zum Wechsel des Servers die Verbindung zurücksetzen und neu verbinden.'}
      </p>
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(desktop.mode === 'server' ? 'Betriebsart wirklich ändern? Der Server wird beendet.' : 'Verbindung zum Server trennen?')) return;
          setBusy(true);
          await getDesktop()?.resetMode();
          window.location.reload();
        }}
      >
        {desktop.mode === 'server' ? 'Betriebsart ändern …' : 'Verbindung trennen …'}
      </button>
    </section>
  );
}
