/**
 * Werkstatt: Übersicht der Aufträge und einzelner Auftrag mit Geräten und Belegen
 * (Übergabebeleg als Foto oder PDF).
 */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { WorkshopDocumentKind, WorkshopItem, WorkshopOrder } from '../../shared/types';
import { WORKSHOP_DOCUMENT_LABELS, WORKSHOP_OUTCOME_LABELS } from '../../shared/types';
import { Empty } from '../components/Badges';
import { DocumentList, DocumentPicker } from '../components/Documents';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { apiPost, apiPut, errorText, useApi } from '../lib/api';
import type { PendingDocument } from '../lib/documents';
import { formatDate, formatDateTime } from '../lib/format';
import { useCan } from '../lib/session';

const VIEWS = [
  { key: 'offen', label: 'In der Werkstatt', status: 'open' },
  { key: 'abgeschlossen', label: 'Abgeschlossen', status: 'closed' },
  { key: 'alle', label: 'Alle', status: 'all' },
] as const;

export function itemState(i: WorkshopItem): { label: string; tone: string } {
  if (!i.returnedAt) return { label: 'In der Werkstatt', tone: 'warn' };
  if (i.outcome === 'retired') return { label: 'Ausgemustert', tone: 'muted' };
  if (i.outcome === 'other') return { label: 'Erledigt', tone: 'muted' };
  return { label: 'Zurück', tone: 'ok' };
}

