/**
 * Werkstatt per Scan: Abgabe (Geräte scannen, Übergabebeleg fotografieren oder als Datei wählen)
 * und Rückkehr (Geräte scannen, instand gesetzt oder nicht instandsetzbar).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { materialIdent } from '../../shared/materialInfo';
import type { Material, MaterialDetail, ScanLookup, WorkshopItem, WorkshopOrder } from '../../shared/types';
import { Empty } from '../components/Badges';
import { DocumentPicker } from '../components/Documents';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { useToast } from '../components/Toast';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiGet, apiPost, errorText, useApi } from '../lib/api';
import type { PendingDocument } from '../lib/documents';
import { formatDate } from '../lib/format';

type Tone = 'ok' | 'warn' | 'error';

/** Rückmeldung nach einem Scan (Ton und Text). */
function useFeedback() {
  const { settings } = useScanner();
  const [last, setLast] = useState<{ tone: Tone; text: string } | null>(null);
  const say = (tone: Tone, text: string) => {
    if (settings.beep) beep(tone === 'ok' ? 'ok' : 'error');
    setLast({ tone, text });
  };
  return { last, say };
}

function Feedback({ last, hint }: { last: { tone: Tone; text: string } | null; hint: string }) {
  return last ? (
    <p className={`scan-result scan-result-${last.tone}`} role="status">
      <Icon name={last.tone === 'ok' ? 'check' : 'alert'} size={18} />
      <span>{last.text}</span>
    </p>
  ) : (
    <p className="muted small">{hint}</p>
  );
}

/** Werkstatt-Eintrag eines Geräts; null, wenn es nicht in der Werkstatt ist. */
async function findOpenItem(materialId: number): Promise<WorkshopItem | null> {
  try {
    return await apiGet<WorkshopItem>(`/workshop/open-item?materialId=${materialId}`);
  } catch (err) {
    if ((err as { status?: number }).status === 404) return null;
    throw err;
  }
}

