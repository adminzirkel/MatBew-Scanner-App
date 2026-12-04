import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { RepeatFilter, createDecoder } from './cameraDecode';

/** QR-Code als RGBA-Bild wie aus der Kamera: dunkle Module auf hellem Grund, mit Rand und Rauschen. */
function qrImage(text: string, scale = 6, margin = 24) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const size = n * scale + margin * 2;
  const rgba = new Uint8ClampedArray(size * size * 4);
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return (seed % 31) - 15;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const mx = Math.floor((x - margin) / scale);
      const my = Math.floor((y - margin) / scale);
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(my, mx);
      const v = (dark ? 40 : 215) + noise();
      const p = (y * size + x) * 4;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v + 5;
      rgba[p + 3] = 255;
    }
  }
  return { rgba, width: size, height: size };
}

describe('Scannen per Kamera', () => {
  it('erkennt den QR-Code eines Etiketts', () => {
    const decode = createDecoder();
    const img = qrImage('MB1.7KQ2M9XHWA');
    expect(decode(img.rgba, img.width, img.height)).toEqual({ text: 'MB1.7KQ2M9XHWA', format: 'QR_CODE' });
    // Decoder ist wiederverwendbar
    const other = qrImage('MB1.ZZ34ABCD56');
    expect(decode(other.rgba, other.width, other.height)?.text).toBe('MB1.ZZ34ABCD56');
  });

  it('liefert null für ein Bild ohne Code', () => {
    const decode = createDecoder();
    const width = 160;
    const height = 120;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(180);
    expect(decode(rgba, width, height)).toBeNull();
  });

  it('meldet denselben Code erst nach einer Pause erneut', () => {
    const filter = new RepeatFilter(2000);
    expect(filter.accept('MB1.A', 0)).toBe(true);
    expect(filter.accept('MB1.A', 500)).toBe(false);
    expect(filter.accept('MB1.A', 1500)).toBe(false); // bleibt vor der Kamera
    expect(filter.accept('MB1.B', 1600)).toBe(true);
    expect(filter.accept('MB1.A', 1700)).toBe(true);
    expect(filter.accept('MB1.A', 4000)).toBe(true);
  });
});
