/**
 * QR-Scanner – zwei Anschlussarten:
 *
 * 1. **Tastatur-Modus (HID)** – USB-Kabel oder Bluetooth (in Windows gekoppelt). Der Scanner tippt
 *    den Code wie eine Tastatur. Erkennung über das Tipptempo (domain/keyboardScan.ts).
 *    - MatBew-Codes werden immer erkannt, auch wenn gerade ein Textfeld aktiv ist; die dort
 *      hineingetippten Zeichen werden wieder entfernt.
 *    - Fremde Codes (Seriennummern, Ausweise …) gehen in ein aktives Textfeld wie Tastatureingaben,
 *      sonst an die aktuelle Seite.
 * 2. **Serieller Modus (COM-Port)** – Bluetooth-SPP oder USB-Seriell. Über Web Serial, der Port wird
 *    einmal ausgewählt und nach einem Neustart automatisch wieder verbunden.
 * 3. **Kamera (Webcam)** – QR- und Strichcodes im Kamerabild (components/CameraPanel.tsx). Das
 *    Kamerafenster bleibt beim Seitenwechsel offen, Scans gehen denselben Weg wie vom Handscanner.
 *
 * Seiten melden sich mit useScanHandler() an; die zuletzt angemeldete (aktive) Seite bekommt die Scans.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyboardScanDetector, SCANNER_MAX_GAP_MS, isCompleteAppCode, type ScannerSpeed } from '../domain/keyboardScan';
import { getDesktop, type SerialPortChoice } from '../lib/desktop';

export type ScanSource = 'keyboard' | 'serial' | 'camera' | 'manual';

export interface ScanEvent {
  raw: string;
  source: ScanSource;
  at: number;
  msPerChar?: number;
}

export interface ScannerSettings {
  keyboard: boolean;
  speed: ScannerSpeed;
  serial: boolean;
  baudRate: number;
  beep: boolean;
  /** Gewählte Kamera (deviceId), null = Standardkamera. */
  cameraId: string | null;
  /** Kamerabild spiegeln (angenehmer bei Kameras, die zum Benutzer zeigen). */
  cameraMirror: boolean;
}

export type SerialState = 'off' | 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'error';

interface ScannerContextValue {
  settings: ScannerSettings;
  updateSettings: (patch: Partial<ScannerSettings>) => void;
  serialState: SerialState;
  serialPortName: string | null;
  serialError: string | null;
  connectSerial: () => Promise<void>;
  forgetSerial: () => Promise<void>;
  lastScan: ScanEvent | null;
  /** Für Tests und das manuelle Eingabefeld: einen Scan auslösen. */
  emit: (raw: string, source?: ScanSource) => void;
  register: (handler: ScanHandler) => () => void;
  /** Auswahl eines seriellen Ports (vom Programm angefragt). */
  portChoice: SerialPortChoice[] | null;
  choosePort: (portId: string | null) => void;
  /** Kamerafenster geöffnet. */
  cameraOpen: boolean;
  setCameraOpen: (open: boolean) => void;
}

export type ScanHandler = (scan: ScanEvent) => void;

const SETTINGS_KEY = 'matbew-scanner';
const DEFAULT_SETTINGS: ScannerSettings = { keyboard: true, speed: 'fast', serial: false, baudRate: 9600, beep: true, cameraId: null, cameraMirror: false };

function loadSettings(): ScannerSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<ScannerSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const ScannerContext = createContext<ScannerContextValue | null>(null);

export function useScanner(): ScannerContextValue {
  const ctx = useContext(ScannerContext);
  if (!ctx) throw new Error('ScannerProvider fehlt');
  return ctx;
}

/** Scans empfangen, solange die Komponente angezeigt wird (und `active` ist). */
export function useScanHandler(handler: ScanHandler, active = true): void {
  const { register } = useScanner();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    return register((scan) => ref.current(scan));
  }, [register, active]);
}

// ---------------------------------------------------------------------------
// Ton
// ---------------------------------------------------------------------------

let audio: AudioContext | null = null;
export function beep(kind: 'ok' | 'error' = 'ok'): void {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = kind === 'ok' ? 1320 : 330;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (kind === 'ok' ? 0.12 : 0.35));
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + (kind === 'ok' ? 0.12 : 0.35));
  } catch {
    // ohne Ton
  }
}

