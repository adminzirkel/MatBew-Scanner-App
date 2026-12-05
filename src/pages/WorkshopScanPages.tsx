/**
 * Werkstatt per Scan – Abgabe und Rückkehr auf einer Seite (`#/werkstatt/erfassen`).
 * Der Scan entscheidet: Ein Gerät aus der Werkstatt kommt in die Rückkehr, jedes andere in die
 * Abgabe (Übergabebeleg fotografieren oder als Datei wählen). „Buchen“ bucht zuerst die Rückkehr,
 * dann die Abgabe.
 *
 * Parameter: `?auftrag=ID` gibt weitere Geräte zu diesem Auftrag ab, `?rueckkehr=ID` belegt die
 * Rückkehr mit allen offenen Geräten des Auftrags vor, `?material=ID` übernimmt ein Gerät.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { materialIdent } from '../../shared/materialInfo';
import type { Material, MaterialDetail, ScanLookup, WorkshopItem, WorkshopOrder } from '../../shared/types';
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

interface ReturnRow {
  item: WorkshopItem;
  outcome: 'repaired' | 'retired';
  note: string;
}

const devices = (n: number) => `${n} ${n === 1 ? 'Gerät' : 'Geräte'}`;

export function WorkshopScanPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { last, say } = useFeedback();
  const addTo = params.get('auftrag');
  const prefillOrder = params.get('rueckkehr');
  const { data: target } = useApi<WorkshopOrder>(addTo ? `/workshop/orders/${addTo}` : null);
  const { data: workshops } = useApi<string[]>('/workshop/workshops');
  const { data: openOrders } = useApi<WorkshopOrder[]>('/workshop/orders?status=open');
  const [sends, setSends] = useState<SendRow[]>([]);
  const [returns, setReturns] = useState<ReturnRow[]>([]);
  const [workshop, setWorkshop] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [note, setNote] = useState('');
  const [docs, setDocs] = useState<PendingDocument[]>([]);
  const [busy, setBusy] = useState(false);
  // aktuelle Listen auch für schnell aufeinanderfolgende Scans
  const sendsRef = useRef(sends);
  sendsRef.current = sends;
  const returnsRef = useRef(returns);
  returnsRef.current = returns;
  const updateSends = (next: SendRow[]) => {
    sendsRef.current = next;
    setSends(next);
  };
  const updateReturns = (next: ReturnRow[]) => {
    returnsRef.current = next;
    setReturns(next);
  };
  const openItems = (openOrders ?? []).flatMap((o) => o.items.filter((i) => !i.returnedAt));

  const addReturn = (item: WorkshopItem, quiet = false) => {
    if (returnsRef.current.some((r) => r.item.id === item.id)) {
      if (!quiet) say('warn', `${item.materialIdent} ist schon in der Rückkehr.`);
      return;
    }
    updateReturns([...returnsRef.current, { item, outcome: 'repaired', note: '' }]);
    if (!quiet) say('ok', `Rückkehr: ${item.materialIdent} „${item.materialName}“ aus ${item.orderNumber}.`);
  };

  /** Der Scan entscheidet: in der Werkstatt → Rückkehr, sonst → Abgabe. */
  const route = async (m: Material) => {
    const who = `${materialIdent(m)} „${m.name}“`;
    if (sendsRef.current.some((r) => r.material.id === m.id)) return say('warn', `${who} ist schon in der Abgabe.`);
    const open = await findOpenItem(m.id);
    if (open) return addReturn(open);
    if (m.status === 'retired') return say('error', `${who} ist ausgemustert.`);
    if (m.issuedQty > 0) return say('error', `${who} ist ausgegeben – bitte zuerst zurücknehmen.`);
    // bei Instandsetzung steht der Mangel meist schon im Kommentar
    const defect = m.status === 'repair' ? (m.notes.trim().split('\n').pop() ?? '').slice(0, 500) : '';
    updateSends([...sendsRef.current, { material: m, defect }]);
    say('ok', `Abgabe: ${who} hinzugefügt.`);
  };

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      say('error', errorText(err));
    }
  };

  useScanHandler((s) => void run(async () => route(await lookup(s.raw))));

  // von der Materialseite: Gerät schon eingetragen
  useEffect(() => {
    const id = params.get('material');
    if (id) void run(async () => route((await apiGet<MaterialDetail>(`/materials/${id}`)).material));
  }, []); // eslint-disable-line

  // vom Auftrag aus: alle offenen Geräte dieses Auftrags in die Rückkehr
  const prefilled = useRef(false);
  useEffect(() => {
    if (!prefillOrder || prefilled.current || !openOrders) return;
    prefilled.current = true;
    openOrders
      .find((o) => String(o.id) === prefillOrder)
      ?.items.filter((i) => !i.returnedAt)
      .forEach((i) => addReturn(i, true));
  }, [openOrders]); // eslint-disable-line

  const submit = async () => {
    setBusy(true);
    const done: string[] = [];
    try {
      const back = returnsRef.current;
      if (back.length) {
        await apiPost('/workshop/returns', { items: back.map((r) => ({ itemId: r.item.id, outcome: r.outcome, note: r.note })) });
        const retired = back.filter((r) => r.outcome === 'retired').length;
        done.push(`${devices(back.length)} aus der Werkstatt zurück${retired ? `, ${retired} ausgemustert` : ''}.`);
        // gebucht: nicht noch einmal senden, falls die Abgabe scheitert
        updateReturns([]);
      }
      const out = sendsRef.current;
      if (out.length) {
        const items = out.map((r) => ({ materialId: r.material.id, defect: r.defect }));
        const order = addTo
          ? await apiPost<WorkshopOrder>(`/workshop/orders/${addTo}/items`, { items })
          : await apiPost<WorkshopOrder>('/workshop/orders', { workshop, orderNumber, note, items, documents: docs });
        if (addTo) for (const d of docs) await apiPost(`/workshop/orders/${addTo}/documents`, { ...d, kind: 'handover' });
        done.push(`${order.number}: ${devices(out.length)} an die Werkstatt übergeben.`);
        toast(done.join(' '));
        navigate(`/werkstatt/${order.id}`);
        return;
      }
      toast(done.join(' '));
      say('ok', 'Rückkehr gebucht.');
    } catch (err) {
      if (done.length) toast(done.join(' '));
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const listed = new Set(returns.map((r) => r.item.id));
  const submitLabel = sends.length && returns.length ? 'Buchen' : returns.length ? 'Rückkehr buchen' : 'An Werkstatt übergeben';
  const summary = [sends.length > 0 && `Abgabe: ${devices(sends.length)}`, docs.length > 0 && `${docs.length} ${docs.length === 1 ? 'Beleg' : 'Belege'}`, returns.length > 0 && `Rückkehr: ${devices(returns.length)}`].filter(Boolean);
  const showReturns = !addTo || returns.length > 0;

  return (
    <div className="page counter-page">
      <PageHeader
        back={
          <Link to={addTo ? `/werkstatt/${addTo}` : prefillOrder ? `/werkstatt/${prefillOrder}` : '/werkstatt'} className="back-link">
            <Icon name="chevronLeft" size={16} /> {addTo ? (target?.number ?? 'Auftrag') : 'Werkstatt'}
          </Link>
        }
        title={addTo ? `Weitere Geräte zu ${target?.number ?? '…'}` : 'Werkstatt: Abgabe & Rückkehr'}
        subtitle="Geräte scannen: Geräte aus der Werkstatt kommen in die Rückkehr, alle anderen in die Abgabe. Abgegebene stehen danach auf „Instandsetzung“."
      />

      <section className="card" aria-label="Scannen">
        <div className="step-head">
          <h2>Geräte scannen</h2>
          <span className="scan-hint">
            <Icon name="scan" size={16} /> QR-Code scannen
          </span>
        </div>
        <MaterialSearch onPick={(m) => void run(() => route(m))} />
        {last ? (
          <p className={`scan-result scan-result-${last.tone}`} role="status">
            <Icon name={last.tone === 'ok' ? 'check' : 'alert'} size={18} />
            <span>{last.text}</span>
          </p>
        ) : (
          <p className="muted small">Alle Geräte scannen, die zur Werkstatt gehen oder von dort zurückkommen.</p>
        )}
      </section>

      <section className="card" aria-label="Abgabe">
        <div className="step-head">
          <h2>
            <Icon name="wrench" size={18} /> An Werkstatt abgeben
          </h2>
        </div>
        {sends.length === 0 ? (
          <p className="muted small">Geräte aus dem Lager scannen – sie erscheinen hier und gehen mit „Buchen“ an die Werkstatt.</p>
        ) : (
          <>
            <table className="table compact">
              <thead>
                <tr>
                  <th>Kennung</th>
                  <th>Bezeichnung</th>
                  <th>Mangel</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sends.map((r, n) => (
                  <tr key={r.material.id}>
                    <td className="mono nowrap">{materialIdent(r.material)}</td>
                    <td>{r.material.name}</td>
                    <td>
                      <input
                        value={r.defect}
                        maxLength={500}
                        placeholder="z. B. Display dunkel"
                        aria-label={`Mangel ${materialIdent(r.material)}`}
                        onChange={(e) => updateSends(sends.map((x, i) => (i === n ? { ...x, defect: e.target.value } : x)))}
                      />
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => updateSends(sends.filter((_, i) => i !== n))}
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
            <h3 className="section-title">Werkstatt und Übergabebeleg</h3>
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
            {docs.length === 0 && <p className="hint small">Ohne Beleg möglich – er lässt sich später am Auftrag hinzufügen.</p>}
          </>
        )}
      </section>

      {showReturns && (
        <section className="card" aria-label="Rückkehr">
          <div className="step-head">
            <h2>
              <Icon name="return" size={18} /> Rückkehr aus der Werkstatt
            </h2>
          </div>
          {returns.length === 0 ? (
            <p className="muted small">Zurückgekommene Geräte scannen oder unten auswählen. Instand gesetzte sind danach wieder verfügbar, nicht instandsetzbare werden ausgemustert.</p>
          ) : (
            <table className="table compact">
              <thead>
                <tr>
                  <th>Kennung</th>
                  <th>Bezeichnung</th>
                  <th>Ergebnis</th>
                  <th>Bemerkung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {returns.map((r, n) => (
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
                        onChange={(e) => updateReturns(returns.map((x, i) => (i === n ? { ...x, outcome: e.target.value as ReturnRow['outcome'] } : x)))}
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
                        onChange={(e) => updateReturns(returns.map((x, i) => (i === n ? { ...x, note: e.target.value } : x)))}
                      />
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => updateReturns(returns.filter((_, i) => i !== n))}
                        aria-label={`${r.item.materialIdent} entfernen`}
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
          <h3 className="section-title">In der Werkstatt ({openItems.length})</h3>
          {openItems.length === 0 ? (
            <p className="muted small">Alle Geräte sind zurück.</p>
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
                  <button type="button" className="btn btn-sm" disabled={listed.has(i.id)} onClick={() => addReturn(i)}>
                    {listed.has(i.id) ? 'In Liste' : 'Zurück'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="hint small">Rückgabebelege oder Berichte der Werkstatt lassen sich am Auftrag hinterlegen.</p>
        </section>
      )}

      <div className="card submit-bar">
        <div className="muted small">{summary.length ? summary.join(' · ') : 'Noch nichts gescannt.'}</div>
        <button type="button" className="btn btn-primary btn-lg" disabled={busy || (!sends.length && !returns.length)} onClick={() => void submit()}>
          <Icon name={returns.length && !sends.length ? 'check' : 'wrench'} /> {submitLabel}
        </button>
      </div>
    </div>
  );
}
