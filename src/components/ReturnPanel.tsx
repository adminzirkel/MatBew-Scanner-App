/**
 * Rücknahme auf der Seite „Ausgabe & Rücknahme“: ausgegebenes Material, das gescannt oder über die Suche
 * gewählt wurde, mit Menge, zurückgegebenem Zubehör und Mangel. Gebucht wird über `POST /returns`.
 */
import { materialIdent } from '../../shared/materialInfo';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Issue, MaterialDetail, OpenLine } from '../../shared/types';
import { reservedTitle } from '../domain/reservations';
import { beep, useScanner } from '../hooks/useScanner';
import { apiGet, apiPost, errorText } from '../lib/api';
import { formatDate, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { AccessoryPicker, accessoryLabel } from './AccessoryPicker';
import { Icon } from './Icons';
import { Modal } from './Modal';
import { useToast } from './Toast';

export interface ReturnEntry {
  line: OpenLine;
  quantity: number;
  defect: boolean;
  note: string;
  /** Zurückgegebenes Zubehör je Zubehörart (Vorgabe: alles Offene). */
  accessories: Record<number, number>;
}

export const openQty = (l: OpenLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;
const openAccessories = (l: OpenLine) => l.accessories.filter((a) => a.qty - a.returned > 0);
const newEntry = (line: OpenLine): ReturnEntry => ({
  line,
  quantity: openQty(line),
  defect: false,
  note: '',
  accessories: Object.fromEntries(openAccessories(line).map((a) => [a.typeId, a.qty - a.returned])),
});
const INSTANT_KEY = 'matbew-ruecknahme-sofort';

export interface ReturnResult {
  issues: Issue[];
  returned: number;
}

/** Zustand der Rücknahme (Liste, Auswahl „Von wem?“, Ergebnis der letzten Buchung). */
export function useReturns() {
  const toast = useToast();
  const { settings } = useScanner();
  const [entries, setEntries] = useState<ReturnEntry[]>([]);
  const [choice, setChoice] = useState<OpenLine[] | null>(null);
  const [result, setResult] = useState<Issue[] | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [instant, setInstantState] = useState(() => {
    try {
      return localStorage.getItem(INSTANT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const ref = useRef(entries);
  ref.current = entries;

  const update = (next: ReturnEntry[]) => {
    ref.current = next;
    setEntries(next);
  };

  const setInstant = (on: boolean) => {
    setInstantState(on);
    try {
      localStorage.setItem(INSTANT_KEY, on ? '1' : '0');
    } catch {
      // ignorieren
    }
  };

  /** Bucht die Rücknahme. Ergebnis null = fehlgeschlagen (Meldung wurde angezeigt). */
  const book = async (items: ReturnEntry[] = ref.current): Promise<ReturnResult | null> => {
    if (!items.length) return { issues: [], returned: 0 };
    setBusy(true);
    try {
      const r = await apiPost<ReturnResult>('/returns', {
        items: items.map((e) => ({
          lineId: e.line.id,
          quantity: e.quantity,
          defect: e.defect,
          note: e.note,
          accessories: openAccessories(e.line).map((a) => ({ typeId: a.typeId, qty: e.accessories[a.typeId] ?? 0 })),
        })),
      });
      const booked = new Set(items.map((e) => e.line.id));
      update(ref.current.filter((e) => !booked.has(e.line.id)));
      setResult(r.issues);
      toast(`${r.returned} Position${r.returned === 1 ? '' : 'en'} zurückgenommen.`);
      return r;
    } catch (err) {
      toast(errorText(err), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const addLine = (line: OpenLine, silent = false) => {
    if (ref.current.some((e) => e.line.id === line.id)) {
      setLastError(`${line.sheetNumber || line.materialNumber} ist bereits in der Rücknahme.`);
      if (settings.beep && !silent) beep('error');
      return;
    }
    setLastError(null);
    setResult(null);
    if (settings.beep && !silent) beep('ok');
    const entry = newEntry(line);
    if (instant) {
      void book([entry]);
      return;
    }
    update([...ref.current, entry]);
  };

  /** Ausgegebenes Material zurücknehmen: offene Zeile wählen (bei mehreren: „Von wem?“). */
  const addMaterial = async (materialId: number, silent = false) => {
    const d = await apiGet<MaterialDetail>(`/materials/${materialId}`);
    if (d.openLines.length === 0) {
      if (settings.beep && !silent) beep('error');
      setLastError(`${materialIdent(d.material)} „${d.material.name}“ ist nicht ausgegeben.`);
      return;
    }
    // zurück und schon vorgemerkt: bereitlegen
    if (d.material.reservation) toast(`${materialIdent(d.material)} ist vorgemerkt – bitte bereitlegen. ${reservedTitle(d.material.reservation)}`, 'info');
    const notListed = d.openLines.filter((l) => !ref.current.some((e) => e.line.id === l.id));
    if (d.openLines.length === 1 || notListed.length <= 1) addLine(notListed[0] ?? d.openLines[0]!, silent);
    else setChoice(notListed);
  };

  const has = (materialId: number) => ref.current.some((e) => e.line.materialId === materialId);
  /** Menge, die von diesem Material gerade zurückgenommen wird (steht danach wieder zur Verfügung). */
  const returningQty = (materialId: number) => ref.current.filter((e) => e.line.materialId === materialId).reduce((s, e) => s + e.quantity, 0);
  const valid = entries.every((e) => e.quantity > 0);

  return { entries, update, ref, choice, setChoice, result, setResult, lastError, setLastError, busy, instant, setInstant, book, addLine, addMaterial, has, returningQty, valid };
}

export type Returns = ReturnType<typeof useReturns>;

/** Rücknahme-Bereich mit Tabelle, Suche nach offenen Ausgaben und Auswahl „Von wem?“. */
export function ReturnPanel({ returns, initialSearch = '', allowInstant = true }: { returns: Returns; initialSearch?: string; allowInstant?: boolean }) {
  const toast = useToast();
  const { entries, update, result } = returns;
  const [search, setSearch] = useState(initialSearch);
  const [found, setFound] = useState<OpenLine[] | null>(null);
  const today = todayIso();

  // offene Zeilen nach Empfänger, Listennummer oder Material suchen
  useEffect(() => {
    const q = search.trim();
    if (!q) return setFound(null);
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<OpenLine[]>(`/open-lines?search=${encodeURIComponent(q)}`)
        .then((r) => !cancelled && setFound(r))
        .catch((err) => !cancelled && toast(errorText(err), 'error'));
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search, result]); // eslint-disable-line

  const patch = (lineId: number, p: Partial<ReturnEntry>) => update(returns.ref.current.map((x) => (x.line.id === lineId ? { ...x, ...p } : x)));
  const withAcc = entries.some((e) => openAccessories(e.line).length > 0);
  const missingAcc = entries.flatMap((e) =>
    e.quantity >= openQty(e.line)
      ? openAccessories(e.line)
          .map((a) => ({ short: a.short, qty: a.qty - a.returned - (e.accessories[a.typeId] ?? 0) }))
          .filter((a) => a.qty > 0)
      : [],
  );
  const instant = allowInstant && returns.instant;

  return (
    <section className="card return-card" aria-label="Rücknahme">
      <div className="step-head">
        <h2>
          <Icon name="return" size={18} /> Rücknahme
        </h2>
        {allowInstant && (
          <label className="check small">
            <input type="checkbox" checked={returns.instant} onChange={(e) => returns.setInstant(e.target.checked)} />
            <span>Beim Scannen sofort zurückbuchen</span>
          </label>
        )}
      </div>
      {returns.lastError && <p className="error-box small">{returns.lastError}</p>}
      {result && result.length > 0 && entries.length === 0 && (
        <div className="info-box ok">
          <Icon name="check" />
          <div>
            {result.map((i) => (
              <div key={i.id}>
                <Link to={`/ausgaben/${i.id}`}>{i.number}</Link>
                {i.recipients ? ` (${i.recipients})` : ''}: {i.closedAt ? 'vollständig zurückgegeben' : 'noch Teile offen'}
              </div>
            ))}
          </div>
        </div>
      )}
      {entries.length === 0 ? (
        <p className="muted small return-hint">
          {instant ? 'Ausgegebenes Material scannen – jeder Scan wird sofort zurückgebucht.' : 'Ausgegebenes Material scannen – es erscheint hier und wird mit „Buchen“ zurückgenommen.'} Ohne Scan:
          offene Ausgaben unten suchen.
        </p>
      ) : (
        <table className="table cart">
          <thead>
            <tr>
              <th>Material</th>
              <th>Von</th>
              <th className="num">Menge</th>
              {withAcc && <th>Zubehör zurück</th>}
              <th>Zustand</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {entries.map((e, index) => (
              <tr key={e.line.id}>
                <td>
                  <div className="cell-main">{e.line.sheetName || e.line.materialName}</div>
                  <div className="cell-sub">{e.line.sheetNumber || e.line.materialNumber}</div>
                </td>
                <td>
                  <div className="cell-main">{e.line.recipient || '–'}</div>
                  <div className="cell-sub">
                    {e.line.issueKind === 'loan' && <span className="badge badge-loan">Leihe</span>}
                    {e.line.issueNumber}
                    {e.line.dueAt && e.line.dueAt < today ? <span className="badge badge-danger">überfällig</span> : ''}
                  </div>
                </td>
                <td className="num">
                  {openQty(e.line) !== 1 || e.line.bulk ? (
                    <span className="qty">
                      <input
                        type="number"
                        min={0.001}
                        step="any"
                        max={openQty(e.line)}
                        value={e.quantity}
                        aria-label={`Menge zurück Zeile ${index + 1}`}
                        onChange={(ev) => patch(e.line.id, { quantity: Math.min(openQty(e.line), Math.max(0, Number(ev.target.value))) })}
                      />
                      <small>von {formatQuantity(openQty(e.line))}</small>
                    </span>
                  ) : (
                    '1'
                  )}
                </td>
                {withAcc && (
                  <td>
                    {openAccessories(e.line).length ? (
                      <AccessoryPicker
                        options={openAccessories(e.line).map((a) => ({ typeId: a.typeId, short: a.short, name: a.name, max: a.qty - a.returned }))}
                        value={e.accessories}
                        label={`zurück Zeile ${index + 1}`}
                        onChange={(typeId, qty) => patch(e.line.id, { accessories: { ...e.accessories, [typeId]: qty } })}
                      />
                    ) : (
                      <span className="muted">–</span>
                    )}
                  </td>
                )}
                <td>
                  <label className="check small">
                    <input type="checkbox" checked={e.defect} onChange={(ev) => patch(e.line.id, { defect: ev.target.checked })} />
                    <span>Mangel</span>
                  </label>
                  {e.defect && (
                    <input
                      className="small-input"
                      placeholder="Mangel beschreiben (kommt in den Kommentar)"
                      value={e.note}
                      onChange={(ev) => patch(e.line.id, { note: ev.target.value })}
                    />
                  )}
                </td>
                <td className="right">
                  <button type="button" className="icon-btn" onClick={() => update(returns.ref.current.filter((x) => x.line.id !== e.line.id))} aria-label="Aus der Rücknahme entfernen">
                    <Icon name="x" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {missingAcc.length > 0 && (
        <p className="warn-box small">Fehlt: {accessoryLabel(missingAcc)}. Das fehlende Zubehör wird am Gerät abgezogen und im Kommentar des Materials vermerkt.</p>
      )}

      <div className="return-search">
        <div className="search-box wide">
          <Icon name="search" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Offene Ausgaben suchen: Empfänger, Ausgabeliste (A-…) oder Material"
            aria-label="Offene Ausgaben suchen"
          />
        </div>
        {found !== null &&
          (found.length === 0 ? (
            <p className="muted small">Zu dieser Suche ist kein Material ausgegeben.</p>
          ) : (
            <>
              <ul className="mini-list">
                {found.slice(0, 100).map((l) => {
                  const listed = entries.some((e) => e.line.id === l.id);
                  return (
                    <li key={l.id} className="with-action">
                      <div>
                        <strong>{l.sheetName || l.materialName}</strong>
                        <span>
                          {l.recipient || 'ohne Empfänger'} · {l.issueKind === 'loan' ? 'Leihe ' : ''}
                          {l.issueNumber} · {formatQuantity(openQty(l))} {l.unit}
                          {openAccessories(l).length > 0 && <> + {accessoryLabel(openAccessories(l).map((x) => ({ short: x.short, qty: x.qty - x.returned })))}</>} · seit{' '}
                          {relativeDays(l.issuedAt)}
                          {l.dueAt ? ` · bis ${formatDate(l.dueAt)}` : ''}
                        </span>
                      </div>
                      <button type="button" className="btn btn-sm" disabled={listed} onClick={() => returns.addLine(l, true)}>
                        {listed ? 'In Rücknahme' : 'Zurück'}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {found.length > 100 && <p className="muted small">Weitere {found.length - 100} Treffer – bitte die Suche genauer fassen.</p>}
              {!instant && (
                <button
                  type="button"
                  className="btn btn-block"
                  onClick={() => {
                    const add = found.slice(0, 100).filter((l) => !returns.ref.current.some((e) => e.line.id === l.id));
                    update([...returns.ref.current, ...add.map(newEntry)]);
                  }}
                >
                  Alle Treffer in die Rücknahme übernehmen
                </button>
              )}
            </>
          ))}
      </div>

      {returns.choice && (
        <Modal title="Von wem wird zurückgegeben?" onClose={() => returns.setChoice(null)}>
          <div className="choice-list">
            {returns.choice.map((l) => (
              <button
                key={l.id}
                type="button"
                className="choice"
                onClick={() => {
                  returns.setChoice(null);
                  returns.addLine(l, true);
                }}
              >
                <Icon name="user" />
                <span>
                  <strong>{l.recipient || 'ohne Empfänger'}</strong>
                  <small>
                    {l.issueKind === 'loan' ? 'Leihe ' : ''}
                    {l.issueNumber} · {formatQuantity(openQty(l))} {l.unit} offen
                    {openAccessories(l).length > 0 && <> + {accessoryLabel(openAccessories(l).map((x) => ({ short: x.short, qty: x.qty - x.returned })))}</>} · seit{' '}
                    {formatDate(l.issuedAt.slice(0, 10))}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </section>
  );
}
