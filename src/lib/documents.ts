/**
 * Belege (Foto oder PDF) einlesen, öffnen und speichern. Im Programm öffnet das Standardprogramm
 * den Beleg (z. B. zum Drucken eines PDF), im Browser ein neues Fenster.
 */
import { getDesktop } from './desktop';
import { readImage } from './files';

/** Größte Datei für Belege (wie im Datenkern). */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

export interface PendingDocument {
  fileName: string;
  /** data:-URL */
  data: string;
}

/** Dateiname, den das Programm beim Speichern und Öffnen annimmt. */
export function safeFileName(name: string): string {
  const m = /^(.*?)(\.[a-z0-9]{1,5})?$/i.exec(name.trim());
  const base = (m?.[1] ?? '').replace(/[^\w äöüÄÖÜß.,()+-]+/g, '_').replace(/[. ]+$/, '').slice(0, 120) || 'Beleg';
  return `${base}${(m?.[2] ?? '').toLowerCase()}`;
}

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    r.readAsDataURL(file);
  });

/** Datei als Beleg einlesen: PDF unverändert, Bilder verkleinert (gut lesbar, kleinere Sicherungen). */
export async function readDocumentFile(file: File): Promise<PendingDocument> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_DOCUMENT_BYTES) throw new Error(`„${file.name}“ ist zu groß (höchstens ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB).`);
    const data = await readAsDataUrl(file);
    return { fileName: file.name, data: data.replace(/^data:[^;]*;/, 'data:application/pdf;') };
  }
  if (/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) {
    return { fileName: file.name.replace(/\.[a-z0-9]+$/i, '.jpg'), data: await readImage(file, 2400) };
  }
  throw new Error(`„${file.name}“: Bitte ein PDF oder ein Bild (JPEG, PNG) wählen.`);
}

export function dataUrlBytes(data: string): Uint8Array {
  const base64 = data.slice(data.indexOf(',') + 1);
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const mimeOf = (data: string) => /^data:([^;]+);/.exec(data)?.[1] ?? 'application/octet-stream';

/** Beleg im Standardprogramm öffnen (im Browser: neues Fenster). */
export async function openDocument(doc: PendingDocument): Promise<void> {
  const desktop = getDesktop();
  if (desktop) {
    await desktop.openDocument({ name: safeFileName(doc.fileName), content: dataUrlBytes(doc.data) });
    return;
  }
  const url = URL.createObjectURL(new Blob([dataUrlBytes(doc.data) as BlobPart], { type: mimeOf(doc.data) }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Beleg als Datei speichern. */
export async function saveDocument(doc: PendingDocument): Promise<string | null> {
  const name = safeFileName(doc.fileName);
  const desktop = getDesktop();
  if (desktop) return desktop.saveFile({ defaultName: name, content: dataUrlBytes(doc.data) });
  const a = document.createElement('a');
  a.href = doc.data;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return name;
}

export const isImage = (mimeOrData: string) => /^(data:)?image\//.test(mimeOrData);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
