/**
 * Scannen per Webcam: kleines Kamerafenster unten rechts, die Seite darunter bleibt bedienbar
 * (z. B. füllt sich die Ausgabeliste beim Scannen). Erkannte Codes gehen denselben Weg wie vom
 * Handscanner (emit), derselbe Code wird erst nach einer Pause erneut gemeldet.
 *
 * Der Decoder (ZXing) wird erst beim Öffnen geladen. Bilder verlassen den Rechner nicht.
 */
import { useEffect, useRef, useState } from 'react';
import { isCompleteAppCode } from '../domain/keyboardScan';
import { beep, useScanner } from '../hooks/useScanner';
import { Icon } from './Icons';

/** Kantenlänge, auf die Kamerabilder zum Erkennen verkleinert werden (schneller, reicht für Etiketten). */
const DECODE_MAX_PX = 960;
const DECODE_INTERVAL_MS = 140;

type CameraState = 'starting' | 'running' | 'error';

/** Fehlermeldung der Kamera auf Deutsch. */
export function cameraErrorText(err: unknown): string {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Zugriff auf die Kamera verweigert. In Windows unter Einstellungen → Datenschutz und Sicherheit → Kamera den Zugriff für Desktop-Apps erlauben.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Keine Kamera gefunden. Ist eine Webcam angeschlossen?';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Die Kamera wird gerade von einem anderen Programm verwendet.';
  if (!navigator.mediaDevices?.getUserMedia) return 'Kameras werden hier nicht unterstützt.';
  return `Kamera konnte nicht gestartet werden: ${(err as Error)?.message ?? String(err)}`;
}

/**
 * Wie beim Handscanner: Fremde Codes (z. B. Seriennummer als Strichcode) landen im aktiven Textfeld,
 * MatBew-Codes gehen immer an die Seite. true = ins Feld eingetragen.
 */
export function insertIntoActiveField(text: string): boolean {
  const el = document.activeElement;
  const field =
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ['text', 'search', 'email', 'tel', 'url', 'number'].includes(el.type)) ? el : null;
  if (!field || field.readOnly || field.disabled || field.dataset.scan === 'global' || isCompleteAppCode(text)) return false;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/** Angeschlossene Kameras (Namen erst nach der ersten Freigabe bekannt). */
export async function listCameras(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

export function CameraPanel() {
  const { settings, updateSettings, emit, setCameraOpen } = useScanner();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>('starting');
  const [error, setError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [last, setLast] = useState<{ text: string; at: number } | null>(null);
  const [hit, setHit] = useState(false);
  const beepRef = useRef(settings.beep);
  beepRef.current = settings.beep;
  // emit ändert sich nach jedem Scan; die Kamera soll deshalb nicht neu starten
  const emitRef = useRef(emit);
  emitRef.current = emit;

  // Meldungen (Toasts) neben das Kamerafenster schieben
  useEffect(() => {
    document.body.classList.add('camera-open');
    return () => document.body.classList.remove('camera-open');
  }, []);

  // Rahmen nach einem Treffer kurz grün
  useEffect(() => {
    if (!last) return;
    setHit(true);
    const t = setTimeout(() => setHit(false), 1200);
    return () => clearTimeout(t);
  }, [last]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState('starting');
    setError(null);

    const start = async () => {
      try {
        const [{ createDecoder, RepeatFilter }, media] = await Promise.all([
          import('../domain/cameraDecode'),
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: settings.cameraId
              ? { deviceId: { exact: settings.cameraId }, width: { ideal: 1280 }, height: { ideal: 720 } }
              : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          }),
        ]);
        stream = media;
        if (stopped) return;
        const el = video.current!;
        el.srcObject = media;
        await el.play().catch(() => undefined);
        setState('running');
        setCameras(await listCameras());

        const decode = createDecoder();
        const filter = new RepeatFilter(2000);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        const tick = () => {
          if (stopped) return;
          if (el.readyState >= 2 && el.videoWidth > 0) {
            const scale = Math.min(1, DECODE_MAX_PX / Math.max(el.videoWidth, el.videoHeight));
            canvas.width = Math.round(el.videoWidth * scale);
            canvas.height = Math.round(el.videoHeight * scale);
            ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const found = decode(img.data, img.width, img.height);
            const now = Date.now();
            if (found && filter.accept(found.text, now)) {
              setLast({ text: found.text, at: now });
              if (insertIntoActiveField(found.text)) {
                if (beepRef.current) beep('ok');
              } else emitRef.current(found.text, 'camera');
            }
          }
          timer = setTimeout(tick, DECODE_INTERVAL_MS);
        };
        tick();
      } catch (err) {
        if (stopped) return;
        setState('error');
        setError(cameraErrorText(err));
        if (beepRef.current) beep('error');
      }
    };
    void start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [settings.cameraId]);

  return (
    <section className="camera-panel" role="dialog" aria-label="Kamera-Scanner">
      <div className="camera-head">
        <Icon name="camera" size={16} />
        <strong>Kamera-Scanner</strong>
        <button type="button" className="icon-btn" onClick={() => setCameraOpen(false)} aria-label="Kamera schließen" title="Kamera schließen">
          <Icon name="x" />
        </button>
      </div>
      <div className={`camera-view ${hit ? 'hit' : ''}`}>
        <video ref={video} muted playsInline className={settings.cameraMirror ? 'mirror' : ''} aria-label="Kamerabild" />
        {state === 'running' && <div className="camera-frame" aria-hidden="true" />}
        {state === 'starting' && <div className="camera-overlay">Kamera wird gestartet …</div>}
        {state === 'error' && (
          <div className="camera-overlay error" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="camera-status small" aria-live="polite">
        {last ? (
          <>
            <Icon name="check" size={14} /> Erkannt: <span className="mono">{last.text.slice(0, 40)}</span>
          </>
        ) : state === 'running' ? (
          'QR-Code oder Strichcode in den Rahmen halten.'
        ) : null}
      </div>
      <div className="camera-foot">
        {cameras.length > 1 && (
          <select
            className="select-sm"
            value={settings.cameraId ?? ''}
            onChange={(e) => updateSettings({ cameraId: e.target.value || null })}
            aria-label="Kamera auswählen"
          >
            <option value="">Standardkamera</option>
            {cameras.map((c, i) => (
              <option key={c.deviceId || i} value={c.deviceId}>
                {c.label || `Kamera ${i + 1}`}
              </option>
            ))}
          </select>
        )}
        <label className="check small">
          <input type="checkbox" checked={settings.cameraMirror} onChange={(e) => updateSettings({ cameraMirror: e.target.checked })} />
          <span>Spiegeln</span>
        </label>
      </div>
    </section>
  );
}