async function lookup(raw: string): Promise<Material> {
  const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(raw)}`);
  if (r.kind !== 'material') throw new Error(`Unbekannter Code: ${raw}`);
  return r.material;
}

interface SendRow {
  material: Material;
  defect: string;
}

export function WorkshopSendPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { last, say } = useFeedback();
  const addTo = params.get('auftrag');
  const { data: target } = useApi<WorkshopOrder>(addTo ? `/workshop/orders/${addTo}` : null);
  const { data: workshops } = useApi<string[]>('/workshop/workshops');
  const [rows, setRows] = useState<SendRow[]>([]);
  const [workshop, setWorkshop] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [note, setNote] = useState('');
  const [docs, setDocs] = useState<PendingDocument[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const add = async (m: Material) => {
    const who = `${materialIdent(m)} „${m.name}“`;
    if (rowsRef.current.some((r) => r.material.id === m.id)) return say('warn', `${who} ist schon in der Liste.`);
    if (m.status === 'retired') return say('error', `${who} ist ausgemustert.`);
    if (m.issuedQty > 0) return say('error', `${who} ist ausgegeben – bitte zuerst zurücknehmen.`);
    const open = await findOpenItem(m.id);
    if (open) return say('error', `${who} ist bereits in der Werkstatt (${open.orderNumber}).`);
    // bei Instandsetzung steht der Mangel meist schon im Kommentar
    const defect = m.status === 'repair' ? (m.notes.trim().split('\n').pop() ?? '').slice(0, 500) : '';
    const next = [...rowsRef.current, { material: m, defect }];
    rowsRef.current = next;
    setRows(next);
    say('ok', `${who} hinzugefügt.`);
  };

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      say('error', errorText(err));
    }
  };

  useScanHandler((s) => void run(async () => add(await lookup(s.raw))));

  // von der Materialseite: Gerät schon eingetragen
  useEffect(() => {
    const id = params.get('material');
    if (id) void run(async () => add((await apiGet<MaterialDetail>(`/materials/${id}`)).material));
  }, []); // eslint-disable-line

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void run(async () => add(await lookup(code.trim())));
    setCode('');
  };

  const submit = async () => {
    setBusy(true);
    try {
      const items = rows.map((r) => ({ materialId: r.material.id, defect: r.defect }));
      const order = addTo
        ? await apiPost<WorkshopOrder>(`/workshop/orders/${addTo}/items`, { items })
        : await apiPost<WorkshopOrder>('/workshop/orders', { workshop, orderNumber, note, items, documents: docs });
      if (addTo) for (const d of docs) await apiPost(`/workshop/orders/${addTo}/documents`, { ...d, kind: 'handover' });
      toast(`${order.number}: ${rows.length} ${rows.length === 1 ? 'Gerät' : 'Geräte'} an die Werkstatt übergeben.`);
      navigate(`/werkstatt/${order.id}`);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to={addTo ? `/werkstatt/${addTo}` : '/werkstatt'} className="back-link">
            <Icon name="chevronLeft" size={16} /> {addTo ? (target?.number ?? 'Auftrag') : 'Werkstatt'}
          </Link>
        }
        title={addTo ? `Weitere Geräte zu ${target?.number ?? '…'}` : 'An Werkstatt abgeben'}
        subtitle="Geräte scannen – sie stehen danach auf „Instandsetzung“. Den Übergabebeleg der Werkstatt fotografieren oder als Datei hinterlegen."
      />
      <div className="issue-grid">
        <section className="card">
          <div className="step-head">
            <h2>1. Geräte scannen</h2>
            <span className="scan-hint">
              <Icon name="scan" size={16} /> QR-Code scannen
            </span>
          </div>
          <form className="row" onSubmit={submitCode}>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Oder Seriennummer bzw. Code eintippen" aria-label="Seriennummer oder Code" />
            <button type="submit" className="btn" disabled={!code.trim()}>
              Hinzufügen
            </button>
          </form>
          <MaterialSearch placeholder="Gerät suchen" onPick={(m) => void run(() => add(m))} />
          <Feedback last={last} hint="Alle Geräte scannen, die zur Werkstatt gehen." />
          {rows.length === 0 ? (
            <Empty title="Noch keine Geräte" text="Gescannte Geräte erscheinen hier." />
          ) : (
            <table className="table compact">
              <thead>
                <tr>
                  <th>SN / VersNr</th>
                  <th>Bezeichnung</th>
                  <th>Mangel</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, n) => (
                  <tr key={r.material.id}>
                    <td className="mono nowrap">{materialIdent(r.material)}</td>
                    <td>{r.material.name}</td>
                    <td>
                      <input
                        value={r.defect}
                        maxLength={500}
                        placeholder="z. B. Display dunkel"
                        aria-label={`Mangel ${materialIdent(r.material)}`}
                        onChange={(e) => setRows((list) => list.map((x, i) => (i === n ? { ...x, defect: e.target.value } : x)))}
                      />
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setRows((list) => list.filter((_, i) => i !== n))}
                        aria-label={`${materialIdent(r.material)} entfernen`}
                        title="Entfernen"
                      >
                        <Icon name="x" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card">
          <div className="step-head">
            <h2>2. Werkstatt und Übergabebeleg</h2>
          </div>
          {addTo ? (
            <p className="small muted">
              Auftrag {target?.number} · {target?.workshop || 'Werkstatt ohne Angabe'}
              {target?.orderNumber ? ` · Auftrag ${target.orderNumber}` : ''}
            </p>
          ) : (
            <div className="form-grid">
              <label className="field">
                <span>Werkstatt</span>
                <input value={workshop} onChange={(e) => setWorkshop(e.target.value)} list="workshops" maxLength={200} placeholder="z. B. Instandsetzung Nord" />
                <datalist id="workshops">
                  {(workshops ?? []).map((w) => (
                    <option key={w} value={w} />
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span>Auftragsnummer der Werkstatt</span>
                <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} maxLength={100} placeholder="optional" />
              </label>
              <label className="field wide">
                <span>Bemerkung</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="optional" />
              </label>
            </div>
          )}
          <DocumentPicker value={docs} onChange={setDocs} />
          <div className="issue-submit">
            <div className="muted small">
              {rows.length} {rows.length === 1 ? 'Gerät' : 'Geräte'} · {docs.length} {docs.length === 1 ? 'Beleg' : 'Belege'}
            </div>
            <button type="button" className="btn btn-primary btn-lg" disabled={busy || rows.length === 0} onClick={() => void submit()}>
              <Icon name="wrench" /> An Werkstatt übergeben
            </button>
          </div>
          {docs.length === 0 && rows.length > 0 && <p className="hint small">Ohne Beleg möglich – er lässt sich später am Auftrag hinzufügen.</p>}
        </section>
      </div>
    </div>
  );
}

interface ReturnRow {
  item: WorkshopItem;
  outcome: 'repaired' | 'retired';
  note: string;
}

export function WorkshopReturnPage() {
  const [params] = useSearchParams();
  const toast = useToast();
  const { last, say } = useFeedback();
  const orderId = params.get('auftrag');
  const { data: openOrders } = useApi<WorkshopOrder[]>('/workshop/orders?status=open');
  const [rows, setRows] = useState<ReturnRow[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const openItems = (openOrders ?? []).flatMap((o) => o.items.filter((i) => !i.returnedAt));

  const addItem = (item: WorkshopItem, quiet = false) => {
    if (rowsRef.current.some((r) => r.item.id === item.id)) {
      if (!quiet) say('warn', `${item.materialIdent} ist schon in der Liste.`);
      return;
    }
    const next = [...rowsRef.current, { item, outcome: 'repaired' as const, note: '' }];
    rowsRef.current = next;
    setRows(next);
    if (!quiet) say('ok', `${item.materialIdent} „${item.materialName}“ aus ${item.orderNumber}.`);
  };

  const byMaterial = async (m: Material) => {
    const item = await findOpenItem(m.id);
    if (!item) return say('error', `${materialIdent(m)} „${m.name}“ ist nicht in der Werkstatt.`);
    addItem(item);
  };

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      say('error', errorText(err));
    }
  };

  useScanHandler((s) => void run(async () => byMaterial(await lookup(s.raw))));

  // vom Auftrag aus: alle offenen Geräte dieses Auftrags vorbelegen
  const prefilled = useRef(false);
  useEffect(() => {
    if (!orderId || prefilled.current || !openOrders) return;
    prefilled.current = true;
    openOrders.find((o) => String(o.id) === orderId)?.items.filter((i) => !i.returnedAt).forEach((i) => addItem(i, true));
  }, [openOrders]); // eslint-disable-line

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void run(async () => byMaterial(await lookup(code.trim())));
    setCode('');
  };

  const submit = async () => {
    setBusy(true);
    try {
      await apiPost('/workshop/returns', { items: rows.map((r) => ({ itemId: r.item.id, outcome: r.outcome, note: r.note })) });
      const retired = rows.filter((r) => r.outcome === 'retired').length;
      toast(`${rows.length} ${rows.length === 1 ? 'Gerät' : 'Geräte'} aus der Werkstatt zurück${retired ? `, ${retired} ausgemustert` : ''}.`);
      setRows([]);
      say('ok', 'Rückkehr gebucht.');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const listed = new Set(rows.map((r) => r.item.id));
  return (
    <div className="page">
      <PageHeader
        back={
          <Link to={orderId ? `/werkstatt/${orderId}` : '/werkstatt'} className="back-link">
            <Icon name="chevronLeft" size={16} /> Werkstatt
          </Link>
        }
        title="Rückkehr aus der Werkstatt"
        subtitle="Zurückgekommene Geräte scannen. Instand gesetzte sind danach wieder verfügbar, nicht instandsetzbare werden ausgemustert."
      />
      <div className="issue-grid">
        <section className="card">
          <div className="step-head">
            <h2>Zurückgekommene Geräte</h2>
            <span className="scan-hint">
              <Icon name="scan" size={16} /> QR-Code scannen
            </span>
          </div>
          <form className="row" onSubmit={submitCode}>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Oder Seriennummer bzw. Code eintippen" aria-label="Seriennummer oder Code" />
            <button type="submit" className="btn" disabled={!code.trim()}>
              Hinzufügen
            </button>
          </form>
          <Feedback last={last} hint="Jedes zurückgekommene Gerät scannen." />
          {rows.length === 0 ? (
            <Empty title="Noch keine Geräte" text="Gescannte Geräte erscheinen hier." />
          ) : (
            <table className="table compact">
              <thead>
                <tr>
                  <th>SN / VersNr</th>
                  <th>Bezeichnung</th>
                  <th>Ergebnis</th>
                  <th>Bemerkung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, n) => (
                  <tr key={r.item.id}>
                    <td className="mono nowrap">
                      {r.item.materialIdent}
                      <div className="cell-sub">{r.item.orderNumber}</div>
                    </td>
                    <td>
                      {r.item.materialName}
                      {r.item.defect && <div className="cell-sub">Mangel: {r.item.defect}</div>}
                    </td>
                    <td>
                      <select
                        className="select-sm"
                        value={r.outcome}
                        aria-label={`Ergebnis ${r.item.materialIdent}`}
                        onChange={(e) => setRows((list) => list.map((x, i) => (i === n ? { ...x, outcome: e.target.value as ReturnRow['outcome'] } : x)))}
                      >
                        <option value="repaired">Instand gesetzt</option>
                        <option value="retired">Nicht instandsetzbar</option>
                      </select>
                    </td>
                    <td>
                      <input
                        value={r.note}
                        maxLength={500}
                        placeholder="optional"
                        aria-label={`Bemerkung ${r.item.materialIdent}`}
                        onChange={(e) => setRows((list) => list.map((x, i) => (i === n ? { ...x, note: e.target.value } : x)))}
                      />
                    </td>
                    <td className="right">
                      <button type="button" className="icon-btn" onClick={() => setRows((list) => list.filter((_, i) => i !== n))} aria-label={`${r.item.materialIdent} entfernen`}>
                        <Icon name="x" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows.length > 0 && (
            <div className="issue-submit">
              <div className="muted small">
                {rows.length} {rows.length === 1 ? 'Gerät' : 'Geräte'}
              </div>
              <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void submit()}>
                <Icon name="check" /> Rückkehr buchen
              </button>
            </div>
          )}
          <p className="hint small">Rückgabebelege oder Berichte der Werkstatt lassen sich am Auftrag hinterlegen.</p>
        </section>

        <section className="card">
          <div className="step-head">
            <h2>In der Werkstatt ({openItems.length})</h2>
          </div>
          {openItems.length === 0 ? (
            <Empty title="Nichts in der Werkstatt" text="Alle Geräte sind zurück." />
          ) : (
            <ul className="mini-list">
              {openItems.map((i) => (
                <li key={i.id} className="with-action">
                  <div>
                    <strong>
                      <span className="mono">{i.materialIdent}</span> {i.materialName}
                    </strong>
                    <span>
                      {i.orderNumber}
                      {i.defect ? ` · ${i.defect}` : ''}
                      {` · seit ${formatDate((openOrders ?? []).find((o) => o.id === i.orderId)?.sentAt.slice(0, 10) ?? '')}`}
                    </span>
                  </div>
                  <button type="button" className="btn btn-sm" disabled={listed.has(i.id)} onClick={() => addItem(i)}>
                    {listed.has(i.id) ? 'In Liste' : 'Zurück'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
