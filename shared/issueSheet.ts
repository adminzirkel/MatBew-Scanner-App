/**
 * Ausgabeliste nach Vordruck Bw-2522/V-02.04 (A4 quer): Seite 1 mit Titel und Einheit/Teileinheit
 * hat 19 Zeilen, jede Folgeseite 21 Zeilen. Unbenutzte Zeilen bleiben für Handeinträge leer.
 */
import type { Material } from './types';

export const SHEET_FIRST_PAGE_ROWS = 19;
export const SHEET_NEXT_PAGE_ROWS = 21;

/** Spalte „Versorgungsnummer“: Seriennummer, falls hinterlegt, sonst die Versorgungsnummer. */
export function sheetNumberFor(m: Pick<Material, 'serialNumber' | 'supplyNumber'>): string {
  return m.serialNumber || m.supplyNumber;
}

/** Zeilen auf Seiten verteilen; die letzte Seite wird mit leeren Zeilen (null) aufgefüllt. */
export function paginateSheet<T>(rows: T[]): (T | null)[][] {
  const pages: (T | null)[][] = [];
  let rest = rows.slice();
  let size = SHEET_FIRST_PAGE_ROWS;
  do {
    const page: (T | null)[] = rest.slice(0, size);
    rest = rest.slice(size);
    while (page.length < size) page.push(null);
    pages.push(page);
    size = SHEET_NEXT_PAGE_ROWS;
  } while (rest.length > 0);
  return pages;
}