export function WorkshopPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const staff = useCan('staff');
  const view = VIEWS.find((v) => v.key === params.get('ansicht')) ?? VIEWS[0];
  const search = params.get('suche') ?? '';
  const { data, error, loading } = useApi<WorkshopOrder[]>(`/workshop/orders?status=${view.status}&search=${encodeURIComponent(search)}`);
  const orders = data ?? [];
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="page">
      <PageHeader
        title="Werkstatt"
        subtitle="Geräte per Scan an die Werkstatt abgeben, Übergabebeleg hinterlegen und die Rückkehr per Scan buchen."
        actions={
          staff && (
            <>
              <Link to="/werkstatt/rueckkehr" className="btn">
                <Icon name="return" /> Rückkehr erfassen
              </Link>
              <Link to="/werkstatt/abgabe" className="btn btn-primary">
                <Icon name="wrench" /> An Werkstatt abgeben
              </Link>
            </>
          )
        }
      />
      <div className="toolbar">
        <div className="segmented">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" className={v.key === view.key ? 'active' : ''} onClick={() => setParam('ansicht', v.key === 'offen' ? '' : v.key)}>
              {v.label}
            </button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Nummer, Werkstatt, Auftragsnummer, Gerät, Mangel …"
            value={search}
            onChange={(e) => setParam('suche', e.target.value)}
            aria-label="Werkstattaufträge durchsuchen"
          />
        </div>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && orders.length === 0 ? (
          <Empty
            title={view.key === 'offen' ? 'Nichts in der Werkstatt' : 'Keine Aufträge'}
            text={search ? 'Keine Treffer für die Suche.' : 'Mit „An Werkstatt abgeben“ Geräte scannen und den Übergabebeleg hinterlegen.'}
          />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Werkstatt / Auftrag</th>
                <th>Abgegeben</th>
                <th>Geräte</th>
                <th className="num">Belege</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const open = o.items.filter((i) => !i.returnedAt).length;
                return (
                  <tr key={o.id} onClick={() => navigate(`/werkstatt/${o.id}`)}>
                    <td className="mono nowrap">
                      <Link to={`/werkstatt/${o.id}`} onClick={(e) => e.stopPropagation()}>
                        {o.number}
                      </Link>
                    </td>
                    <td>
                      <div className="cell-main">{o.workshop || <span className="muted">ohne Angabe</span>}</div>
                      {o.orderNumber && <div className="cell-sub">Auftrag {o.orderNumber}</div>}
                    </td>
                    <td className="nowrap">
                      {formatDate(o.sentAt.slice(0, 10))}
                      <div className="cell-sub">{o.sentBy}</div>
                    </td>
                    <td>
                      <div className="cell-main">{o.items.map((i) => i.materialIdent).slice(0, 4).join(', ')}{o.items.length > 4 ? ' …' : ''}</div>
                      <div className="cell-sub">
                        {o.items.length} {o.items.length === 1 ? 'Gerät' : 'Geräte'}
                        {open > 0 && open !== o.items.length ? `, ${open} noch dort` : ''}
                      </div>
                    </td>
                    <td className="num">{o.documents.length || <span className="muted">–</span>}</td>
                    <td>
                      {o.closedAt ? <span className="badge badge-ok">Abgeschlossen</span> : <span className="badge badge-warn">{open} in der Werkstatt</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function WorkshopOrderPage() {
  const { id } = useParams();
  return <WorkshopOrderDetail key={id} id={id!} />;
}

function WorkshopOrderDetail({ id }: { id: string }) {
  const staff = useCan('staff');
  const toast = useToast();
  const { data: order, error, reload } = useApi<WorkshopOrder>(`/workshop/orders/${id}`);
  const [editing, setEditing] = useState(false);
  const [newDocs, setNewDocs] = useState<PendingDocument[]>([]);
  const [docKind, setDocKind] = useState<WorkshopDocumentKind>('handover');
  const [saving, setSaving] = useState(false);

  if (error)
    return (
      <div className="page">
        <p className="error-box">{error}</p>
      </div>
    );
  if (!order)
    return (
      <div className="page">
        <p className="muted">Lädt …</p>
      </div>
    );
  const open = order.items.filter((i) => !i.returnedAt);

  const saveDocs = async () => {
    setSaving(true);
    try {
      for (const d of newDocs) await apiPost(`/workshop/orders/${order.id}/documents`, { ...d, kind: docKind });
      toast(newDocs.length === 1 ? 'Beleg gespeichert.' : `${newDocs.length} Belege gespeichert.`);
      setNewDocs([]);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/werkstatt" className="back-link">
            <Icon name="chevronLeft" size={16} /> Werkstatt
          </Link>
        }
        title={
          <>
            Werkstattauftrag <span className="title-number">{order.number}</span>{' '}
            {order.closedAt ? <span className="badge badge-ok">Abgeschlossen</span> : <span className="badge badge-warn">{open.length} in der Werkstatt</span>}
          </>
        }
        subtitle={
          <>
            {order.workshop || 'Werkstatt ohne Angabe'}
            {order.orderNumber && <> · Auftrag {order.orderNumber}</>} · abgegeben {formatDateTime(order.sentAt)} durch {order.sentBy}
          </>
        }
        actions={
          staff && (
            <>
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                <Icon name="edit" /> Bearbeiten
              </button>
              <Link to={`/werkstatt/abgabe?auftrag=${order.id}`} className="btn">
                <Icon name="plus" /> Weitere Geräte
              </Link>
              {open.length > 0 && (
                <Link to={`/werkstatt/rueckkehr?auftrag=${order.id}`} className="btn btn-primary">
                  <Icon name="return" /> Rückkehr erfassen
                </Link>
              )}
            </>
          )
        }
      />
      {order.note && <p className="info-box pre">{order.note}</p>}
      <div className="workshop-grid">
        <section className="card flush">
          <table className="table">
            <thead>
              <tr>
                <th>SN / VersNr</th>
                <th>Bezeichnung</th>
                <th>Mangel</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((i) => {
                const state = itemState(i);
                return (
                  <tr key={i.id}>
                    <td className="mono nowrap">{i.materialId ? <Link to={`/material/${i.materialId}`}>{i.materialIdent}</Link> : i.materialIdent}</td>
                    <td>{i.materialName}</td>
                    <td>{i.defect || <span className="muted">–</span>}</td>
                    <td>
                      <span className={`badge badge-${state.tone}`}>{state.label}</span>
                      {i.returnedAt && (
                        <div className="cell-sub">
                          {formatDate(i.returnedAt.slice(0, 10))} · {i.outcome ? WORKSHOP_OUTCOME_LABELS[i.outcome] : ''}
                          {i.returnNote ? ` · ${i.returnNote}` : ''}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Belege</h2>
          <DocumentList documents={order.documents} canDelete={staff} onChanged={reload} />
          {staff && (
            <div className="doc-add">
              <h3 className="section-title">Beleg hinzufügen</h3>
              <div className="segmented">
                {(['handover', 'return'] as const).map((k) => (
                  <button key={k} type="button" className={docKind === k ? 'active' : ''} onClick={() => setDocKind(k)}>
                    {WORKSHOP_DOCUMENT_LABELS[k]}
                  </button>
                ))}
              </div>
              <DocumentPicker value={newDocs} onChange={setNewDocs} label="Beleg" />
              {newDocs.length > 0 && (
                <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveDocs()}>
                  <Icon name="check" /> {newDocs.length === 1 ? 'Beleg speichern' : `${newDocs.length} Belege speichern`}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
      {editing && <EditDialog order={order} onClose={() => setEditing(false)} />}
    </div>
  );
}

function EditDialog({ order, onClose }: { order: WorkshopOrder; onClose: () => void }) {
  const toast = useToast();
  const [workshop, setWorkshop] = useState(order.workshop);
  const [orderNumber, setOrderNumber] = useState(order.orderNumber);
  const [note, setNote] = useState(order.note);
  const save = async () => {
    try {
      await apiPut(`/workshop/orders/${order.id}`, { workshop, orderNumber, note });
      toast('Gespeichert.');
      onClose();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  return (
    <Modal
      title={`${order.number} bearbeiten`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()}>
            Speichern
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field">
          <span>Werkstatt</span>
          <input value={workshop} onChange={(e) => setWorkshop(e.target.value)} maxLength={200} />
        </label>
        <label className="field">
          <span>Auftragsnummer der Werkstatt</span>
          <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} maxLength={100} />
        </label>
        <label className="field wide">
          <span>Bemerkung</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
        </label>
      </div>
    </Modal>
  );
}

/** Werkstatt-Verlauf eines Geräts (Materialseite) mit Belegen. */
export function MaterialWorkshopCard({ materialId }: { materialId: number }) {
  const staff = useCan('staff');
  const { data, reload } = useApi<WorkshopOrder[]>(`/workshop/orders?materialId=${materialId}`);
  if (!data?.length) return null;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Werkstatt</h2>
      </div>
      <ul className="workshop-history">
        {data.map((o) => {
          const item = o.items.filter((i) => i.materialId === materialId).pop()!;
          const state = itemState(item);
          return (
            <li key={o.id}>
              <div className="row-between">
                <Link to={`/werkstatt/${o.id}`} className="mono">
                  {o.number}
                </Link>
                <span className={`badge badge-${state.tone}`}>{state.label}</span>
              </div>
              <div className="cell-sub">
                {[o.workshop, o.orderNumber && `Auftrag ${o.orderNumber}`, `abgegeben ${formatDate(o.sentAt.slice(0, 10))}`, item.returnedAt && `zurück ${formatDate(item.returnedAt.slice(0, 10))}`]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {item.defect && <div className="small">Mangel: {item.defect}</div>}
              <DocumentList documents={o.documents} canDelete={staff} onChanged={reload} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
