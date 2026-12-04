/**
 * Leihschein (DIN A4 hoch) für eine Leihe: ein Entleiher, Rückgabedatum, Positionen und Unterschriften
 * für Übergabe und Rücknahme. Keine Materialausgabeliste – Leihen werden getrennt geführt.
 * Wird für die Bildschirmvorschau und den Druck verwendet.
 */
import type { AppSettings, Issue, IssueLine } from '../../shared/types';
import { formatDate, formatQuantity } from '../../shared/labelLayout';
import { formatDateTime } from '../lib/format';

/** Papier: A4 hoch mit 12 mm Rand (wie das Inventurprotokoll). */
export const LOAN_SHEET_PAGE = { widthMm: 210, heightMm: 297, marginMm: 12 };

const localDate = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

function quantityText(l: IssueLine): string {
  const q = formatQuantity(l.quantity);
  return `${q} ${l.unit || 'EA'}`;
}

function returnText(l: IssueLine): string {
  const open = Math.round((l.quantity - l.returnedQty) * 1000) / 1000;
  if (open <= 0) return l.returnedAt ? `zurück ${localDate(l.returnedAt)}` : 'zurück';
  if (l.returnedQty > 0) return `${formatQuantity(l.returnedQty)} zurück, ${formatQuantity(open)} offen`;
  return '';
}

export function LoanSheet({ issue, settings }: { issue: Issue; settings: AppSettings }) {
  const loanDate = issue.lines[0]?.sheetDate || issue.issuedAt.slice(0, 10);
  return (
    <div className="sheet loan-sheet">
      <header className="sheet-head">
        <div className="sheet-org">
          {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
          {settings.orgName && <span>{settings.orgName}</span>}
        </div>
        <div className="sheet-title">
          <h1>Leihschein</h1>
          <div className="sheet-no">Nr. {issue.number}</div>
        </div>
      </header>

      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Entleiher</th>
            <td className="strong">{issue.recipients}</td>
            <th>Leihdatum</th>
            <td>{formatDate(loanDate)}</td>
          </tr>
          <tr>
            <th>Verleihende Einheit</th>
            <td>{issue.unitName}</td>
            <th>Rückgabe bis</th>
            <td className="strong">{issue.dueAt ? formatDate(issue.dueAt) : ''}</td>
          </tr>
          <tr>
            <th>Zweck / Einsatz</th>
            <td>{issue.purpose}</td>
            <th>Ausgegeben durch</th>
            <td>{issue.issuedBy}</td>
          </tr>
          {issue.note && (
            <tr>
              <th>Bemerkung</th>
              <td colSpan={3} className="pre">
                {issue.note}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="pos">Pos.</th>
            <th className="num">Menge</th>
            <th>Bezeichnung</th>
            <th>Versorgungs-/Seriennummer</th>
            <th>Zubehör</th>
            <th className="ret">Rückgabe</th>
          </tr>
        </thead>
        <tbody>
          {issue.lines.map((l, i) => (
            <tr key={l.id}>
              <td className="pos">{i + 1}</td>
              <td className="num">{quantityText(l)}</td>
              <td>{l.sheetName}</td>
              <td className="mono">{l.sheetNumber}</td>
              <td>
                {l.accessories
                  .filter((a) => a.qty > 0)
                  .map((a) => `${a.qty} ${a.short}`)
                  .join(', ')}
              </td>
              <td className="ret">{returnText(l)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="sheet-sign-block">
        <p className="sheet-terms">
          Der Entleiher bestätigt den Empfang des aufgeführten Materials in ordnungsgemäßem Zustand, sofern oben nichts anderes vermerkt ist. Das Material
          ist bis zum genannten Datum vollständig und unbeschädigt zurückzugeben. Verlust oder Beschädigung sind unverzüglich zu melden.
        </p>
        <div className="sheet-signatures">
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Unterschrift</div>
            <div className="sig-role">Übergeben (Verleiher)</div>
          </div>
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Dienstgrad, Name, Unterschrift</div>
            <div className="sig-role">Empfangen (Entleiher)</div>
          </div>
        </div>
        <div className="sheet-return">
          <strong>Rücknahme</strong>
          <div className="fill">am</div>
          <div className="fill wide">Zustand / Mängel</div>
          <div className="fill">Unterschrift</div>
        </div>
      </div>

      <footer className="sheet-foot">
        <span>
          MatBew · {issue.number} · gedruckt am {formatDateTime(new Date().toISOString())}
        </span>
        <span>
          {issue.lines.length} {issue.lines.length === 1 ? 'Position' : 'Positionen'}
        </span>
      </footer>
    </div>
  );
}
