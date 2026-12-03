import { useNavigate, useSearchParams, Link } from 'react-router';
import type { Issue } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { useApi } from '../lib/api';
import { formatDate, formatDateTime, todayIso } from '../lib/format';
import { useCan } from '../lib/session';
import { issueState } from './IssueDetailPage';

const VIEWS = [
  { key: 'offen', label: 'Offen', query: 'status=open' },
  { key: 'ueberfaellig', label: 'Überfällig', query: 'status=open&overdue=1' },
  { key: 'unsigniert', label: 'Ohne Unterschrift', query: 'status=all' },
  { key: 'abgeschlossen', label: 'Abgeschlossen', query: 'status=closed' },
  { key: 'alle', label: 'Alle', query: 'status=all' },
] as const;

export function IssuesPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const staff = useCan('staff');
  const view = VIEWS.find((v) => v.key === params.get('ansicht')) ?? VIEWS[0];
  const search = params.get('suche') ?? '';
  const { data, error, loading } = useApi<Issue[]>(`/issues?${view.query}&search=${encodeURIComponent(search)}`);
  const list = view.key === 'unsigniert' ? (data ?? []).filter((i) => !i.signedAt) : (data ?? []);
  const today = todayIso();

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="page">
      <PageHeader
        title="Ausgaben"
        subtitle="Alle Materialausgaben mit Ausgabeliste, Rückgabefrist und Unterschriftsvermerk."
        actions={
          staff && (
            <Link to="/ausgabe" className="btn btn-primary">
              <Icon name="issue" /> Material ausgeben
            </Link>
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
          <input type="search" placeholder="Nummer, Empfänger, Einheit, Material, Versorgungs-/Seriennummer …" value={search} onChange={(e) => setParam('suche', e.target.value)} aria-label="Ausgaben durchsuchen" />
        </div>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && list.length === 0 ? (
          <Empty title="Keine Ausgaben" text={search ? 'Keine Treffer für die Suche.' : 'In dieser Ansicht gibt es derzeit nichts.'} />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Empfänger</th>
                <th>Ausgegeben</th>
                <th>Rückgabe bis</th>
                <th className="num">Positionen</th>
                <th>Unterschrift</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map((i) => {
                const state = issueState(i);
                const open = i.lines.filter((l) => !l.consumed && l.returnedQty < l.quantity).length;
                return (
                  <tr key={i.id} onClick={() => navigate(`/ausgaben/${i.id}`)}>
                    <td className="mono nowrap">
                      <Link to={`/ausgaben/${i.id}`} onClick={(e) => e.stopPropagation()}>
                        {i.number}
                      </Link>
                    </td>
                    <td>
                      <div className="cell-main">{i.recipients || <span className="muted">ohne Empfänger</span>}</div>
                      <div className="cell-sub">{[i.unitName, i.purpose].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="nowrap">
                      {formatDateTime(i.issuedAt)}
                      <div className="cell-sub">{i.issuedBy}</div>
                    </td>
                    <td className={`nowrap ${!i.closedAt && i.dueAt && i.dueAt < today ? 'text-danger' : ''}`}>{i.dueAt ? formatDate(i.dueAt) : '—'}</td>
                    <td className="num">
                      {i.lines.length}
                      {open > 0 && open !== i.lines.length && <div className="cell-sub">{open} offen</div>}
                    </td>
                    <td>{i.signedAt ? <Icon name="check" className="text-ok" /> : <span className="muted small">fehlt</span>}</td>
                    <td>
                      <span className={`badge badge-${state.tone}`}>{state.label}</span>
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
