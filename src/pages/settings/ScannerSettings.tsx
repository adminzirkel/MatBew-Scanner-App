import { materialIdent } from '../../../shared/materialInfo';
import { useEffect, useState } from 'react';
import { normalizeScan, parseMaterialCode, formatCode } from '../../../shared/qrCode';
import type { ScanLookup } from '../../../shared/types';
import { listCameras } from '../../components/CameraPanel';
import { Icon } from '../../components/Icons';
import { apiGet } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { beep, useScanHandler, useScanner, type ScanEvent } from '../../hooks/useScanner';

const SOURCE_LABELS: Record<ScanEvent['source'], string> = { keyboard: 'Tastatur-Modus', serial: 'COM-Port', camera: 'Kamera', manual: 'manuell' };

const SERIAL_STATE: Record<string, { label: string; tone: string }> = {
  off: { label: 'Aus', tone: 'muted' },
  unsupported: { label: 'Nicht verfügbar', tone: 'danger' },
  disconnected: { label: 'Nicht verbunden', tone: 'warn' },
  connecting: { label: 'Verbinde …', tone: 'partial' },
  connected: { label: 'Verbunden', tone: 'ok' },
  error: { label: 'Fehler', tone: 'danger' },
};

export function ScannerSettings() {
  const { settings, updateSettings, serialState, serialPortName, serialError, connectSerial, forgetSerial, cameraOpen, setCameraOpen } = useScanner();
  const [log, setLog] = useState<{ scan: ScanEvent; result: string; ok: boolean }[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  // Kameraliste; Namen kennt Windows erst nach der ersten Freigabe, deshalb nach dem Öffnen neu laden
  useEffect(() => {
    void listCameras().then(setCameras);
  }, [cameraOpen]);

  // Testbereich: jeder Scan wird hier angezeigt (diese Seite empfängt die Scans)
  useScanHandler(async (scan) => {
    let result = 'Unbekannter Code';
    let ok = false;
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') {
        ok = true;
        result = `${materialIdent(r.material)} – ${r.material.name}${r.via === 'old-code' ? ' (alter QR-Code!)' : ''}`;
      } else {
        const code = parseMaterialCode(normalizeScan(scan.raw));
        result = code ? `MatBew-Code ${formatCode(code)} – nicht vergeben` : 'Kein MatBew-Code (z. B. Seriennummer oder Fremdcode)';
      }
    } catch {
      result = 'Prüfung nicht möglich';
    }
    if (settings.beep) beep(ok ? 'ok' : 'error');
    setLog((l) => [{ scan, result, ok }, ...l].slice(0, 8));
  });

  const st = SERIAL_STATE[serialState] ?? SERIAL_STATE.off!;

  return (
    <div className="form-stack">
      <section className="card highlight">
        <h2>Scanner testen</h2>
        <p className="muted small">Einfach einen QR-Code scannen – das Ergebnis erscheint hier. So lässt sich prüfen, ob der Scanner richtig eingerichtet ist.</p>
        {log.length === 0 ? (
          <div className="scan-test">
            <Icon name="scan" size={28} />
            <span>Warte auf Scan …</span>
          </div>
        ) : (
          <ul className="scan-log">
            {log.map((l, i) => (
              <li key={l.scan.at + i} className={l.ok ? 'ok' : 'bad'}>
                <Icon name={l.ok ? 'check' : 'alert'} size={16} />
                <div>
                  <strong>{l.result}</strong>
                  <small className="muted">
                    {SOURCE_LABELS[l.scan.source]}
                    {l.scan.msPerChar ? ` · ${l.scan.msPerChar.toFixed(0)} ms je Zeichen` : ''} · <span className="mono">{l.scan.raw.slice(0, 60)}</span> ·{' '}
                    {formatDateTime(new Date(l.scan.at).toISOString())}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>USB-Kabel oder Bluetooth (Tastatur-Modus)</h2>
        <p className="muted small">
          Die meisten Scanner arbeiten als Tastatur (HID): per USB einstecken bzw. per Bluetooth in Windows koppeln – fertig. MatBew erkennt Scans am Tipptempo, auch wenn gerade ein
          Eingabefeld aktiv ist. Den Scanner möglichst auf das Tastaturlayout „Deutsch“ und Enter als Abschluss einstellen.
        </p>
        <label className="check">
          <input type="checkbox" checked={settings.keyboard} onChange={(e) => updateSettings({ keyboard: e.target.checked })} />
          <span>Tastatur-Scanner verwenden</span>
        </label>
        {settings.keyboard && (
          <div className="field">
            <span>Übertragungstempo</span>
            <div className="segmented">
              <button type="button" className={settings.speed === 'fast' ? 'active' : ''} onClick={() => updateSettings({ speed: 'fast' })}>
                Schnell (USB)
              </button>
              <button type="button" className={settings.speed === 'slow' ? 'active' : ''} onClick={() => updateSettings({ speed: 'slow' })}>
                Langsam (Bluetooth)
              </button>
            </div>
            <small className="hint">„Langsam“ wählen, wenn Scans per Bluetooth nicht zuverlässig erkannt werden.</small>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Bluetooth-SPP oder USB-Seriell (COM-Port)</h2>
          <span className={`badge badge-${st.tone}`}>{st.label}</span>
        </div>
        <p className="muted small">
          Für Scanner, die als serielle Schnittstelle arbeiten (Bluetooth „SPP“ oder USB-COM/CDC). Nach dem Koppeln in Windows erscheint der Scanner als COM-Port. Die Verbindung wird
          gespeichert und beim nächsten Start automatisch wiederhergestellt.
        </p>
        <label className="check">
          <input type="checkbox" checked={settings.serial} onChange={(e) => updateSettings({ serial: e.target.checked })} />
          <span>COM-Port-Scanner verwenden</span>
        </label>
        {settings.serial && (
          <>
            <div className="form-grid">
              <label className="field">
                <span>Baudrate</span>
                <select value={settings.baudRate} onChange={(e) => updateSettings({ baudRate: Number(e.target.value) })}>
                  {[9600, 19200, 38400, 57600, 115200].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <small className="hint">Meist 9600 (siehe Anleitung des Scanners).</small>
              </label>
              <div className="field">
                <span>Port</span>
                <div className="row">
                  <strong>{serialPortName ?? '—'}</strong>
                </div>
              </div>
            </div>
            {serialError && <p className="error-box small">{serialError}</p>}
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => void connectSerial()}>
                <Icon name="wifi" /> {serialPortName ? 'Neu verbinden' : 'Port auswählen und verbinden'}
              </button>
              {serialPortName && (
                <button type="button" className="btn btn-ghost" onClick={() => void forgetSerial()}>
                  Port vergessen
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="card camera-settings">
        <div className="card-head">
          <h2>Webcam (Kamera)</h2>
          <span className={`badge badge-${cameraOpen ? 'ok' : 'muted'}`}>{cameraOpen ? 'Geöffnet' : 'Aus'}</span>
        </div>
        <p className="muted small">
          Ohne Handscanner geht es auch mit einer Webcam: oben rechts auf das Kamerasymbol klicken und Etikett (QR-Code) oder Strichcode vor die Kamera halten. Das Kamerafenster bleibt
          offen, während Sie weiterarbeiten. Die Bilder werden nur auf diesem Rechner ausgewertet und nicht gespeichert.
        </p>
        <div className="form-grid">
          <label className="field">
            <span>Kamera</span>
            <select value={settings.cameraId ?? ''} onChange={(e) => updateSettings({ cameraId: e.target.value || null })}>
              <option value="">Standardkamera</option>
              {cameras.map((c, i) => (
                <option key={c.deviceId || i} value={c.deviceId}>
                  {c.label || `Kamera ${i + 1}`}
                </option>
              ))}
            </select>
            <small className="hint">
              {cameras.length === 0 ? 'Keine Kamera gefunden.' : `${cameras.length} ${cameras.length === 1 ? 'Kamera' : 'Kameras'} angeschlossen.`} Namen erscheinen nach dem ersten
              Öffnen.
            </small>
          </label>
          <div className="field">
            <span>Darstellung</span>
            <label className="check">
              <input type="checkbox" checked={settings.cameraMirror} onChange={(e) => updateSettings({ cameraMirror: e.target.checked })} />
              <span>Kamerabild spiegeln (für Kameras, die zum Benutzer zeigen)</span>
            </label>
          </div>
        </div>
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={() => setCameraOpen(!cameraOpen)}>
            <Icon name="camera" /> {cameraOpen ? 'Kamera schließen' : 'Kamera öffnen und testen'}
          </button>
        </div>
        <p className="muted small">
          Erkannt werden QR-Codes, Data Matrix und gängige Strichcodes (Code 128, Code 39, EAN). Bei Problemen: Etikett näher an die Kamera halten, für gutes Licht sorgen, und in
          Windows unter Datenschutz → Kamera den Zugriff für Desktop-Apps erlauben.
        </p>
      </section>

      <section className="card">
        <h2>Rückmeldung</h2>
        <label className="check">
          <input type="checkbox" checked={settings.beep} onChange={(e) => updateSettings({ beep: e.target.checked })} />
          <span>Signalton bei Scans (hoch = erkannt, tief = Fehler)</span>
        </label>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => beep('ok')}>
          Ton testen
        </button>
      </section>
    </div>
  );
}
