/**
 * Drucken: Die Seite rendert ihren Druckinhalt in <PrintPortal> (außerhalb der Oberfläche);
 * beim Druck ist nur dieser sichtbar. Die Papiergröße kommt per CSSOM als @page-Regel
 * (CSP-verträglich). Im Programm setzt der Druckdialog die Ränder selbst, im Browser die @page-Regel.
 */
import { getDesktop } from './desktop';

let pageSheet: CSSStyleSheet | null = null;

/** DIN A4 hoch mit üblichem Rand (Protokolle, Nachweise). */
export const A4_PAGE = { widthMm: 210, heightMm: 297, marginMm: 12 };

export interface PageOptions {
  widthMm: number;
  heightMm: number;
  /** Seitenrand in mm (Etiketten: 0, A4-Dokumente: ca. 12). */
  marginMm?: number;
}

export function setPageSize(widthMm: number, heightMm: number, marginMm = 0): void {
  if (!pageSheet) {
    pageSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
  }
  pageSheet.replaceSync(`@page { size: ${widthMm}mm ${heightMm}mm; margin: ${marginMm}mm; }`);
}

export function clearPageSize(): void {
  pageSheet?.replaceSync('');
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

export async function printPages(opts: PageOptions & { copies?: number; deviceName?: string; silent?: boolean }): Promise<{ ok: boolean; error?: string }> {
  const desktop = getDesktop();
  // im Programm übernimmt der Druckauftrag die Ränder (sonst doppelt)
  setPageSize(opts.widthMm, opts.heightMm, desktop ? 0 : opts.marginMm ?? 0);
  // erst rendern lassen (Schriftgrößen-Anpassung), dann drucken
  await nextFrame();
  if (desktop) {
    return desktop.print({
      widthMm: opts.widthMm,
      heightMm: opts.heightMm,
      marginMm: opts.marginMm ?? 0,
      copies: opts.copies,
      deviceName: opts.deviceName,
      silent: Boolean(opts.silent && opts.deviceName),
    });
  }
  window.print();
  return { ok: true };
}

export async function savePdf(opts: PageOptions & { defaultName: string }): Promise<string | null> {
  const desktop = getDesktop();
  setPageSize(opts.widthMm, opts.heightMm, desktop ? 0 : opts.marginMm ?? 0);
  await nextFrame();
  if (!desktop) {
    window.print();
    return null;
  }
  return desktop.printToPdf({ defaultName: opts.defaultName, widthMm: opts.widthMm, heightMm: opts.heightMm, marginMm: opts.marginMm ?? 0 });
}
