/**
 * Drucken: Die Seite rendert einen Druckbereich (.print-area); alles andere wird beim Druck
 * ausgeblendet. Die Papiergröße kommt per CSSOM als @page-Regel (CSP-verträglich).
 */
import { getDesktop } from './desktop';

let pageSheet: CSSStyleSheet | null = null;

export function setPageSize(widthMm: number, heightMm: number): void {
  if (!pageSheet) {
    pageSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
  }
  pageSheet.replaceSync(`@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`);
}

export function clearPageSize(): void {
  pageSheet?.replaceSync('');
}

export async function printPages(opts: { widthMm: number; heightMm: number }): Promise<{ ok: boolean; error?: string }> {
  setPageSize(opts.widthMm, opts.heightMm);
  // erst rendern lassen (Schriftgrößen-Anpassung), dann drucken
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const desktop = getDesktop();
  if (desktop) return desktop.print({ widthMm: opts.widthMm, heightMm: opts.heightMm });
  window.print();
  return { ok: true };
}

export async function savePdf(opts: { widthMm: number; heightMm: number; defaultName: string }): Promise<string | null> {
  const desktop = getDesktop();
  setPageSize(opts.widthMm, opts.heightMm);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (!desktop) {
    window.print();
    return null;
  }
  return desktop.printToPdf({ defaultName: opts.defaultName, widthMm: opts.widthMm, heightMm: opts.heightMm });
}
