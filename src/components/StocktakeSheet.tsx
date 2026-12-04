/**
 * Inventurprotokoll (DIN A4 hoch). Während der Inventur gedruckt dient es als Zählliste
 * (noch nicht erfasstes Material steht oben).
 */
import type { AppSettings, StocktakeDetail, StocktakeItem, StocktakeItemState } from '../../shared/types';
import { formatQuantity } from '../../shared/labelLayout';
import { formatDateTime } from '../lib/format';

const qty = (i: StocktakeItem, n: number | null) => (n === null ? '' : `${formatQuantity(n)} ${i.kind === 'bulk' ? i.unit : ''}`.trim());

function Section({
  title,
  items,
  columns,
}: {
  title: string;
  items: StocktakeItem[];
  columns: { label: string; value: (i: StocktakeItem) => string; className?: string }[];
}) {
  if (!items.length) return null;
  return (
    <section className="sheet-section">
      <h2>
        {title} <span>({items.length})</span>
      </h2>
      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="sheet-nr">SN / VersNr</th>
            <th>Bezeichnung</th>
            {columns.map((c) => (
              <th key={c.label} className={c.className}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td className="sheet-nr">{i.ident}</td>
              <td>{i.name}</td>
              {columns.map((c) => (
                <td key={c.label} className={c.className}>
                  {c.value(i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function StocktakeSheet({ detail, settings }: { detail: StocktakeDetail; settings: AppSettings }) {
  const { stocktake: st, items } = detail;
  const open = st.status === 'open';
  const by = (...states: StocktakeItemState[]) => items.filter((i) => states.includes(i.state));
  const s = st.summary;
  const recorded = s.found + s['issued-found'] + s.counted + s.difference;
  return (
    <div className="sheet">
      <header className="sheet-head">
        <div className="sheet-org">
          {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
          {settings.orgName && <span>{settings.orgName}</span>}
        </div>
        <div className="sheet-title">
          <h1>{open ? 'Inventur – Zählliste' : 'Inventurprotokoll'}</h1>
          <div className="sheet-no">Nr. {st.number}</div>
        </div>
      </header>

      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Lagerort</th>
            <td className="strong">{st.locationName || 'Alle Lagerorte'}</td>
            <th>Begonnen</th>
            <td>
              {formatDateTime(st.startedAt)} · {st.startedBy}
            </td>
          </tr>
          <tr>
            <th>Stand</th>
            <td>{st.status === 'closed' ? 'Abgeschlossen' : st.status === 'cancelled' ? 'Abgebrochen' : `Zwischenstand vom ${formatDateTime(new Date().toISOString())}`}</td>
            <th>{st.status === 'open' ? 'Noch offen' : 'Beendet'}</th>
            <td>{st.status === 'open' ? s.open : `${formatDateTime(st.closedAt)} · ${st.closedBy}`}</td>
          </tr>
          <tr>
            <th>Ergebnis</th>
            <td colSpan={3}>
              {recorded} erfasst
              {s.missing > 0 && ` · ${s.missing} ${s.missing === 1 ? 'fehlt' : 'fehlen'}`}
              {s.difference > 0 && ` · ${s.difference} ${s.difference === 1 ? 'Mengenabweichung' : 'Mengenabweichungen'}`}
              {s['wrong-location'] > 0 && ` · ${s['wrong-location']} falscher Lagerort`}
              {s.issued > 0 && ` · ${s.issued} ausgegeben`}
              {st.result && ` – ${st.result}`}
            </td>
          </tr>
        </tbody>
      </table>

      <Section title="Noch nicht erfasst" items={by('open')} columns={[{ label: 'Erwartet', value: (i) => qty(i, i.expectedQty), className: 'num' }, { label: 'Gezählt', value: () => '', className: 'sheet-blank' }]} />
      <Section title="Fehlt" items={by('missing')} columns={[{ label: 'Lagerort', value: (i) => i.locationName }]} />
      <Section
        title="Mengenabweichungen"
        items={by('difference')}
        columns={[
          { label: 'Erwartet', value: (i) => qty(i, i.expectedQty), className: 'num' },
          { label: 'Gezählt', value: (i) => qty(i, i.countedQty), className: 'num' },
          { label: 'Differenz', value: (i) => `${(i.countedQty ?? 0) - i.expectedQty > 0 ? '+' : ''}${formatQuantity((i.countedQty ?? 0) - i.expectedQty)}`, className: 'num' },
        ]}
      />
      <Section title="Nicht gezählt" items={by('uncounted')} columns={[{ label: 'Erwartet', value: (i) => qty(i, i.expectedQty), className: 'num' }]} />
      <Section title="Falscher Lagerort" items={by('wrong-location')} columns={[{ label: 'Lagerort laut MatBew', value: (i) => i.locationName || 'ohne Lagerort' }]} />
      <Section title="Ausgemustert, aber vorgefunden" items={by('retired')} columns={[{ label: 'Erfasst', value: (i) => formatDateTime(i.scannedAt) }]} />
      <Section title="Ausgegeben, aber vorgefunden" items={by('issued-found')} columns={[{ label: 'Ausgegeben an', value: (i) => i.issuedTo }]} />
      <Section title="Ausgegeben" items={by('issued')} columns={[{ label: 'Ausgegeben an', value: (i) => i.issuedTo }]} />
      <Section
        title="Vorgefunden"
        items={by('found', 'counted')}
        columns={[
          { label: 'Menge', value: (i) => qty(i, i.countedQty), className: 'num' },
          { label: 'Erfasst', value: (i) => `${formatDateTime(i.scannedAt)}${i.scannedBy ? ` · ${i.scannedBy}` : ''}` },
        ]}
      />

      {st.note && <p className="sheet-note pre">Bemerkung: {st.note}</p>}

      {!open && (
        <div className="sheet-sign-block">
          <div className="sheet-signatures">
            <div>
              <div className="sig-space" />
              <div className="sig-line">Datum, Unterschrift</div>
              <div className="sig-role">Inventur durchgeführt</div>
            </div>
            <div>
              <div className="sig-space" />
              <div className="sig-line">Datum, Unterschrift</div>
              <div className="sig-role">Geprüft</div>
            </div>
          </div>
        </div>
      )}
      <footer className="sheet-foot">
        <span>
          MatBew · {st.number} · gedruckt am {formatDateTime(new Date().toISOString())}
        </span>
        <span>{items.length} Positionen</span>
      </footer>
    </div>
  );
}
