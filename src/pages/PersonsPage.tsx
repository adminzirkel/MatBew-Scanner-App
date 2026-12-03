import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Issue, OpenLine, Person } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { PersonDialog, personLabel } from '../components/PersonPicker';
import { useToast } from '../components/Toast';
import { apiGet, errorText, useApi } from '../lib/api';
import { saveTextFile } from '../lib/files';
import { formatDate, formatDateTime, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan } from '../lib/session';
import { issueState } from './IssueDetailPage';

export function PersonsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const staff = useCan('staff');
  const toast = useToast();
  const search = params.get('suche') ?? '';
  const all = params.get('alle') === '1';
  const { data, error, loading, reload } = useApi<Person[]>(`/persons?search=${encodeURIComponent(search)}${all ? '&all=1' : ''}`);
  const [creating, setCreating] = useState(false);

  const exportCsv = async () => {
    try {
      const r = await apiGet<{ filename: string; content: string }>('/export/persons');
      if (await saveTextFile(r.filename, r.content)) toast('Personenliste exportiert.');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="page">
      <PageHeader
        title="Personen"
        subtitle="Empfänger von Material – mit offenen Teilen und Ausgabeverlauf."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void exportCsv()}>
              <Icon name="download" /> CSV-Export
            </button>
            {staff && (
              <Link to="/personen/import" className="btn">
                <Icon name="file" /> CSV-Import
              </Link>
            )}
            {staff && (
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                <Icon name="plus" /> Person anlegen
              </button>
            )}
          </>
        }
      />
      <div className="toolbar">
        <div className="search-box">
          <Icon name="search" />
          <input type="search" placeholder="Name, Einheit, Personalnummer, Ausweis …" value={search} onChange={(e) => setParam('suche', e.target.value)} aria-label="Personen suchen" />
        </div>
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => setParam('alle', e.target.checked ? '1' : '')} />
          <span>Auch deaktivierte</span>
        </label>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && (data ?? []).length === 0 ? (
          <Empty title="Keine Personen" text={search ? 'Keine Treffer.' : 'Personen werden bei der ersten Ausgabe oder hier angelegt.'} />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>Name</th>
                <th>Einheit / Abteilung</th>
                <th>Personalnummer</th>
                <th>Kontakt</th>
                <th className="num">Offen</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((p) => (
                <tr key={p.id} onClick={() => navigate(`/personen/${p.id}`)} className={p.active ? '' : 'inactive'}>
                  <td>
                    <div className="row">
                      <div className="avatar small">{(p.lastName[0] ?? '?').toUpperCase()}</div>
                      <div>
                        <div className="cell-main">{personLabel(p)}</div>
                        {!p.active && <div className="cell-sub">deaktiviert</div>}
                      </div>
                    </div>
                  </td>
                  <td>{p.unit}</td>
                  <td className="mono">{p.personnelNo}</td>
                  <td className="small">{[p.phone, p.email].filter(Boolean).join(' · ')}</td>
                  <td className="num">{p.openItems > 0 ? <span className="badge badge-warn">{p.openItems}</span> : <span className="muted">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {creating && (
        <PersonDialog
          onClose={() => setCreating(false)}
          onSaved={(p) => {
            setCreating(false);
            toast(`${personLabel(p)} angelegt.`);
            reload();
            navigate(`/personen/${p.id}`);
          }}
        />
      )}
    </div>
  );
}

export function PersonDetailPage() {
  const { id } = useParams();
  const staff = useCan('staff');
  const toast = useToast();
  const { data, error, reload } = useApi<{ person: Person; openLines: OpenLine[]; issues: Issue[] }>(`/persons/${id}`);
  const [editing, setEditing] = useState(false);
  const today = todayIso();

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!data) return <div className="page"><p className="muted">Lädt …</p></div>;
  const { person, openLines, issues } = data;

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/personen" className="back-link">
            <Icon name="chevronLeft" size={16} /> Personen
          </Link>
        }
        title={
          <>
            {personLabel(person)} {!person.active && <span className="badge badge-muted">deaktiviert</span>}
          </>
        }
        subtitle={[person.unit, person.personnelNo && `Pers.-Nr. ${person.personnelNo}`].filter(Boolean).join(' · ')}
        actions={
          staff && (
            <>
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                <Icon name="edit" /> Bearbeiten
              </button>
              {person.active && (
                <Link to="/ausgabe" className="btn btn-primary">
                  <Icon name="issue" /> Material ausgeben
                </Link>
              )}
            </>
          )
        }
      />
      <div className="detail-grid">
        <div className="detail-main">
          <section className="card flush">
            <div className="card-head">
              <h2>Derzeit ausgeliehen ({openLines.length})</h2>
              {staff && openLines.length > 0 && (
                <Link to="/ruecknahme" className="btn btn-sm">
                  <Icon name="return" /> Rücknahme
                </Link>
              )}
            </div>
            {openLines.length === 0 ? (
              <Empty title="Nichts offen" text="Diese Person hat derzeit kein Material." />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Material</th>
                    <th className="num">Menge</th>
                    <th>Ausgabe</th>
                    <th>Rückgabe bis</th>
                  </tr>
                </thead>
                <tbody>
                  {openLines.map((l) => (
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
                        {formatQuantity(l.quantity - l.returnedQty)} {l.unit}
                      </td>
                      <td>
                        <Link to={`/ausgaben/${l.issueId}`}>{l.issueNumber}</Link>
                        <div className="cell-sub">{relativeDays(l.issuedAt)}</div>
                      </td>
                      <td className={l.dueAt && l.dueAt < today ? 'text-danger nowrap' : 'nowrap'}>{l.dueAt ? formatDate(l.dueAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="card flush">
            <div className="card-head">
              <h2>Ausgaben</h2>
            </div>
            {issues.length === 0 ? (
              <Empty title="Noch keine Ausgaben" />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Nummer</th>
                    <th>Ausgegeben</th>
                    <th className="num">Positionen</th>
                    <th>Unterschrift</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.map((i) => {
                    const st = issueState(i);
                    return (
                      <tr key={i.id}>
                        <td className="mono">
                          <Link to={`/ausgaben/${i.id}`}>{i.number}</Link>
                        </td>
                        <td>{formatDateTime(i.issuedAt)}</td>
                        <td className="num">{i.lines.length}</td>
                        <td>{i.signedAt ? <Icon name="check" className="text-ok" /> : <span className="muted small">fehlt</span>}</td>
                        <td>
                          <span className={`badge badge-${st.tone}`}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>
        <aside className="detail-side">
          <section className="card">
            <h2>Kontakt</h2>
            <dl className="details">
              {person.rank && (
                <>
                  <dt>Dienstgrad / Titel</dt>
                  <dd>{person.rank}</dd>
                </>
              )}
              <dt>Telefon</dt>
              <dd>{person.phone || '—'}</dd>
              <dt>E-Mail</dt>
              <dd>{person.email || '—'}</dd>
              <dt>Ausweis</dt>
              <dd className="mono">{person.badge || '—'}</dd>
              {person.note && (
                <>
                  <dt>Notiz</dt>
                  <dd>{person.note}</dd>
                </>
              )}
            </dl>
          </section>
        </aside>
      </div>
      {editing && (
        <PersonDialog
          person={person}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            toast('Gespeichert.');
            reload();
          }}
        />
      )}
    </div>
  );
}