// ---------------------------------------------------------------------------
// Textfelder
// ---------------------------------------------------------------------------

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'tel', 'url', 'password', 'number']);
type TextField = HTMLInputElement | HTMLTextAreaElement;

function textField(el: Element | null): TextField | null {
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type)) return el;
  return null;
}

interface FocusSnapshot {
  el: TextField;
  value: string;
  selStart: number | null;
  selEnd: number | null;
}

function snapshot(el: Element | null): FocusSnapshot | null {
  const field = textField(el);
  if (!field) return null;
  let selStart: number | null = null;
  let selEnd: number | null = null;
  try {
    selStart = field.selectionStart;
    selEnd = field.selectionEnd;
  } catch {
    // Feldtyp ohne Markierung
  }
  return { el: field, value: field.value, selStart, selEnd };
}

function restore(s: FocusSnapshot): void {
  if (s.el.value === s.value) return;
  const proto = s.el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(s.el, s.value);
  s.el.dispatchEvent(new Event('input', { bubbles: true }));
  if (s.selStart !== null) {
    try {
      s.el.setSelectionRange(s.selStart, s.selEnd ?? s.selStart);
    } catch {
      // ignorieren
    }
  }
}

// ---------------------------------------------------------------------------
// Web Serial (minimal typisiert)
// ---------------------------------------------------------------------------

