/**
 * Vormerkungen: Ausgaben und Leihen für einen späteren Tag. Liste (offene zuerst, nach Ausgabetag) und
 * Einzelansicht mit „Jetzt ausgeben“, „Ändern“ und „Stornieren“. Angelegt werden Vormerkungen auf der
 * Ausgabe- bzw. Leihe-Seite („Ausgabe am“ in der Zukunft).
 */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ISSUE_KIND_LABELS, type Material, type Reservation } from '../../shared/types';
import { AvailabilityBadge, Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { OverviewTabs } from '../components/OverviewTabs';
import { confirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';
import { availability } from '../domain/availability';
import { editTarget, handoverTarget, reservationState } from '../domain/reservations';
import { apiPost, errorText, useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';

const VIEWS = [
  { key: 'offen', label: 'Offen', status: 'open' },
  { key: 'ausgegeben', label: 'Ausgegeben', status: 'issued' },
  { key: 'storniert', label: 'Storniert', status: 'cancelled' },
  { key: 'alle', label: 'Alle', status: 'all' },
] as const;

const lineCount = (n: number) => `${n} ${n === 1 ? 'Zeile' : 'Zeilen'}`;

export function ReservationsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const staff = useCan('staff');
  const view = VIEWS.find((v) => v.key === params.get('ansicht')) ?? VIEWS[0];
  const search = params.get('suche') ?? '';
  const { data, error, loading } = useApi<Reservation[]>(`/reservations?status=${view.status}&search=${encodeURIComponent(search)}`);
  const list = data ?? [];
  const today = todayIso();

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="page">
      <OverviewTabs />
      <PageHeader
        title="Vormerkungen"
        subtitle="Ausgaben und Leihen für einen späteren Tag. Das Material bleibt bis dahin verfügbar und ist als vorgemerkt gekennzeichnet; gebucht wird erst bei der Ausgabe."
        actions={
          staff && (
            <>
              <Link to="/ausgabe?vormerken=1&leihe=1" className="btn">
                <Icon name="loan" /> Leihe vormerken
              </Link>
              <Link to="/ausgabe?vormerken=1" className="btn btn-primary">
                <Icon name="bookmark" /> Ausgabe vormerken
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
            placeholder="Nummer, Empfänger, Zweck, Material …"
            value={search}
            onChange={(e) => setParam('suche', e.target.value)}
            aria-label="Vormerkungen durchsuchen"
          />
        </div>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && list.length === 0 ? (
          <Empty
            title="Keine Vormerkungen"
            text={
              search
                ? 'Keine Treffer für die Suche.'
                : view.key === 'offen'
                  ? 'Zum Vormerken auf „Material ausgeben“ bzw. „Material verleihen“ bei „Ausgabe am“ einen späteren Tag wählen.'
                  : 'In dieser Ansicht gibt es derzeit nichts.'
            }
          />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Ausgabe am</th>
                <th>Empfänger / Entleiher</th>
                <th>Material</th>
                <th>Rückgabe</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const state = reservationState(r);
                return (
                  <tr key={r.id} onClick={() => navigate(`/vormerkungen/${r.id}`)}>
                    <td className="mono nowrap">
                      <Link to={`/vormerkungen/${r.id}`} onClick={(e) => e.stopPropagation()}>
                        {r.number}
                      </Link>
                      <div className="cell-sub">
                        <span className={`badge ${r.kind === 'loan' ? 'badge-loan' : 'badge-muted'}`}>{ISSUE_KIND_LABELS[r.kind]}</span>
                      </div>
                    </td>
                    <td className={`nowrap ${r.status === 'open' && r.plannedDate < today ? 'text-danger' : ''}`}>
                      {formatDate(r.plannedDate)}
                      {r.status === 'open' && <div className="cell-sub">{relativeDays(r.plannedDate)}</div>}
                    </td>
                    <td>
                      <div className="cell-main">{r.recipients || <span className="muted">ohne Empfänger</span>}</div>
                      <div className="cell-sub">{[r.unitName, r.purpose].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td>
                      <div className="cell-main">{lineCount(r.lines.length)}</div>
                      <div className="cell-sub">
                        {r.lines
                          .slice(0, 4)
                          .map((l) => l.materialIdent || l.materialName)
                          .join(', ')}
                        {r.lines.length > 4 && ' …'}
                      </div>
                    </td>
                    <td className="nowrap">{r.returnDate ? formatDate(r.returnDate) : '—'}</td>
                    <td>
                      <span className={`badge badge-${state.tone}`}>{state.label}</span>
                      {r.issueNumber && <div className="cell-sub">als {r.issueNumber}</div>}
                    </td>
                    <td className="right nowrap">
                      {staff && r.status === 'open' && r.plannedDate <= today && (
                        <Link to={handoverTarget(r)} className="btn btn-sm btn-primary" onClick={(e) => e.stopPropagation()}>
                          Jetzt ausgeben
                        </Link>
                      )}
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

export function ReservationDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const staff = useCan('staff');
  const { meta } = useSession();
  const { data: r, error } = useApi<Reservation>(`/reservations/${id}`);
  const ids = (r?.lines ?? []).map((l) => l.materialId).filter((x): x is number => x !== null);
  const { data: materials } = useApi<Material[]>(ids.length ? `/materials?ids=${ids.join(',')}` : null);
  const [busy, setBusy] = useState(false);

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!r) return <div className="page muted">Lädt …</div>;

  const state = reservationState(r);
  const loan = r.kind === 'loan';
  const today = todayIso();
  const byId = new Map((materials ?? []).map((m) => [m.id, m]));
  const notReady = r.lines.filter((l) => {
    const m = l.materialId ? byId.get(l.materialId) : undefined;
    return m && availability(m).available < l.quantity;
  }).length;

  const cancel = async () => {
    const reason = window.prompt(`Vormerkung ${r.number} stornieren? Optional einen Grund eintragen:`, '');
    if (reason === null) return;
    setBusy(true);
    try {
      await apiPost(`/reservations/${r.id}/cancel`, { reason });
      toast(`Vormerkung ${r.number} storniert.`);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handover = () => {
    if (r.plannedDate > today && !confirmDialog(`Die Vormerkung ist für den ${formatDate(r.plannedDate)}. Schon heute ausgeben?`)) return;
    navigate(handoverTarget(r));
  };

  const accessoryText = (l: Reservation['lines'][number]) =>
    l.accessories
      .filter((a) => a.qty > 0)
      .map((a) => `${a.qty} ${meta.accessoryTypes.find((t) => t.id === a.typeId)?.short ?? 'Zubehör'}`)
      .join(', ');

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/vormerkungen" className="back-link">
            <Icon name="chevronLeft" size={16} /> Vormerkungen
          </Link>
        }
        title={
          <>
            Vormerkung <span className="title-number">{r.number}</span> <span className={`badge badge-${state.tone}`}>{state.label}</span>
          </>
        }
        subtitle={`${loan ? 'Leihe' : 'Ausgabe'} am ${formatDate(r.plannedDate)}${r.returnDate ? ` · ${loan ? 'Rückgabe bis' : 'voraussichtlich zurück'} ${formatDate(r.returnDate)}` : ''}`}
        actions={
          staff &&
          r.status === 'open' && (
            <div className="reservation-actions">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void cancel()}>
                <Icon name="x" /> Stornieren
              </button>
              <Link to={editTarget(r)} className="btn">
                <Icon name="edit" /> Ändern
              </Link>
              <button type="button" className="btn btn-primary" onClick={handover}>
                <Icon name={loan ? 'loan' : 'issue'} /> Jetzt ausgeben
              </button>
            </div>
          )
        }
      />
      {r.status === 'open' && r.plannedDate < today && (
        <p className="warn-box">
          <Icon name="alert" size={18} /> Der Ausgabetag ({formatDate(r.plannedDate)}) ist vorbei. Bitte ausgeben, auf einen neuen Tag ändern oder stornieren.
        </p>
      )}
      {r.status === 'issued' && r.issueId && (
        <p className="info-box ok">
          <Icon name="check" size={18} /> Ausgegeben am {formatDateTime(r.closedAt)} von {r.closedBy} als{' '}
          <Link to={`/ausgaben/${r.issueId}`}>{r.issueNumber || 'Ausgabe'}</Link>.
        </p>
      )}
      {r.status === 'open' && notReady > 0 && (
        <p className="warn-box">
          <Icon name="alert" size={18} /> {notReady === 1 ? 'Ein Material ist' : `${notReady} Materialien sind`} derzeit nicht verfügbar (ausgegeben oder in Instandsetzung) und muss bis
          zum Ausgabetag zurück sein – oder bei der Ausgabe durch ein gleichartiges Gerät ersetzt werden.
        </p>
      )}
      <section className="card">
        <dl className="reservation-facts">
          <div>
            <dt>Art</dt>
            <dd>{loan ? 'Leihe' : 'Ausgabe'}</dd>
          </div>
          <div>
            <dt>{loan ? 'Leihe ab' : 'Ausgabe am'}</dt>
            <dd>
              {formatDate(r.plannedDate)} {r.status === 'open' && <span className="muted small">({relativeDays(r.plannedDate)})</span>}
            </dd>
          </div>
          <div>
            <dt>{loan ? 'Rückgabe bis' : 'Voraussichtlich zurück'}</dt>
            <dd>{r.returnDate ? formatDate(r.returnDate) : '—'}</dd>
          </div>
          <div>
            <dt>{loan ? 'Entleiher' : 'Empfänger'}</dt>
            <dd>{r.recipients || '—'}</dd>
          </div>
          <div>
            <dt>{loan ? 'Verleihende Einheit' : 'Einheit/Teileinheit'}</dt>
            <dd>{r.unitName || '—'}</dd>
          </div>
          <div>
            <dt>Zweck / Einsatz</dt>
            <dd>{r.purpose || '—'}</dd>
          </div>
          <div>
            <dt>Angelegt</dt>
            <dd>
              {formatDateTime(r.createdAt)} · {r.createdBy}
            </dd>
          </div>
          {r.updatedAt !== r.createdAt && (
            <div>
              <dt>Zuletzt geändert</dt>
              <dd>
                {formatDateTime(r.updatedAt)} · {r.updatedBy}
              </dd>
            </div>
          )}
          {r.status === 'cancelled' && (
            <div>
              <dt>Storniert</dt>
              <dd>
                {formatDateTime(r.closedAt)} · {r.closedBy}
              </dd>
            </div>
          )}
        </dl>
        {r.note && <p className="pre-line small">{r.note}</p>}
      </section>
      <section className="card flush">
        <div className="card-head pad">
          <h2>Vorgemerktes Material</h2>
          <span className="muted small">{lineCount(r.lines.length)}</span>
        </div>
        <table className="table reservation-lines">
          <thead>
            <tr>
              <th>Material</th>
              <th className="num">Menge</th>
              {!loan && <th>Empfänger</th>}
              <th>Zubehör</th>
              {r.status === 'open' && <th>Derzeit</th>}
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => {
              const m = l.materialId ? byId.get(l.materialId) : undefined;
              return (
                <tr key={l.id}>
                  <td>
                    <div className="cell-main">{l.materialId ? <Link to={`/material/${l.materialId}`}>{l.materialName}</Link> : l.materialName}</div>
                    <div className="cell-sub mono">{l.materialIdent}</div>
                  </td>
                  <td className="num nowrap">
                    {formatQuantity(l.quantity)} {l.unit}
                  </td>
                  {!loan && <td>{l.recipient || <span className="muted">—</span>}</td>}
                  <td>{accessoryText(l) || <span className="muted">—</span>}</td>
                  {r.status === 'open' && <td>{m ? <AvailabilityBadge material={m} reservation={false} /> : <span className="muted">gelöscht</span>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
