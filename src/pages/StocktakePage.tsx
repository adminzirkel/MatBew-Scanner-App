/** Eine Inventur: scannen, Mengenartikel zählen, Abweichungen ansehen, abschließen und Protokoll drucken. */
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  STOCKTAKE_STATE_LABELS,
  STOCKTAKE_STATUS_LABELS,
  type StocktakeDetail,
  type StocktakeItem,
  type StocktakeItemState,
  type StocktakeScanResult,
} from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { Modal, confirmDialog } from '../components/Modal';
import { PrintPortal } from '../components/PrintPortal';
import { StocktakeSheet } from '../components/StocktakeSheet';
import { useToast } from '../components/Toast';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiPost, apiPut, errorText, useApi } from '../lib/api';
import { formatDateTime, formatQuantity } from '../lib/format';
import { printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';
import { STATUS_TONE, stocktakeProgress } from './StocktakesPage';

const A4 = { widthMm: 210, heightMm: 297, marginMm: 12 };

const STATE_TONE: Record<StocktakeItemState, string> = {
  open: 'badge-muted',
  found: 'badge-ok',
  counted: 'badge-ok',
  missing: 'badge-danger',
  uncounted: 'badge-warn',
  issued: 'badge-partial',
  'issued-found': 'badge-warn',
  difference: 'badge-warn',
  'wrong-location': 'badge-warn',
  retired: 'badge-warn',
};

const DEVIATIONS: StocktakeItemState[] = ['difference', 'wrong-location', 'retired', 'issued-found'];

type FilterKey = 'all' | 'open' | 'deviations' | 'recorded' | 'issued';
const FILTERS: { key: FilterKey; label: (open: boolean) => string; states: StocktakeItemState[] | null }[] = [
  { key: 'all', label: () => 'Alle', states: null },
  { key: 'open', label: (open) => (open ? 'Noch offen' : 'Nicht erfasst'), states: ['open', 'missing', 'uncounted'] },
  { key: 'deviations', label: () => 'Abweichungen', states: DEVIATIONS },
  { key: 'recorded', label: () => 'Erfasst', states: ['found', 'counted', 'difference', 'issued-found', 'wrong-location', 'retired'] },
  { key: 'issued', label: () => 'Ausgegeben', states: ['issued', 'issued-found'] },
];

type Tone = 'ok' | 'warn' | 'error';
const TONE_FOR: Record<StocktakeScanResult['result'], Tone> = {
  found: 'ok',
  count: 'ok',
  again: 'warn',
  issued: 'warn',
  'wrong-location': 'warn',
  retired: 'warn',
};

const qty = (i: StocktakeItem, n: number | null) => (n === null ? '–' : `${formatQuantity(n)}${i.kind === 'bulk' ? ` ${i.unit}` : ''}`);
const diff = (i: StocktakeItem) => Math.round(((i.countedQty ?? 0) - i.expectedQty) * 1000) / 1000;

interface Counting {
  item: StocktakeItem;
  value: string;
}

/** Eingabe für eine gezählte Menge prüfen: Zahl ≥ 0, deutsches Komma erlaubt. */
function parseCount(value: string): number | null {
  const n = Number(value.trim().replace(',', '.'));
  return value.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
}

export function StocktakePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { settings } = useScanner();
  const { data, error } = useApi<StocktakeDetail>(`/stocktakes/${id}`);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  const [last, setLast] = useState<{ tone: Tone; text: string } | null>(null);
  const [counting, setCounting] = useState<Counting | null>(null);
  const [closing, setClosing] = useState(false);
  const countingRef = useRef(counting);
  countingRef.current = counting;

  const running = data?.stocktake.status === 'open';
  const canEdit = staff && running;

  const signal = (tone: Tone) => {
    if (settings.beep) beep(tone === 'ok' ? 'ok' : 'error');
  };

  const saveCount = async (c: Counting): Promise<boolean> => {
    const n = parseCount(c.value);
    if (n === null) {
      toast('Bitte eine Menge ab 0 eintragen.', 'error');
      return false;
    }
    try {
      const item = await apiPut<StocktakeItem>(`/stocktakes/${id}/items/${c.item.id}`, { countedQty: n });
      setLast({ tone: item.state === 'difference' ? 'warn' : 'ok', text: `${item.ident} ${item.name}: ${qty(item, n)} gezählt${item.state === 'difference' ? ` (erwartet ${qty(item, item.expectedQty)})` : ''}.` });
      setCounting(null);
      return true;
    } catch (err) {
      toast(errorText(err), 'error');
      return false;
    }
  };

  const scan = async (body: { code: string } | { materialId: number }) => {
    // Neuer Scan während des Zählens: eingetragene Menge vorher speichern
    const pending = countingRef.current;
    if (pending) {
      if (parseCount(pending.value) !== null) await saveCount(pending);
      else setCounting(null);
    }
    try {
      const r = await apiPost<StocktakeScanResult>(`/stocktakes/${id}/scan`, body);
      const tone = TONE_FOR[r.result];
      signal(tone);
      setLast({ tone, text: r.message });
      if (r.result === 'count') setCounting({ item: r.item, value: r.item.countedQty === null ? '' : String(r.item.countedQty).replace('.', ',') });
    } catch (err) {
      signal('error');
      setLast({ tone: 'error', text: errorText(err) });
    }
  };

  useScanHandler((s) => void scan({ code: s.raw }), Boolean(canEdit));

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void scan({ code: code.trim() });
    setCode('');
  };

  const reset = async (item: StocktakeItem) => {
    try {
      await apiPut(`/stocktakes/${id}/items/${item.id}`, { countedQty: null });
      setLast({ tone: 'ok', text: `${item.ident} ${item.name}: Erfassung zurückgesetzt.` });
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const cancel = async () => {
    if (!data || !confirmDialog(`Inventur ${data.stocktake.number} abbrechen? Die bisherige Erfassung wird verworfen, am Bestand ändert sich nichts.`)) return;
    try {
      await apiPost(`/stocktakes/${id}/cancel`);
      toast(`Inventur ${data.stocktake.number} abgebrochen.`);
      navigate('/inventur');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const print = async () => {
    const r = await printPages(A4);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!data) return <div className="page"><p className="muted">Lädt …</p></div>;
  const { stocktake: st, items } = data;
  const s = st.summary;
  const progress = stocktakeProgress(st);
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 100;
  const deviations = DEVIATIONS.reduce((sum, state) => sum + s[state], 0);
  const countOf = (states: StocktakeItemState[] | null) => (states ? items.filter((i) => states.includes(i.state)).length : items.length);
  const active = FILTERS.find((f) => f.key === filter)!;
  const needle = search.trim().toLowerCase();
  const shown = items.filter(
    (i) => (!active.states || active.states.includes(i.state)) && (!needle || `${i.number} ${i.ident} ${i.name} ${i.issuedTo} ${i.locationName}`.toLowerCase().includes(needle)),
  );
  const pdfName = `Inventur_${st.number}.pdf`;

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/inventur" className="back-link">
            <Icon name="chevronLeft" size={16} /> Inventur
          </Link>
        }
        title={
          <>
            Inventur <span className="title-number">{st.number}</span>{' '}
            <span className={`badge ${STATUS_TONE[st.status]}`}>{running ? 'Läuft' : STOCKTAKE_STATUS_LABELS[st.status]}</span>
          </>
        }
        subtitle={
          <>
            {st.locationName || 'Alle Lagerorte'} · begonnen {formatDateTime(st.startedAt)} von {st.startedBy}
            {st.closedAt && ` · beendet ${formatDateTime(st.closedAt)} von ${st.closedBy}`}
          </>
        }
        actions={
          <>
            <button type="button" className="btn" onClick={() => void savePdf({ ...A4, defaultName: pdfName }).then((f) => f && toast(`Gespeichert: ${f}`))}>
              <Icon name="download" /> PDF
            </button>
            <button type="button" className="btn" onClick={() => void print()}>
              <Icon name="printer" /> {running ? 'Zählliste drucken' : 'Protokoll drucken'}
            </button>
            {canEdit && (
              <>
                <button type="button" className="btn btn-danger" onClick={() => void cancel()}>
                  Abbrechen
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setClosing(true)}>
                  <Icon name="check" /> Abschließen
                </button>
              </>
            )}
          </>
        }
      />

      <div className="stocktake-top">
        {canEdit && (
          <section className="card stocktake-scan">
            <div className="step-head">
              <h2>Erfassen</h2>
              <span className="scan-hint">
                <Icon name="scan" size={16} /> QR-Code scannen
              </span>
            </div>
            <form className="row" onSubmit={submitCode}>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Oder Nummer bzw. Code eintippen" aria-label="Nummer oder Code" />
              <button type="submit" className="btn" disabled={!code.trim()}>
                Erfassen
              </button>
            </form>
            {last ? (
              <p className={`scan-result scan-result-${last.tone}`} role="status">
                <Icon name={last.tone === 'ok' ? 'check' : 'alert'} size={18} />
                <span>{last.text}</span>
              </p>
            ) : (
              <p className="muted small">Alles im Lager scannen. Mengenartikel fragen nach der gezählten Menge.</p>
            )}
          </section>
        )}
        <section className="card stocktake-progress">
          <div className="row">
            <h2>{running ? 'Fortschritt' : 'Ergebnis'}</h2>
            <span className="muted small">
              {progress.done} von {progress.total} erfasst
            </span>
          </div>
          <div className="progress" aria-label={`${percent} % erfasst`}>
            <div style={{ width: `${percent}%` }} />
          </div>
          <dl className="stocktake-figures">
            <div>
              <dt>{running ? 'Noch offen' : 'Nicht erfasst'}</dt>
              <dd className={s.missing > 0 ? 'text-danger' : ''}>{s.open + s.missing + s.uncounted}</dd>
            </div>
            <div>
              <dt>Abweichungen</dt>
              <dd>{deviations}</dd>
            </div>
            <div>
              <dt>Ausgegeben</dt>
              <dd>{s.issued + s['issued-found']}</dd>
            </div>
          </dl>
          {st.result && <p className="info-box ok small">{st.result}</p>}
          {st.note && <p className="muted small pre">{st.note}</p>}
        </section>
      </div>

      <div className="toolbar">
        <div className="segmented">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className={f.key === filter ? 'active' : ''} onClick={() => setFilter(f.key)}>
              {f.label(running)} <span className="seg-count">{countOf(f.states)}</span>
            </button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" />
          <input type="search" placeholder="Nummer, Bezeichnung, Empfänger …" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Inventur durchsuchen" />
        </div>
      </div>

      <section className="card flush">
        {shown.length === 0 ? (
          <Empty title="Keine Einträge" text={needle ? 'Keine Treffer für die Suche.' : 'In dieser Ansicht gibt es nichts.'} />
        ) : (
          <table className="table stocktake-table">
            <thead>
              <tr>
                <th>Material</th>
                <th className="num">Erwartet</th>
                <th className="num">Gezählt</th>
                <th>Status</th>
                <th>Erfasst</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.materialId ? (
                      <Link to={`/material/${i.materialId}`} className="cell-main">
                        {i.name}
                      </Link>
                    ) : (
                      <span className="cell-main">{i.name}</span>
                    )}
                    <div className="cell-sub">
                      {i.ident}
                      {i.locationName && (!st.locationName || i.state === 'wrong-location') ? ` · ${i.locationName}` : ''}
                      {i.issuedTo ? ` · ausgegeben an ${i.issuedTo}` : ''}
                    </div>
                  </td>
                  <td className="num nowrap">{i.inScope ? qty(i, i.expectedQty) : '–'}</td>
                  <td className="num nowrap">
                    {i.kind === 'bulk' ? qty(i, i.countedQty) : i.countedQty !== null ? '✓' : '–'}
                    {i.state === 'difference' && (
                      <div className="cell-sub">
                        {diff(i) > 0 ? '+' : ''}
                        {formatQuantity(diff(i))}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${STATE_TONE[i.state]}`}>{STOCKTAKE_STATE_LABELS[i.state]}</span>
                  </td>
                  <td className="nowrap">
                    {i.scannedAt ? (
                      <>
                        {formatDateTime(i.scannedAt)}
                        <div className="cell-sub">{i.scannedBy}</div>
                      </>
                    ) : (
                      <span className="muted">–</span>
                    )}
                  </td>
                  {canEdit && (
                    <td className="row-actions">
                      {i.kind === 'bulk' && i.inScope && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setCounting({ item: i, value: i.countedQty === null ? '' : String(i.countedQty).replace('.', ',') })}
                        >
                          Zählen
                        </button>
                      )}
                      {i.kind === 'single' && i.inScope && !i.scannedAt && (
                        <button type="button" className="btn btn-sm" onClick={() => void scan({ materialId: i.materialId! })} disabled={!i.materialId}>
                          Erfassen
                        </button>
                      )}
                      {i.scannedAt && (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void reset(i)} title="Erfassung zurücksetzen">
                          Zurücksetzen
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {counting && <CountDialog counting={counting} onChange={setCounting} onSave={() => void saveCount(counting)} onClose={() => setCounting(null)} />}
      {closing && <CloseDialog detail={data} onClose={() => setClosing(false)} />}

      <PrintPortal>
        <StocktakeSheet detail={data} settings={meta.settings} />
      </PrintPortal>
    </div>
  );
}

function CountDialog({ counting, onChange, onSave, onClose }: { counting: Counting; onChange: (c: Counting) => void; onSave: () => void; onClose: () => void }) {
  const { item } = counting;
  return (
    <Modal
      title={`Zählen: ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" form="count-form" className="btn btn-primary" disabled={parseCount(counting.value) === null}>
            Übernehmen
          </button>
        </>
      }
    >
      <form
        id="count-form"
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <label className="field">
          <span>Gezählte Menge im Lager ({item.unit})</span>
          <input
            autoFocus
            inputMode="decimal"
            value={counting.value}
            onChange={(e) => onChange({ ...counting, value: e.target.value })}
            aria-label="Gezählte Menge"
          />
        </label>
        <p className="muted small">
          {item.ident} · laut MatBew {formatQuantity(item.expectedQty)} {item.unit} im Lager
          {item.issuedQty > 0 ? `, ${formatQuantity(item.issuedQty)} ${item.unit} ausgegeben (nicht mitzählen)` : ''}.
        </p>
      </form>
    </Modal>
  );
}

function CloseDialog({ detail, onClose }: { detail: StocktakeDetail; onClose: () => void }) {
  const toast = useToast();
  const { stocktake: st, items } = detail;
  const [applyQuantities, setApplyQuantities] = useState(true);
  const [applyLocations, setApplyLocations] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const openSingles = items.filter((i) => i.state === 'open' && i.kind === 'single').length;
  const openBulk = items.filter((i) => i.state === 'open' && i.kind === 'bulk').length;
  const differences = st.summary.difference;
  const wrong = st.summary['wrong-location'];

  const close = async () => {
    setBusy(true);
    try {
      await apiPost<StocktakeDetail>(`/stocktakes/${st.id}/close`, { applyQuantities, applyLocations, note });
      toast(`Inventur ${st.number} abgeschlossen.`);
      onClose();
    } catch (err) {
      toast(errorText(err), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Inventur ${st.number} abschließen`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Zurück
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void close()}>
            <Icon name="check" /> Inventur abschließen
          </button>
        </>
      }
    >
      <div className="form-stack">
        {openSingles > 0 && (
          <p className="warn-box small">
            <Icon name="alert" size={16} />
            <span>
              {openSingles} {openSingles === 1 ? 'Einzelstück wurde' : 'Einzelstücke wurden'} nicht gescannt und {openSingles === 1 ? 'wird' : 'werden'} als fehlend
              vermerkt.
            </span>
          </p>
        )}
        {openBulk > 0 && (
          <p className="warn-box small">
            <Icon name="alert" size={16} />
            <span>
              {openBulk} {openBulk === 1 ? 'Mengenartikel wurde' : 'Mengenartikel wurden'} nicht gezählt. Ihr Bestand bleibt unverändert.
            </span>
          </p>
        )}
        <label className="check">
          <input type="checkbox" checked={applyQuantities} disabled={differences === 0} onChange={(e) => setApplyQuantities(e.target.checked)} />
          <span>
            Gezählte Mengen als Bestand übernehmen
            <span className="muted small"> ({differences === 0 ? 'keine Abweichungen' : `${differences} ${differences === 1 ? 'Abweichung' : 'Abweichungen'}`})</span>
          </span>
        </label>
        {st.locationName && (
          <label className="check">
            <input type="checkbox" checked={applyLocations} disabled={wrong === 0} onChange={(e) => setApplyLocations(e.target.checked)} />
            <span>
              Falsch einsortiertes Material dem Lagerort „{st.locationName}“ zuordnen
              <span className="muted small"> ({wrong === 0 ? 'keines' : `${wrong} ${wrong === 1 ? 'Material' : 'Materialien'}`})</span>
            </span>
          </label>
        )}
        <label className="field">
          <span>Bemerkung zum Abschluss (optional)</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="muted small">Nach dem Abschluss bleibt das Ergebnis unverändert erhalten und lässt sich jederzeit als Protokoll drucken.</p>
      </div>
    </Modal>
  );
}
