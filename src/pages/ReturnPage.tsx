import { materialIdent } from '../../shared/materialInfo';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Issue, MaterialDetail, OpenLine, ScanLookup } from '../../shared/types';
import { Empty } from '../components/Badges';
import { AccessoryPicker, accessoryLabel } from '../components/AccessoryPicker';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { apiGet, apiPost, errorText } from '../lib/api';
import { formatDate, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan } from '../lib/session';
import { reservedTitle } from '../domain/reservations';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';

interface Entry {
  line: OpenLine;
  quantity: number;
  defect: boolean;
  note: string;
  /** Zurückgegebenes Zubehör je Zubehörart (Vorgabe: alles Offene). */
  accessories: Record<number, number>;
}

const open = (l: OpenLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;
const openAccessories = (l: OpenLine) => l.accessories.filter((a) => a.qty - a.returned > 0);
const newEntry = (line: OpenLine): Entry => ({
  line,
  quantity: open(line),
  defect: false,
  note: '',
  accessories: Object.fromEntries(openAccessories(line).map((a) => [a.typeId, a.qty - a.returned])),
});
const INSTANT_KEY = 'matbew-ruecknahme-sofort';

export function ReturnPage() {
  const staff = useCan('staff');
  const toast = useToast();
  const { settings } = useScanner();
  const [params] = useSearchParams();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [choice, setChoice] = useState<OpenLine[] | null>(null);
  // „Zur Rücknahme“ von „Offen je Empfänger“: Suche vorbelegt
  const [search, setSearch] = useState(() => params.get('suche') ?? '');
  const [found, setFound] = useState<OpenLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Issue[] | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [instant, setInstant] = useState(() => {
    try {
      return localStorage.getItem(INSTANT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const book = async (items: Entry[]) => {
    setBusy(true);
    try {
      const r = await apiPost<{ issues: Issue[]; returned: number }>('/returns', {
        items: items.map((e) => ({
          lineId: e.line.id,
          quantity: e.quantity,
          defect: e.defect,
          note: e.note,
          accessories: openAccessories(e.line).map((a) => ({ typeId: a.typeId, qty: e.accessories[a.typeId] ?? 0 })),
        })),
      });
      const booked = new Set(items.map((e) => e.line.id));
      setEntries((list) => list.filter((e) => !booked.has(e.line.id)));
      setResult(r.issues);
      toast(`${r.returned} Position${r.returned === 1 ? '' : 'en'} zurückgenommen.`);
      return true;
    } catch (err) {
      toast(errorText(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addLine = (line: OpenLine) => {
    if (entriesRef.current.some((e) => e.line.id === line.id)) {
      setLastError(`${line.sheetNumber || line.materialNumber} ist bereits in der Liste.`);
      if (settings.beep) beep('error');
      return;
    }
    setLastError(null);
    if (settings.beep) beep('ok');
    const entry = newEntry(line);
    if (instant) {
      void book([entry]);
      return;
    }
    const next = [...entriesRef.current, entry];
    entriesRef.current = next;
    setEntries(next);
  };

  const handleMaterial = async (materialId: number) => {
    const d = await apiGet<MaterialDetail>(`/materials/${materialId}`);
    if (d.openLines.length === 0) {
      if (settings.beep) beep('error');
      setLastError(`${materialIdent(d.material)} „${d.material.name}“ ist nicht ausgegeben.`);
      return;
    }
    // zurück und schon vorgemerkt: bereitlegen
    if (d.material.reservation) toast(`${materialIdent(d.material)} ist vorgemerkt – bitte bereitlegen. ${reservedTitle(d.material.reservation)}`, 'info');
    const notListed = d.openLines.filter((l) => !entriesRef.current.some((e) => e.line.id === l.id));
    if (d.openLines.length === 1 || notListed.length === 1) addLine(notListed[0] ?? d.openLines[0]!);
    else setChoice(notListed);
  };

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

  useEffect(() => {
    const id = params.get('material');
    if (id) void handleMaterial(Number(id)).catch(() => undefined);
    // nur beim Öffnen
  }, []); // eslint-disable-line

  useScanHandler(async (scan) => {
    setResult(null);
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') await handleMaterial(r.material.id);
      else {
        if (settings.beep) beep('error');
        setLastError(`Unbekannter Code: ${scan.raw}`);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });

  if (!staff) return <div className="page"><p className="error-box">Für die Rücknahme fehlt die Berechtigung.</p></div>;
  const today = todayIso();
  const withAcc = entries.some((e) => openAccessories(e.line).length > 0);
  const missingAcc = entries.flatMap((e) =>
    e.quantity >= open(e.line)
      ? openAccessories(e.line)
          .map((a) => ({ short: a.short, qty: a.qty - a.returned - (e.accessories[a.typeId] ?? 0) }))
          .filter((a) => a.qty > 0)
      : [],
  );

  return (
    <div className="page">
      <PageHeader
        title="Rücknahme"
        subtitle="Zurückgegebenes Material scannen – oder nach Empfänger bzw. Ausgabeliste suchen und offene Teile zurückbuchen."
        actions={
          <label className="check">
            <input
              type="checkbox"
              checked={instant}
              onChange={(e) => {
                setInstant(e.target.checked);
                try {
                  localStorage.setItem(INSTANT_KEY, e.target.checked ? '1' : '0');
                } catch {
                  // ignorieren
                }
              }}
            />
            <span>Beim Scannen sofort zurückbuchen</span>
          </label>
        }
      />
      <div className="issue-grid">
        <section className="card">
          <div className="step-head">
            <h2>Zurückgegeben</h2>
            <span className="scan-hint">
              <Icon name="scan" size={16} /> QR-Code scannen
            </span>
          </div>
          {lastError && <p className="error-box small">{lastError}</p>}
          {result && result.length > 0 && entries.length === 0 && (
            <div className="info-box ok">
              <Icon name="check" />
              <div>
                {result.map((i) => (
                  <div key={i.id}>
                    <Link to={`/ausgaben/${i.id}`}>{i.number}</Link>{i.recipients ? ` (${i.recipients})` : ''}: {i.closedAt ? 'vollständig zurückgegeben' : 'noch Teile offen'}
                  </div>
                ))}
              </div>
            </div>
          )}
          {entries.length === 0 ? (
            <Empty title="Noch nichts gescannt" text={instant ? 'Jeder Scan wird sofort zurückgebucht.' : 'Gescanntes Material erscheint hier und wird gemeinsam zurückgebucht.'} />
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
                      {open(e.line) !== 1 || e.line.bulk ? (
                        <span className="qty">
                          <input
                            type="number"
                            min={0.001}
                            step="any"
                            max={open(e.line)}
                            value={e.quantity}
                            onChange={(ev) => {
                              const q = Math.min(open(e.line), Math.max(0, Number(ev.target.value)));
                              setEntries((list) => list.map((x) => (x.line.id === e.line.id ? { ...x, quantity: q } : x)));
                            }}
                          />
                          <small>von {formatQuantity(open(e.line))}</small>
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
                            onChange={(typeId, qty) =>
                              setEntries((list) => list.map((x) => (x.line.id === e.line.id ? { ...x, accessories: { ...x.accessories, [typeId]: qty } } : x)))
                            }
                          />
                        ) : (
                          <span className="muted">–</span>
                        )}
                      </td>
                    )}
                    <td>
                      <label className="check small">
                        <input
                          type="checkbox"
                          checked={e.defect}
                          onChange={(ev) => setEntries((list) => list.map((x) => (x.line.id === e.line.id ? { ...x, defect: ev.target.checked } : x)))}
                        />
                        <span>Mangel</span>
                      </label>
                      {e.defect && (
                        <input
                          className="small-input"
                          placeholder="Mangel beschreiben (kommt in den Kommentar)"
                          value={e.note}
                          onChange={(ev) => setEntries((list) => list.map((x) => (x.line.id === e.line.id ? { ...x, note: ev.target.value } : x)))}
                        />
                      )}
                    </td>
                    <td className="right">
                      <button type="button" className="icon-btn" onClick={() => setEntries((list) => list.filter((x) => x.line.id !== e.line.id))} aria-label="Entfernen">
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
          {entries.length > 0 && (
            <div className="issue-submit">
              <div className="muted small">{entries.length} Position(en)</div>
              <button type="button" className="btn btn-primary btn-lg" disabled={busy || entries.some((e) => !(e.quantity > 0))} onClick={() => void book(entries)}>
                <Icon name="check" /> Rücknahme buchen
              </button>
            </div>
          )}
        </section>

        <section className="card">
          <div className="step-head">
            <h2>Offene Ausgaben suchen</h2>
          </div>
          <div className="search-box wide">
            <Icon name="search" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Empfänger, Ausgabeliste (A-…) oder Material"
              aria-label="Offene Ausgaben suchen"
            />
          </div>
          {found === null ? (
            <p className="muted small">Zum Beispiel den Namen des Empfängers oder die Nummer der Ausgabeliste eingeben.</p>
          ) : found.length === 0 ? (
            <Empty title="Nichts offen" text="Zu dieser Suche ist kein Material ausgegeben." />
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
                          {l.issueNumber} · {formatQuantity(open(l))} {l.unit}
                          {openAccessories(l).length > 0 && <> + {accessoryLabel(openAccessories(l).map((x) => ({ short: x.short, qty: x.qty - x.returned })))}</>} · seit {relativeDays(l.issuedAt)}
                          {l.dueAt ? ` · bis ${formatDate(l.dueAt)}` : ''}
                        </span>
                      </div>
                      <button type="button" className="btn btn-sm" disabled={listed} onClick={() => addLine(l)}>
                        {listed ? 'In Liste' : 'Zurück'}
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
                    const add = found.slice(0, 100).filter((l) => !entriesRef.current.some((e) => e.line.id === l.id));
                    setEntries((list) => [...list, ...add.map(newEntry)]);
                  }}
                >
                  Alle Treffer in die Liste übernehmen
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {choice && (
        <Modal title="Von wem wird zurückgegeben?" onClose={() => setChoice(null)}>
          <div className="choice-list">
            {choice.map((l) => (
              <button
                key={l.id}
                type="button"
                className="choice"
                onClick={() => {
                  setChoice(null);
                  addLine(l);
                }}
              >
                <Icon name="user" />
                <span>
                  <strong>{l.recipient || 'ohne Empfänger'}</strong>
                  <small>
                    {l.issueKind === 'loan' ? 'Leihe ' : ''}
                    {l.issueNumber} · {formatQuantity(open(l))} {l.unit} offen
                    {openAccessories(l).length > 0 && <> + {accessoryLabel(openAccessories(l).map((x) => ({ short: x.short, qty: x.qty - x.returned })))}</>} · seit {formatDate(l.issuedAt.slice(0, 10))}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
