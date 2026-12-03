import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Issue, IssueLine, Person } from '../../shared/types';
import { Icon } from '../components/Icons';
import { IssueSheet } from '../components/IssueSheet';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { PrintPortal } from '../components/PrintPortal';
import { useToast } from '../components/Toast';
import { apiGet, apiPost, apiPut, errorText, useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, todayIso } from '../lib/format';
import { printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';

const A4 = { widthMm: 210, heightMm: 297, marginMm: 12 };
const openQty = (l: IssueLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;

export function issueState(issue: Pick<Issue, 'closedAt' | 'dueAt'>): { label: string; tone: string } {
  if (issue.closedAt) return { label: 'Abgeschlossen', tone: 'muted' };
  if (issue.dueAt && issue.dueAt < todayIso()) return { label: 'Überfällig', tone: 'danger' };
  return { label: 'Offen', tone: 'partial' };
}

export function IssueDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { data: issue, error, reload } = useApi<Issue>(`/issues/${id}`);
  const [person, setPerson] = useState<Person | null>(null);
  const [returning, setReturning] = useState(false);
  const [editDue, setEditDue] = useState(false);
  const printed = useRef(false);

  useEffect(() => {
    if (!issue?.personId) return;
    apiGet<{ person: Person }>(`/persons/${issue.personId}`)
      .then((r) => setPerson(r.person))
      .catch(() => setPerson(null));
  }, [issue?.personId]);

  const print = async () => {
    const r = await printPages(A4);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };

  // direkt nach der Ausgabe: Ausgabeliste sofort drucken
  useEffect(() => {
    if (!issue || printed.current || params.get('drucken') !== '1') return;
    if (issue.personId && !person) return; // erst die Personalangaben laden
    printed.current = true;
    setParams({}, { replace: true });
    void print();
  }, [issue, person]); // eslint-disable-line

  const toggleSigned = async () => {
    if (!issue) return;
    try {
      await apiPut(`/issues/${issue.id}`, { signed: !issue.signedAt });
      toast(issue.signedAt ? 'Unterschrift zurückgenommen.' : 'Als unterschrieben markiert.');
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!issue) return <div className="page"><p className="muted">Lädt …</p></div>;
  const state = issueState(issue);
  const open = issue.lines.filter((l) => !l.consumed && openQty(l) > 0);

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/ausgaben" className="back-link">
            <Icon name="chevronLeft" size={16} /> Ausgaben
          </Link>
        }
        title={
          <>
            Ausgabe <span className="title-number">{issue.number}</span> <span className={`badge badge-${state.tone}`}>{state.label}</span>
          </>
        }
        subtitle={
          <>
            an <Link to={issue.personId ? `/personen/${issue.personId}` : '#'}>{issue.personName}</Link>
            {issue.personUnit ? ` (${issue.personUnit})` : ''} · {formatDateTime(issue.issuedAt)} durch {issue.issuedBy}
          </>
        }
        actions={
          <>
            <button type="button" className="btn" onClick={() => void savePdf({ ...A4, defaultName: `Ausgabeliste_${issue.number}.pdf` }).then((f) => f && toast(`Gespeichert: ${f}`))}>
              <Icon name="download" /> PDF
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void print()}>
              <Icon name="printer" /> Ausgabeliste drucken
            </button>
          </>
        }
      />

      <div className="detail-grid">
        <div className="detail-main">
          <section className="card flush">
            <div className="card-head">
              <h2>Positionen</h2>
              {staff && open.length > 0 && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setReturning(true)}>
                  <Icon name="return" /> Rücknahme
                </button>
              )}
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="num">Menge</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {issue.lines.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <Link to={`/material/${l.materialId}`} className="cell-main">
                        {l.materialName}
                      </Link>
                      <div className="cell-sub">
                        {l.materialNumber}
                        {l.serialNumber ? ` · SN ${l.serialNumber}` : ''}
                      </div>
                    </td>
                    <td className="num nowrap">
                      {formatQuantity(l.quantity)} {l.unit}
                    </td>
                    <td>
                      {l.consumed ? (
                        <span className="badge badge-muted">Verbraucht</span>
                      ) : openQty(l) <= 0 ? (
                        <span className="badge badge-ok">Zurück {l.returnedAt ? formatDate(l.returnedAt.slice(0, 10)) : ''}</span>
                      ) : l.returnedQty > 0 ? (
                        <span className="badge badge-partial">
                          {formatQuantity(l.returnedQty)} zurück, {formatQuantity(openQty(l))} offen
                        </span>
                      ) : (
                        <span className="badge badge-warn">Offen</span>
                      )}
                      {l.returnNote && <div className="cell-sub">{l.returnNote}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Vorschau Ausgabeliste</h2>
              <Link to="/einstellungen/ausgabeliste" className="link small">
                Texte anpassen
              </Link>
            </div>
            <div className="sheet-preview">
              <div className="sheet-scale">
                <IssueSheet issue={issue} person={person} settings={meta.settings} />
              </div>
            </div>
          </section>
        </div>

        <aside className="detail-side">
          <section className="card">
            <h2>Angaben</h2>
            <dl className="details">
              <dt>Rückgabe bis</dt>
              <dd>
                {issue.dueAt ? formatDate(issue.dueAt) : 'ohne Frist'}
                {staff && !issue.closedAt && (
                  <button type="button" className="link small" onClick={() => setEditDue(true)}>
                    ändern
                  </button>
                )}
              </dd>
              {issue.purpose && (
                <>
                  <dt>Zweck</dt>
                  <dd>{issue.purpose}</dd>
                </>
              )}
              {issue.note && (
                <>
                  <dt>Bemerkung</dt>
                  <dd>{issue.note}</dd>
                </>
              )}
              <dt>Abgeschlossen</dt>
              <dd>{issue.closedAt ? formatDateTime(issue.closedAt) : 'nein'}</dd>
            </dl>
          </section>
          <section className={`card ${issue.signedAt ? '' : 'highlight'}`}>
            <h2>Unterschrift</h2>
            {issue.signedAt ? (
              <p className="small">
                <Icon name="check" size={16} /> Unterschriebene Liste liegt vor (vermerkt am {formatDateTime(issue.signedAt)}).
              </p>
            ) : (
              <p className="small muted">Ausgabeliste drucken, vom Empfänger unterschreiben lassen und ablegen – dann hier vermerken.</p>
            )}
            {staff && (
              <button type="button" className={`btn btn-block ${issue.signedAt ? 'btn-ghost' : ''}`} onClick={() => void toggleSigned()}>
                <Icon name={issue.signedAt ? 'undo' : 'check'} /> {issue.signedAt ? 'Vermerk zurücknehmen' : 'Als unterschrieben vermerken'}
              </button>
            )}
          </section>
        </aside>
      </div>

      {returning && (
        <ReturnDialog
          issue={issue}
          onClose={() => setReturning(false)}
          onDone={() => {
            setReturning(false);
            reload();
          }}
        />
      )}
      {editDue && (
        <DueDialog
          issue={issue}
          onClose={() => setEditDue(false)}
          onDone={() => {
            setEditDue(false);
            reload();
          }}
        />
      )}

      <PrintPortal>
        <IssueSheet issue={issue} person={person} settings={meta.settings} />
      </PrintPortal>
    </div>
  );
}

