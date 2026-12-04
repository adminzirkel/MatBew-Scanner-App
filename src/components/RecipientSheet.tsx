/**
 * Offenes Material eines Empfängers über alle Ausgabelisten und Leihen (DIN A4 hoch), zum Abhaken
 * bei der Rückgabe. Der Empfänger ist nur der frei eingetragene Text der Zeilen.
 */
import { formatQuantity } from '../../shared/labelLayout';
import type { AppSettings, OpenLine } from '../../shared/types';
import { accessoryLabel } from './AccessoryPicker';
import { formatDate, formatDateTime } from '../lib/format';

export const openQty = (l: OpenLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;
export const openLineAccessories = (l: OpenLine) =>
  accessoryLabel(l.accessories.map((a) => ({ short: a.short, qty: a.qty - a.returned })));

export function RecipientSheet({ recipient, lines, settings }: { recipient: string; lines: OpenLine[]; settings: AppSettings }) {
  const lists = new Set(lines.map((l) => l.issueNumber));
  const now = new Date().toISOString();
  return (
    <div className="sheet">
      <header className="sheet-head">
        <div className="sheet-org">
          {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
          {settings.orgName && <span>{settings.orgName}</span>}
        </div>
        <div className="sheet-title">
          <h1>Offenes Material</h1>
          <div className="sheet-no">{formatDate(now.slice(0, 10))}</div>
        </div>
      </header>

      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Empfänger</th>
            <td className="strong">{recipient}</td>
          </tr>
          <tr>
            <th>Stand</th>
            <td>
              {formatDateTime(now)} · {lines.length} {lines.length === 1 ? 'Position' : 'Positionen'} aus {lists.size}{' '}
              {lists.size === 1 ? 'Liste' : 'Listen'}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="sheet-intro small">Zurückgegebenes Material bitte abhaken.</p>

      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="sheet-tick">Zurück</th>
            <th className="pos">Nr.</th>
            <th>Liste</th>
            <th>Bezeichnung</th>
            <th>SN / VersNr</th>
            <th className="num">Menge</th>
            <th>Zubehör</th>
            <th>Frist</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, n) => (
            <tr key={l.id}>
              <td className="sheet-tick">
                <span className="sheet-box" />
              </td>
              <td className="pos">{n + 1}</td>
              <td className="mono nowrap">
                {l.issueNumber}
                <div className="sheet-sub">
                  {l.issueKind === 'loan' ? 'Leihe' : 'MAL'} · {formatDate(l.issuedAt.slice(0, 10))}
                </div>
              </td>
              <td>{l.sheetName || l.materialName}</td>
              <td className="mono">{l.sheetNumber || l.serialNumber || l.materialNumber}</td>
              <td className="num">
                {formatQuantity(openQty(l))} {l.unit || 'EA'}
              </td>
              <td>{openLineAccessories(l)}</td>
              <td className="nowrap">{l.dueAt ? formatDate(l.dueAt) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="sheet-sign-block">
        <div className="sheet-signatures">
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Unterschrift</div>
            <div className="sig-role">Empfänger ({recipient})</div>
          </div>
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Unterschrift</div>
            <div className="sig-role">Zurückgenommen</div>
          </div>
        </div>
      </div>
      <footer className="sheet-foot">
        <span>MatBew · Offenes Material · gedruckt am {formatDateTime(now)}</span>
        <span>{lines.length} Positionen</span>
      </footer>
    </div>
  );
}