interface WebSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  addEventListener(type: 'disconnect', listener: () => void): void;
}
interface WebSerial {
  requestPort(): Promise<WebSerialPort>;
  getPorts(): Promise<WebSerialPort[]>;
  addEventListener(type: 'connect' | 'disconnect', listener: (e: Event) => void): void;
  removeEventListener(type: 'connect' | 'disconnect', listener: (e: Event) => void): void;
}
function webSerial(): WebSerial | null {
  return (navigator as unknown as { serial?: WebSerial }).serial ?? null;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function ScannerProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<ScannerSettings>(loadSettings);
  const [lastScan, setLastScan] = useState<ScanEvent | null>(null);
  const [serialState, setSerialState] = useState<SerialState>('off');
  const [serialPortName, setSerialPortName] = useState<string | null>(null);
  const [serialError, setSerialError] = useState<string | null>(null);
  const [portChoice, setPortChoice] = useState<SerialPortChoice[] | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const handlers = useRef<ScanHandler[]>([]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback((patch: Partial<ScannerSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignorieren
      }
      return next;
    });
  }, []);

  const register = useCallback((handler: ScanHandler) => {
    handlers.current.push(handler);
    return () => {
      handlers.current = handlers.current.filter((h) => h !== handler);
    };
  }, []);

  const emit = useCallback((raw: string, source: ScanSource = 'manual', msPerChar?: number) => {
    const text = raw.replace(/[\r\n]+$/g, '');
    if (!text.trim()) return;
    const scan: ScanEvent = { raw: text, source, at: Date.now(), msPerChar };
    setLastScan(scan);
    window.dispatchEvent(new CustomEvent('matbew-activity'));
    const handler = handlers.current[handlers.current.length - 1];
    handler?.(scan);
  }, []);

  // --------------------------------------------------------------- Tastatur
  useEffect(() => {
    if (!settings.keyboard) return;
    const detector = new KeyboardScanDetector(SCANNER_MAX_GAP_MS[settings.speed]);
    let start: FocusSnapshot | null = null;

    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat) return;
      const altGraph = e.key === 'AltGraph' || e.getModifierState('AltGraph');
      if (!altGraph && (e.ctrlKey || e.metaKey || e.altKey)) {
        detector.reset();
        return;
      }
      const action = detector.key(e.key, e.timeStamp);
      if (action.kind === 'char' && action.first) start = snapshot(document.activeElement);
      if (action.kind === 'swallow') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (action.kind !== 'scan') return;
      const field = start ?? snapshot(document.activeElement);
      start = null;
      const appCode = isCompleteAppCode(action.scan.raw);
      if (field && !appCode && field.el.dataset.scan !== 'global') {
        // Fremder Code in ein Textfeld (z. B. Seriennummer scannen): normale Eingabe, Enter verschlucken
        if (action.swallow) e.preventDefault();
        return;
      }
      if (action.swallow) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (field) {
        // Zeichen, die schon im Feld gelandet sind, wieder entfernen
        restore(field);
        setTimeout(() => restore(field), 0);
      }
      emit(action.scan.raw, 'keyboard', action.scan.msPerChar);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [settings.keyboard, settings.speed, emit]);

  // --------------------------------------------------------------- Seriell
  const serialRun = useRef(0);

  const readLoop = useCallback(
    async (port: WebSerialPort, run: number) => {
      setSerialState('connecting');
      try {
        await port.open({ baudRate: settingsRef.current.baudRate });
      } catch (err) {
        // „already open“ nach Neuverbindung ignorieren
        if (!/already open/i.test((err as Error).message)) {
          setSerialState('error');
          setSerialError(`Port kann nicht geöffnet werden: ${(err as Error).message}`);
          return;
        }
      }
      setSerialState('connected');
      setSerialError(null);
      const decoder = new TextDecoder();
      let buffer = '';
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        const line = buffer.trim();
        buffer = '';
        if (line) emit(line, 'serial');
      };
      while (port.readable && serialRun.current === run) {
        const reader = port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done || serialRun.current !== run) break;
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split(/\r\n|\r|\n/);
            buffer = parts.pop() ?? '';
            for (const p of parts) if (p.trim()) emit(p.trim(), 'serial');
            // Scanner ohne Zeilenende: nach kurzer Pause als vollständig werten
            if (flushTimer) clearTimeout(flushTimer);
            if (buffer) flushTimer = setTimeout(flush, 120);
          }
        } catch (err) {
          setSerialError((err as Error).message);
        } finally {
          reader.releaseLock();
        }
      }
      try {
        await port.close();
      } catch {
        // ignorieren
      }
      if (serialRun.current === run) setSerialState('disconnected');
    },
    [emit],
  );

  const startSerial = useCallback(async () => {
    const serial = webSerial();
    if (!serial) {
      setSerialState('unsupported');
      return;
    }
    const run = ++serialRun.current;
    const desktop = getDesktop();
    const chosen = desktop ? await desktop.serialConfig() : null;
    setSerialPortName(chosen?.displayName ?? null);
    const ports = await serial.getPorts();
    const port = ports[0];
    if (!port) {
      setSerialState('disconnected');
      return;
    }
    port.addEventListener('disconnect', () => {
      if (serialRun.current === run) setSerialState('disconnected');
    });
    void readLoop(port, run);
  }, [readLoop]);

  useEffect(() => {
    if (!settings.serial) {
      serialRun.current += 1;
      setSerialState('off');
      return;
    }
    void startSerial();
    const serial = webSerial();
    const onConnect = () => void startSerial();
    serial?.addEventListener('connect', onConnect);
    return () => {
      serial?.removeEventListener('connect', onConnect);
      serialRun.current += 1;
    };
  }, [settings.serial, settings.baudRate, startSerial]);

  // Port-Auswahl vom Programm
  useEffect(() => {
    const desktop = getDesktop();
    if (!desktop) return;
    return desktop.onSerialPorts((ports) => setPortChoice(ports));
  }, []);

  const choosePort = useCallback((portId: string | null) => {
    setPortChoice(null);
    void getDesktop()?.selectSerialPort(portId ?? '');
  }, []);

  const connectSerial = useCallback(async () => {
    const serial = webSerial();
    if (!serial) {
      setSerialState('unsupported');
      return;
    }
    setSerialError(null);
    try {
      await serial.requestPort();
      updateSettings({ serial: true });
      await startSerial();
    } catch (err) {
      const msg = (err as Error).message;
      if (!/No port selected|cancel/i.test(msg)) setSerialError(msg);
    }
  }, [startSerial, updateSettings]);

  const forgetSerial = useCallback(async () => {
    serialRun.current += 1;
    await getDesktop()?.forgetSerialPort();
    setSerialPortName(null);
    updateSettings({ serial: false });
  }, [updateSettings]);

  const value = useMemo<ScannerContextValue>(
    () => ({
      settings,
      updateSettings,
      serialState,
      serialPortName,
      serialError,
      connectSerial,
      forgetSerial,
      lastScan,
      emit: (raw, source) => emit(raw, source ?? 'manual'),
      register,
      portChoice,
      choosePort,
      cameraOpen,
      setCameraOpen,
    }),
    [settings, updateSettings, serialState, serialPortName, serialError, connectSerial, forgetSerial, lastScan, emit, register, portChoice, choosePort, cameraOpen],
  );

  return <ScannerContext.Provider value={value}>{children}</ScannerContext.Provider>;
}