function DueDialog({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [due, setDue] = useState(issue.dueAt ?? '');
  const save = async () => {
    try {
      await apiPut(`/issues/${issue.id}`, { dueAt: due || null });
      toast('Rückgabedatum geändert.');
      onDone();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  return (
    <Modal
      title="Rückgabe bis"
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
      <label className="field">
        <span>Neues Rückgabedatum (leer = ohne Frist)</span>
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} autoFocus />
      </label>
    </Modal>
  );
}

function ReturnDialog({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = issue.lines.filter((l) => !l.consumed && openQty(l) > 0);
  const [rows, setRows] = useState(() => open.map((l) => ({ line: l, selected: true, quantity: openQty(l), defect: false, note: '' })));
  const [busy, setBusy] = useState(false);
  const update = (lineId: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.line.id === lineId ? { ...x, ...patch } : x)));
  const chosen = rows.filter((r) => r.selected && r.quantity > 0);
  const submit = async () => {
    setBusy(true);
    try {
      await apiPost<{ issues: Issue[]; returned: number }>('/returns', {
        items: chosen.map((r) => ({ lineId: r.line.id, quantity: r.quantity, defect: r.defect, note: r.note })),
      });
      toast(`${chosen.length} Position(en) zurückgenommen.`);
      onDone();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Rücknahme ${issue.number}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0} onClick={() => void submit()}>
            <Icon name="check" /> {chosen.length} Position(en) zurücknehmen
          </button>
        </>
      }
    >
      <table className="table compact">
        <thead>
          <tr>
            <th className="check-col">
              <input type="checkbox" checked={rows.every((r) => r.selected)} onChange={(e) => setRows((r) => r.map((x) => ({ ...x, selected: e.target.checked })))} aria-label="Alle" />
            </th>
            <th>Material</th>
            <th className="num">Menge</th>
            <th>Mangel</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line.id} className={r.selected ? 'selected' : ''}>
              <td className="check-col">
                <input type="checkbox" checked={r.selected} onChange={(e) => update(r.line.id, { selected: e.target.checked })} aria-label="Auswählen" />
              </td>
              <td>
                <div className="cell-main">{r.line.materialName}</div>
                <div className="cell-sub">{r.line.materialNumber}</div>
              </td>
              <td className="num">
                {openQty(r.line) === 1 ? (
                  '1'
                ) : (
                  <span className="qty">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      max={openQty(r.line)}
                      value={r.quantity}
                      onChange={(e) => update(r.line.id, { quantity: Math.min(openQty(r.line), Math.max(0, Number(e.target.value))) })}
                    />
                    <small>
                      von {formatQuantity(openQty(r.line))} {r.line.unit}
                    </small>
                  </span>
                )}
              </td>
              <td>
                <label className="check small">
                  <input type="checkbox" checked={r.defect} onChange={(e) => update(r.line.id, { defect: e.target.checked })} />
                  <span>defekt</span>
                </label>
                {r.defect && <input className="small-input" placeholder="Was ist defekt?" value={r.note} onChange={(e) => update(r.line.id, { note: e.target.value })} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
