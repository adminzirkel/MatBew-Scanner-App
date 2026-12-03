/**
 * QR-Codes der Etiketten.
 *
 * Inhalt: „MB1.“ + 10 Zeichen, z. B. „MB1.K7Q2F9XD3A“.
 * - Die 10 Zeichen sind zufällig (50 Bit) und werden vom Datenserver zusätzlich gegen ein
 *   Verzeichnis aller jemals vergebenen Codes geprüft – ein Code wiederholt sich nie,
 *   auch nicht nach dem Löschen oder Ersetzen eines Etiketts.
 * - Das Zeichen-Alphabet ist so gewählt, dass Scanner im Tastatur-Modus auch dann richtig
 *   „tippen“, wenn Scanner und Windows unterschiedliche Tastaturlayouts haben (US/DE):
 *   nur Ziffern, Großbuchstaben ohne Y/Z (vertauscht) und ohne I/O (Verwechslung mit 1/0),
 *   Punkt als Trennzeichen (liegt auf beiden Layouts auf derselben Taste).
 */

export const QR_PREFIX = 'MB1.';
export const CODE_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWX';
export const CODE_LENGTH = 10;

const CODE_RE = new RegExp(`MB1[.:,;]?([${CODE_ALPHABET}]{${CODE_LENGTH}})(?![0-9A-Z])`);

/** Neuen Code aus Zufallsbytes bilden (mindestens CODE_LENGTH Bytes). */
export function codeFromRandom(bytes: Uint8Array): string {
  if (bytes.length < CODE_LENGTH) throw new Error('Zu wenige Zufallsbytes.');
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[(bytes[i] ?? 0) & 31];
  return out;
}

export function isValidCode(code: string): boolean {
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

/** Inhalt des QR-Codes für einen Material-Code. */
export function qrPayload(code: string): string {
  return QR_PREFIX + code;
}

/** Lesbare Schreibweise für Etiketten und Anzeige: „K7Q2F-9XD3A“. */
export function formatCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

/**
 * Gescannten oder eingetippten Text normalisieren.
 * Verkraftet Feststelltaste (Kleinbuchstaben), Leerzeichen, Präfixe/Suffixe des Scanners
 * (z. B. AIM-Kennung „]Q1“) und vertauschte Tastaturlayouts.
 */
export function normalizeScan(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/ß/g, '-') // Scanner auf US-Layout, Windows auf Deutsch: „-“ kommt als „ß“
    .replace(/Ö/g, ':');
}

/** Material-Code aus einer Scan-Eingabe lesen, sonst null. */
export function parseMaterialCode(raw: string): string | null {
  const text = normalizeScan(raw);
  const m = CODE_RE.exec(text);
  if (m?.[1]) return m[1];
  // Nur der Code selbst, auch in der lesbaren Schreibweise mit Bindestrich
  const bare = text.replace(/[\s-]/g, '');
  if (isValidCode(bare)) return bare;
  return null;
}
