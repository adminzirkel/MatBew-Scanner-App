/**
 * Materialausgabeliste nach Vordruck Bw-2522/V-02.04 (DIN A4 quer).
 * Seite 1 mit Überschrift und Einheit/Teileinheit hat 19 Zeilen, jede Folgeseite 21 Zeilen.
 * Leere Zeilen bleiben für Handeinträge frei; Unterschrift und Namenszeichen kommen von Hand dazu.
 * Wird für die Bildschirmvorschau und den Druck verwendet.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { paginateSheet } from '../../shared/issueSheet';
import type { AppSettings, Issue, IssueLine } from '../../shared/types';
import { formatDate, formatQuantity } from '../../shared/labelLayout';

/** Papier: A4 quer. Die Ränder des Vordrucks stecken in der Seite selbst (.msheet). */
export const ISSUE_SHEET_PAGE = { widthMm: 297, heightMm: 210, marginMm: 0 };

const mmToPx = (mm: number) => (mm / 25.4) * 96;

/** Bildschirmvorschau: Seiten auf die verfügbare Breite verkleinern (A4 quer oder hoch). */
export function SheetPreview({ children, portrait = false }: { children: ReactNode; portrait?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.5);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const pageWidth = mmToPx(portrait ? 210 : 297);
    const fit = () => setZoom(Math.max(0.2, Math.min(0.9, (el.clientWidth - 32) / pageWidth)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [portrait]);
  return (
    <div className="sheet-preview" ref={box}>
      <div className={`sheet-scale${portrait ? '' : ' landscape'}`} style={{ zoom }}>
        {children}
      </div>
    </div>
  );
}

const localDate = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Lange Einträge kleiner und zweizeilig, damit sie in die feste Zeilenhöhe passen. */
function Fit({ text, chars }: { text: string; chars: number }) {
  return <div className={`msheet-cell${text.length > chars ? ' small' : ''}`}>{text}</div>;
}

/** Menge mit Einheit, in der Regel „1 EA“. */
function quantityText(l: IssueLine): string {
  return `${formatQuantity(l.quantity)} ${l.unit || 'EA'}`;
}

/** Bezeichnung mit mitgegebenem Zubehör, z. B. „Handfunkgerät + 2 FSP“. */
export function sheetNameWithAccessories(l: Pick<IssueLine, 'sheetName' | 'accessories'>): string {
  const acc = l.accessories
    .filter((a) => a.qty > 0)
    .map((a) => `${a.qty} ${a.short}`)
    .join(', ');
  return acc ? `${l.sheetName} + ${acc}` : l.sheetName;
}

function returnText(l: IssueLine): string {
  if (l.consumed) return 'Verbrauch';
  if (l.transferredTo) return `neu: ${l.transferredNumber}`;
  const open = Math.round((l.quantity - l.returnedQty) * 1000) / 1000;
  if (open <= 0) return l.returnedAt ? localDate(l.returnedAt) : '';
  if (l.returnedQty > 0) return `${formatQuantity(l.returnedQty)} zurück`;
  return '';
}

function Head() {
  return (
    <thead>
      <tr className="msheet-h1">
        <th rowSpan={2} className="bottom">
          Menge
        </th>
        <th rowSpan={2} className="bottom">
          Versorgungsartikelbezeichnung
        </th>
        <th rowSpan={2} className="bottom">
          Versorgungsnummer/
          <br />
          Fertigungsnummer/Y-Nummer
        </th>
        <th colSpan={2} className="group">
          Empfänger
        </th>
        <th colSpan={2} className="group">
          Datum, Namenszeichen
        </th>
      </tr>
      <tr className="msheet-h2">
        <th className="group-start">
          Dienstgrad, Name <small>(in Druckschrift)</small>
        </th>
        <th>Unterschrift</th>
        <th className="group-start">Ausgabe</th>
        <th>Rückgabe</th>
      </tr>
    </thead>
  );
}

export function IssueSheet({ issue, settings }: { issue: Issue; settings: AppSettings }) {
  const s = settings.issueSheet;
  const pages = paginateSheet(issue.lines);
  return (
    <>
      {pages.map((rows, p) => (
        <div key={p} className="print-page msheet">
          {p === 0 && (
            <header className="msheet-head">
              <h1>{s.title || 'Materialausgabeliste'}</h1>
              <div className="msheet-unit-label">Einheit/Teileinheit</div>
              <div className="msheet-unit">{issue.unitName}</div>
            </header>
          )}
          <table className="msheet-table">
            <colgroup>
              <col className="c-qty" />
              <col className="c-name" />
              <col className="c-number" />
              <col className="c-recipient" />
              <col className="c-sign" />
              <col className="c-issued" />
              <col className="c-returned" />
            </colgroup>
            <Head />
            <tbody>
              {rows.map((l, i) =>
                l ? (
                  <tr key={l.id}>
                    <td className="msheet-qty">
                      <Fit text={quantityText(l)} chars={5} />
                    </td>
                    <td>
                      <Fit text={sheetNameWithAccessories(l)} chars={26} />
                    </td>
                    <td>
                      <Fit text={l.sheetNumber} chars={24} />
                    </td>
                    <td className="group-start">
                      <Fit text={l.recipient} chars={23} />
                    </td>
                    <td />
                    <td className="group-start">
                      <Fit text={formatDate(l.sheetDate)} chars={20} />
                    </td>
                    <td>
                      <Fit text={returnText(l)} chars={20} />
                    </td>
                  </tr>
                ) : (
                  <tr key={`leer-${i}`}>
                    <td />
                    <td />
                    <td />
                    <td className="group-start" />
                    <td />
                    <td className="group-start" />
                    <td />
                  </tr>
                ),
              )}
            </tbody>
          </table>
          <footer className="msheet-foot">
            <span>
              {s.formCode}
              <span className="msheet-page">(Seite {p + 1})</span>
            </span>
            <span className="msheet-ref">
              MatBew {issue.number}
              {p < pages.length - 1 && <span className="msheet-more">. . .</span>}
            </span>
          </footer>
        </div>
      ))}
    </>
  );
}
