/**
 * Scanner im Tastatur-Modus (USB-Kabel oder Bluetooth-HID): Der Scanner „tippt“ den Inhalt des
 * Codes sehr schnell und meist mit Enter (oder Tab) am Ende. Hier wird aus einzelnen
 * Tastendrücken erkannt, ob gerade ein Scanner oder ein Mensch tippt.
 *
 * Merkmale eines Scans: viele Zeichen kurz hintereinander (Abstand ≤ maxGapMs).
 * Übernommen aus der Zutrittskontrolle, angepasst an die MatBew-Codes („MB1.“ + 10 Zeichen).
 *
 * Reine Logik ohne DOM – getestet in keyboardScan.test.ts.
 */
import { CODE_LENGTH, parseMaterialCode, QR_PREFIX } from '../../shared/qrCode';

export type ScannerSpeed = 'fast' | 'slow';

/** Größter Abstand zwischen zwei Zeichen eines Scans. „Langsam“ für Bluetooth- oder gedrosselte Scanner. */
export const SCANNER_MAX_GAP_MS: Record<ScannerSpeed, number> = { fast: 40, slow: 110 };

/** So viele Zeichen muss ein schneller Tastenstoß mindestens haben, um als Scan zu gelten. */
export const SCAN_MIN_LENGTH = 4;

/** Nach einem vollständigen MatBew-Code: so lange auf das abschließende Enter/Tab warten (wird verschluckt). */
const SUFFIX_GRACE_MS = 250;

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'CapsLock', 'Meta', 'NumLock', 'Fn', 'Dead', 'Unidentified']);

export type Terminator = 'Enter' | 'Tab' | null;

export interface DetectedScan {
  raw: string;
  msPerChar: number;
  terminator: Terminator;
}

export type KeyAction =
  | { kind: 'none' }
  | { kind: 'char'; first: boolean; inBurst: boolean }
  | { kind: 'swallow' }
  | { kind: 'scan'; scan: DetectedScan; swallow: boolean };

export class KeyboardScanDetector {
  private chars: string[] = [];
  private times: number[] = [];
  private openSuffixUntil = 0;

  constructor(private maxGapMs: number = SCANNER_MAX_GAP_MS.fast) {}

  setMaxGap(ms: number): void {
    this.maxGapMs = ms;
  }

  reset(): void {
    this.chars = [];
    this.times = [];
  }

  key(key: string, time: number): KeyAction {
    if (MODIFIER_KEYS.has(key)) return { kind: 'none' };

    if (key === 'Enter' || key === 'Tab') {
      if (this.openSuffixUntil && time <= this.openSuffixUntil && this.chars.length === 0) {
        this.openSuffixUntil = 0;
        return { kind: 'swallow' };
      }
      this.openSuffixUntil = 0;
      const last = this.times[this.times.length - 1];
      const fast = last !== undefined && time - last <= this.maxGapMs * 3;
      if (fast && this.chars.length >= SCAN_MIN_LENGTH && this.isBurst()) {
        return { kind: 'scan', scan: this.take(key), swallow: true };
      }
      this.reset();
      return { kind: 'none' };
    }

    if (key.length !== 1) {
      this.reset();
      this.openSuffixUntil = 0;
      return { kind: 'none' };
    }

    const last = this.times[this.times.length - 1];
    if (last !== undefined && time - last > this.maxGapMs) this.reset();
    this.openSuffixUntil = 0;
    this.chars.push(key);
    this.times.push(time);
    const first = this.chars.length === 1;

    // MatBew-Code vollständig? Sofort melden – Scanner ohne Enter am Ende funktionieren so auch.
    if (this.chars.length >= QR_PREFIX.length + CODE_LENGTH && isCompleteAppCode(this.chars.join(''))) {
      const scan = this.take(null);
      this.openSuffixUntil = time + SUFFIX_GRACE_MS;
      return { kind: 'scan', scan, swallow: false };
    }
    return { kind: 'char', first, inBurst: this.chars.length >= 2 };
  }

  /** Alle Abstände schnell genug (Mensch tippt selten 4+ Zeichen in < 40 ms Abstand). */
  private isBurst(): boolean {
    for (let i = 1; i < this.times.length; i++) {
      if (this.times[i]! - this.times[i - 1]! > this.maxGapMs) return false;
    }
    return true;
  }

  private take(terminator: Terminator): DetectedScan {
    const raw = this.chars.join('');
    const span = (this.times.at(-1) ?? 0) - (this.times[0] ?? 0);
    const msPerChar = this.times.length > 1 ? span / (this.times.length - 1) : 0;
    this.reset();
    return { raw, msPerChar: Math.round(msPerChar * 10) / 10, terminator };
  }
}

/** Endet der Text mit einem vollständigen MatBew-Code? */
export function isCompleteAppCode(text: string): boolean {
  const tail = text.slice(-(QR_PREFIX.length + CODE_LENGTH));
  return /^mb1[.:,;]/i.test(tail) && parseMaterialCode(tail) !== null;
}
