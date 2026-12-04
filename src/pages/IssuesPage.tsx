/**
 * Übersicht der Ausgabelisten (MAL) und Leihscheine: Fristen im Blick behalten („Läuft ab“),
 * Listen öffnen und erneut drucken.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router';
import { ISSUE_KIND_LABELS, type Issue } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { IssueSheet, ISSUE_SHEET_PAGE } from '../components/IssueSheet';
import { LoanSheet, LOAN_SHEET_PAGE } from '../components/LoanSheet';
import { PageHeader } from '../components/Layout';
import { PrintPortal } from '../components/PrintPortal';
import { useToast } from '../components/Toast';
import { apiGet, errorText, useApi } from '../lib/api';
import { formatDate, formatDateTime, relativeDays, todayIso } from '../lib/format';
import { printPages } from '../lib/print';
import { useCan, useSession } from '../lib/session';
import { issueState, RenewDialog } from './IssueDetailPage';

const VIEWS = [
  { key: 'offen', label: 'Offen', query: 'status=open' },
  { key: 'laeuftab', label: 'Läuft ab', query: 'status=open&due=1' },
  { key: 'ueberfaellig', label: 'Überfällig', query: 'status=open&overdue=1' },
  { key: 'unsigniert', label: 'Ohne Unterschrift', query: 'status=all' },
  { key: 'abgeschlossen', label: 'Abgeschlossen', query: 'status=closed' },
  { key: 'alle', label: 'Alle', query: 'status=all' },
] as const;

const KINDS = [
  { key: '', label: 'Ausgabelisten & Leihen' },
  { key: 'issue', label: 'Ausgaben (MAL)' },
  { key: 'loan', label: 'Leihen' },
] as const;

export function IssuesPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const staff = useCan('staff');
  const toast = useToast();
  const { meta } = useSession();
  const reminderDays = meta.settings.dueReminderDays ?? 7;
  // Nachdruck: Liste vollständig laden, in den Druckbereich legen und drucken
  const [printing, setPrinting] = useState<Issue | null>(null);
  useEffect(() => {
    if (!printing) return;
    let cancelled = false;
    void printPages(printing.kind === 'loan' ? LOAN_SHEET_PAGE : ISSUE_SHEET_PAGE).then((r) => {
      if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
      if (!cancelled) setPrinting(null);
    });
    return () => {
      cancelled = true;
    };
  }, [printing]); // eslint-disable-line
  const reprint = async (i: Issue) => {
    try {
      setPrinting(await apiGet<Issue>(`/issues/${i.id}`));
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  const view = VIEWS.find((v) => v.key === params.get('ansicht')) ?? VIEWS[0];
  const search = params.get('suche') ?? '';
  const kind = KINDS.find((k) => k.key === params.get('art')) ?? KINDS[0];
  const { data, error, loading } = useApi<Issue[]>(`/issues?${view.query}${kind.key ? `&kind=${kind.key}` : ''}&search=${encodeURIComponent(search)}`);
  const list = view.key === 'unsigniert' ? (data ?? []).filter((i) => !i.signedAt) : (data ?? []);
  const today = todayIso();
  // Mehrere Materialausgabelisten markieren und gemeinsam neu unterschreiben (zusammenfassen)
  const renewable = (i: Issue) => i.kind === 'issue' && !i.closedAt && i.lines.some((l) => !l.consumed && l.returnedQty < l.quantity);
  const [marked, setMarked] = useState<Set<number>>(new Set());
  const [renewing, setRenewing] = useState<Issue[] | null>(null);
  const markedIssues = list.filter((i) => marked.has(i.id) && renewable(i));
  const toggleMark = (issueId: number, on: boolean) =>
    setMarked((m) => {
      const next = new Set(m);
      if (on) next.add(issueId);
      else next.delete(issueId);
      return next;
    });

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="page">
      <PageHeader
        title="Ausgabelisten"
        subtitle={`Materialausgabelisten (neu unterschreiben nach ${meta.settings.issueDueWeeks ?? 6} Wochen) und Leihscheine – öffnen, korrigieren und erneut drucken.`}
        actions={
          <>
            <Link to="/empfaenger" className="btn">
              <Icon name="user" /> Offen je Empfänger
            </Link>
            {staff && (
              <>
                <Link to="/leihe" className="btn">
                  <Icon name="loan" /> Material verleihen
                </Link>
                <Link to="/ausgabe" className="btn btn-primary">
                  <Icon name="issue" /> Material ausgeben
                </Link>
              </>
            )}
          </>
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
        <select value={kind.key} onChange={(e) => setParam('art', e.target.value)} aria-label="Art">
          {KINDS.map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}
            </option>
          ))}
        </select>
        <div className="search-box">
          <Icon name="search" />
          <input type="search" placeholder="Nummer, Empfänger, Einheit, Material, Versorgungs-/Seriennummer …" value={search} onChange={(e) => setParam('suche', e.target.value)} aria-label="Ausgaben durchsuchen" />
        </div>
      </div>
      {staff && markedIssues.length > 0 && (
        <div className="selection-bar">
          <strong>
            {markedIssues.length} {markedIssues.length === 1 ? 'Liste' : 'Listen'} markiert
          </strong>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setRenewing(markedIssues)}>
            <Icon name="refresh" /> {markedIssues.length > 1 ? 'Zusammenfassen und neu unterschreiben' : 'Neu unterschreiben'}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setMarked(new Set())}>
            Markierung aufheben
          </button>
        </div>
      )}
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && list.length === 0 ? (
          <Empty
            title={kind.key === 'loan' ? 'Keine Leihen' : kind.key === 'issue' ? 'Keine Ausgabelisten' : 'Keine Ausgabelisten oder Leihen'}
            text={search ? 'Keine Treffer für die Suche.' : view.key === 'laeuftab' ? `Keine Frist läuft in den nächsten ${reminderDays} Tagen ab.` : 'In dieser Ansicht gibt es derzeit nichts.'}
          />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                {staff && <th className="check-col" aria-label="Markieren" />}
                <th>Nummer</th>
                <th>Empfänger / Entleiher</th>
                <th>Ausgegeben</th>
                <th>Frist</th>
                <th className="num">Positionen</th>
                <th>Unterschrift</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((i) => {
                const state = issueState(i, reminderDays);
                const open = i.lines.filter((l) => !l.consumed && l.returnedQty < l.quantity).length;
                return (
                  <tr key={i.id} onClick={() => navigate(`/ausgaben/${i.id}`)} className={marked.has(i.id) ? 'selected' : ''}>
                    {staff && (
                      <td className="check-col" onClick={(e) => e.stopPropagation()}>
                        {renewable(i) && (
                          <input
                            type="checkbox"
                            checked={marked.has(i.id)}
                            onChange={(e) => toggleMark(i.id, e.target.checked)}
                            aria-label={`${i.number} markieren`}
                            title="Zum Zusammenfassen markieren"
                          />
                        )}
                      </td>
                    )}
                    <td className="mono nowrap">
                      <Link to={`/ausgaben/${i.id}`} onClick={(e) => e.stopPropagation()}>
                        {i.number}
                      </Link>
                      <div className="cell-sub">
                        <span className={`badge ${i.kind === 'loan' ? 'badge-loan' : 'badge-muted'}`}>{ISSUE_KIND_LABELS[i.kind]}</span>
                      </div>
                    </td>
                    <td>
                      <div className="cell-main">{i.recipients || <span className="muted">ohne Empfänger</span>}</div>
                      <div className="cell-sub">{[i.unitName, i.purpose].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="nowrap">
                      {formatDateTime(i.issuedAt)}
                      <div className="cell-sub">{i.issuedBy}</div>
                    </td>
                    <td className={`nowrap ${!i.closedAt && i.dueAt && i.dueAt < today ? 'text-danger' : ''}`}>
                      {i.dueAt ? formatDate(i.dueAt) : '—'}
                      {!i.closedAt && i.dueAt && <div className="cell-sub">{i.kind === 'loan' ? 'Rückgabe' : 'neu unterschreiben'} {relativeDays(i.dueAt)}</div>}
                    </td>
                    <td className="num">
                      {i.lines.length}
                      {open > 0 && open !== i.lines.length && <div className="cell-sub">{open} offen</div>}
                    </td>
                    <td>{i.signedAt ? <Icon name="check" className="text-ok" /> : <span className="muted small">fehlt</span>}</td>
                    <td>
                      <span className={`badge badge-${state.tone}`}>{state.label}</span>
                      {i.renewedFromNumber && <div className="cell-sub">aus {i.renewedFromNumber}</div>}
                    </td>
                    <td className="right nowrap">
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={Boolean(printing)}
                        onClick={(e) => {
                          e.stopPropagation();
                          void reprint(i);
                        }}
                        title={`${i.kind === 'loan' ? 'Leihschein' : 'Ausgabeliste'} ${i.number} drucken`}
                        aria-label={`${i.number} drucken`}
                      >
                        <Icon name="printer" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {renewing && (
        <RenewDialog
          issues={renewing}
          onClose={() => setRenewing(null)}
          onDone={(next) => {
            setRenewing(null);
            setMarked(new Set());
            navigate(`/ausgaben/${next.id}?drucken=1`);
          }}
        />
      )}
      {printing && (
        <PrintPortal>
          {printing.kind === 'loan' ? <LoanSheet issue={printing} settings={meta.settings} /> : <IssueSheet issue={printing} settings={meta.settings} />}
        </PrintPortal>
      )}
    </div>
  );
}
