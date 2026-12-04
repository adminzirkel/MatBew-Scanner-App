/**
 * Codes in Kamerabildern erkennen (Webcam statt Handscanner): QR-Codes der Etiketten und gängige
 * Strichcodes (z. B. Seriennummern als Code 128). Läuft vollständig im Programm (ZXing, ohne Netz).
 */
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';

/** Erkannte Formate: QR und Data Matrix für Etiketten, dazu die üblichen Strichcodes. */
export const CAMERA_FORMATS = [
  BarcodeFormat.QR_CODE,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.ITF,
];

export interface DecodedCode {
  text: string;
  format: string;
}

/** Graustufen aus RGBA-Bilddaten (wie von canvas.getImageData). */
export function toLuminance(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (rgba[p]! * 77 + rgba[p + 1]! * 150 + rgba[p + 2]! * 29) >> 8;
  }
  return out;
}

/**
 * Decoder anlegen; der Aufruf liefert den erkannten Code oder null. Wiederverwenden, nicht je Bild
 * neu anlegen.
 */
export function createDecoder(): (rgba: Uint8ClampedArray, width: number, height: number) => DecodedCode | null {
  const reader = new MultiFormatReader();
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, CAMERA_FORMATS);
  hints.set(DecodeHintType.TRY_HARDER, true);
  reader.setHints(hints);
  return (rgba, width, height) => {
    try {
      const source = new RGBLuminanceSource(toLuminance(rgba, width, height), width, height);
      const result = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(source)));
      const text = result.getText();
      return text ? { text, format: BarcodeFormat[result.getBarcodeFormat()] ?? '' } : null;
    } catch {
      // kein Code im Bild
      return null;
    } finally {
      reader.reset();
    }
  };
}

/**
 * Gleichen Code nicht mehrfach melden, solange er vor der Kamera bleibt: erst nach `pauseMs`
 * ohne diesen Code (oder mit einem anderen) wird er wieder gemeldet.
 */
export class RepeatFilter {
  private last: string | null = null;
  private lastSeen = 0;

  constructor(private readonly pauseMs = 2000) {}

  /** true = neuer Scan. */
  accept(text: string, now: number): boolean {
    const repeated = text === this.last && now - this.lastSeen < this.pauseMs;
    this.last = text;
    this.lastSeen = now;
    return !repeated;
  }
}
