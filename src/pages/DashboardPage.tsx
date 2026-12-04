import { materialIdent } from '../../shared/materialInfo';
import { Link } from 'react-router';
import { addDays } from '../../shared/recurrence';
import { ISSUE_KIND_LABELS, MATERIAL_STATUS_LABELS, MOVEMENT_LABELS, type CalendarRange, type CalendarReservation, type DashboardData, type DueIssue } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon, type IconName } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { StatusCard } from '../components/StatusIssues';
import { reservationLine, shortDate, timeText } from '../domain/calendarView';
import { useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';

function Kpi({ label, value, icon, tone, to }: { label: string; value: number; icon: IconName; tone: string; to: string }) {
  return (
    <Link to={to} className={`kpi kpi-${tone}`}>
      <div className="kpi-icon">
        <Icon name={icon} size={20} />
      </div>
      <div>
        <div className="kpi-value">{value}</div>
        <div className="kpi-label">{label}</div>
      </div>
    </Link>
  );
}

export function DashboardPage() {
  const { data, error } = useApi<DashboardData>('/dashboard');
  const { meta, user } = useSession();
  const staff = useCan('staff');
  const today = todayIso();

  return (
    <div className="page">
      <PageHeader
        title={`Guten ${new Date().getHours() < 11 ? 'Morgen' : new Date().getHours() < 18 ? 'Tag' : 'Abend'}, ${user.displayName.split(' ')[0]}`}
        subtitle={meta.settings.orgName || 'Übersicht über Bestand und Ausgaben'}
        actions={
          staff && (
            <>
              <Link to="/material/neu" className="btn">
                <Icon name="plus" /> Material anlegen
              </Link>
              <Link to="/ruecknahme" className="btn">
                <Icon name="return" /> Rücknahme
              </Link>
              <Link to="/ausgabe" className="btn btn-primary">
                <Icon name="issue" /> Material ausgeben
              </Link>
            </>
          )
        }
      />
      {error && <p className="error-box">{error}</p>}
      <StatusCard />
      {data && (
        <>
          <div className="kpis">
            <Kpi label="Materialien" value={data.totals.materials} icon="box" tone="gray" to="/material" />
            <Kpi label="Verfügbar" value={data.totals.available} icon="check" tone="green" to="/material?status=available" />
            <Kpi label="Ausgegeben (MAL)" value={data.totals.issued} icon="issue" tone="blue" to="/material?status=issued" />
            <Kpi label="Leihe" value={data.totals.loaned} icon="loan" tone="indigo" to="/material?status=loan" />
            <Kpi label="Vorgemerkt" value={data.totals.reserved ?? 0} icon="bookmark" tone={data.totals.reserved ? 'rose' : 'gray'} to="/material?status=reserved" />
            <Kpi label="Instandsetzung" value={data.totals.unavailable} icon="wrench" tone={data.totals.unavailable ? 'amber' : 'gray'} to="/material?status=repair" />
            <Kpi label="Läuft ab" value={data.totals.dueSoon} icon="calendar" tone={data.totals.dueSoon ? 'amber' : 'gray'} to="/ausgaben?ansicht=laeuftab" />
            <Kpi label="Überfällig" value={data.totals.overdue} icon="alert" tone={data.totals.overdue ? 'red' : 'gray'} to="/ausgaben?ansicht=ueberfaellig" />
          </div>

          {data.due.length > 0 && <DueCard due={data.due} staff={staff} />}
          <UpcomingCard today={today} />

          <div className="dash-grid">
            <section className="card span-2">
              <div className="card-head">
                <h2>Aktuell ausgegeben und verliehen</h2>
                <Link to="/ausgaben?ansicht=offen" className="link">
                  Alle offenen <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {data.openLines.length === 0 ? (
                <Empty title="Nichts ausgegeben" text="Alles Material ist im Lager." />
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Material</th>
                      <th>Empfänger / Entleiher</th>
                      <th>Seit</th>
                      <th>Frist</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.openLines.slice(0, 12).map((l) => {
                      const overdue = l.dueAt !== null && l.dueAt < today;
                      return (
                        <tr key={l.id}>
                          <td>
                            <Link to={`/material/${l.materialId}`} className="cell-main">
                              {l.materialName}
                            </Link>
                            <div className="cell-sub">
                              {l.sheetNumber || l.materialNumber}
                              {l.quantity - l.returnedQty !== 1 || l.unit !== 'EA' ? ` · ${formatQuantity(l.quantity - l.returnedQty)} ${l.unit}` : ''}
                            </div>
                          </td>
                          <td>
                            <Link to={`/ausgaben/${l.issueId}`} className="cell-main">
                              {l.recipient || 'ohne Empfänger'}
                            </Link>
                            <div className="cell-sub">
                              {l.issueKind === 'loan' && <span className="badge badge-loan">Leihe</span>}
                              {l.issueNumber}
                            </div>
                          </td>
                          <td>{relativeDays(l.issuedAt)}</td>
                          <td>{l.dueAt ? <span className={overdue ? 'badge badge-danger' : ''}>{formatDate(l.dueAt)}</span> : <span className="muted">–</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h2>Benötigt Aufmerksamkeit</h2>
                {data.totals.inspectionDue > 0 && (
                  <Link to="/pruefungen" className="link">
                    Prüfungen fällig <Icon name="chevronRight" size={14} />
                  </Link>
                )}
              </div>
              {data.attention.length === 0 ? (
                <Empty title="Alles in Ordnung" text="Nichts in Instandsetzung, keine fälligen Prüfungen, kein Mindestbestand unterschritten." />
              ) : (
                <ul className="mini-list">
                  {data.attention.slice(0, 10).map((m) => {
                    const reason =
                      m.status !== 'active'
                        ? MATERIAL_STATUS_LABELS[m.status]
                        : m.inspectionDue && m.inspectionDue <= todayIso(30)
                          ? `Prüfung ${m.inspectionDue < today ? 'überfällig' : 'fällig'}: ${formatDate(m.inspectionDue)}`
                          : `Mindestbestand: ${formatQuantity(m.quantity)} ${m.unit}`;
                    return (
                      <li key={m.id}>
                        <Link to={`/material/${m.id}`}>
                          <strong>{m.name}</strong>
                          <span>
                            {materialIdent(m)} · {reason}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="card span-3">
              <div className="card-head">
                <h2>Letzte Bewegungen</h2>
                <Link to="/bewegungen" className="link">
                  Alle Bewegungen <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {data.recent.length === 0 ? (
                <Empty title="Noch keine Bewegungen" />
              ) : (
                <table className="table compact">
                  <tbody>
                    {data.recent.map((m) => (
                      <tr key={m.id}>
                        <td className="nowrap muted">{formatDateTime(m.at)}</td>
                        <td>
                          <span className={`mv mv-${m.type}`}>{MOVEMENT_LABELS[m.type]}</span>
                        </td>
                        <td>
                          {m.materialId ? <Link to={`/material/${m.materialId}`}>{m.materialName}</Link> : m.materialName}{' '}
                          <span className="muted">{m.materialIdent}</span>
                        </td>
                        <td>{m.recipient}</td>
                        <td className="muted">{m.userName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

const UPCOMING_DAYS = 7;
/** Farbe der Vormerkungen (wie im Kalender). */
const RESERVATION_COLOR = '#be185d';

interface UpcomingItem {
  key: string;
  date: string;
  to: string;
  color: string;
  time: string;
  title: string;
  sub: string;
}

/** Nächste Termine: eigene Termine und Vormerkungen (nicht ausgegebene stehen bei heute). */
function UpcomingCard({ today }: { today: string }) {
  const { data } = useApi<CalendarRange>(`/calendar?from=${today}&to=${addDays(today, UPCOMING_DAYS - 1)}`);
  if (!data) return null;
  const seen = new Set<string>();
  const items: UpcomingItem[] = [];
  const reservation = (r: CalendarReservation, date: string, overdue: boolean): UpcomingItem => ({
    key: `v${r.id}`,
    date,
    to: `/vormerkungen/${r.id}`,
    color: RESERVATION_COLOR,
    time: overdue ? `nicht ausgegeben (${shortDate(r.plannedDate)})` : 'Vormerkung',
    title: `${r.number} · ${r.recipients || (r.kind === 'loan' ? 'Leihe' : 'Ausgabe')}`,
    sub: reservationLine(r),
  });
  for (const r of data.overdue.reservations ?? []) items.push(reservation(r, today, true));
  for (const d of data.days) {
    for (const o of d.events) {
      const key = `${o.eventId}-${o.occurrence}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        key,
        date: d.date,
        to: `/kalender?monat=${d.date.slice(0, 7)}&tag=${d.date}`,
        color: o.color,
        time: timeText(o, d.date),
        title: o.title,
        sub: o.location,
      });
    }
    for (const r of d.reservations ?? []) items.push(reservation(r, d.date, false));
  }
  if (!items.length) return null;
  return (
    <section className="card upcoming-card" aria-label="Nächste Termine">
      <div className="card-head">
        <h2>Nächste Termine</h2>
        <Link to="/kalender?ansicht=liste" className="link">
          Kalender <Icon name="chevronRight" size={14} />
        </Link>
      </div>
      <ul className="upcoming-list">
        {items.slice(0, 8).map((i) => (
          <li key={i.key}>
            <Link to={i.to} style={{ ['--c' as string]: i.color }}>
              <span className="upcoming-date">{i.date === today ? 'Heute' : shortDate(i.date)}</span>
              <span className="upcoming-time">{i.time}</span>
              <strong>{i.title}</strong>
              {i.sub && <span className="muted">{i.sub}</span>}
            </Link>
          </li>
        ))}
      </ul>
      {items.length > 8 && <p className="small muted">und {items.length - 8} weitere</p>}
    </section>
  );
}

/** Erinnerung: Ausgabelisten neu unterschreiben lassen, Leihen zurückfordern. */
function DueCard({ due, staff }: { due: DueIssue[]; staff: boolean }) {
  const { meta } = useSession();
  return (
    <section className="card highlight due-card" aria-label="Fristen">
      <div className="card-head">
        <h2>
          <Icon name="calendar" size={18} /> Fristen laufen ab
        </h2>
        <Link to="/ausgaben?ansicht=laeuftab" className="link">
          Alle anzeigen
        </Link>
      </div>
      <p className="small muted">
        Ausgabelisten müssen nach {meta.settings.issueDueWeeks ?? 6} Wochen neu unterschrieben werden. Angezeigt wird alles, was in den nächsten{' '}
        {meta.settings.dueReminderDays ?? 7} Tagen abläuft oder schon abgelaufen ist.
      </p>
      <ul className="due-list">
        {due.slice(0, 8).map((d) => (
          <li key={d.id} data-due={d.number}>
            <span className={`badge ${d.overdue ? 'badge-danger' : 'badge-warn'}`}>{d.overdue ? 'abgelaufen' : relativeDays(d.dueAt)}</span>
            <div className="grow">
              <div className="cell-main">
                <Link to={`/ausgaben/${d.id}`}>{d.number}</Link> <span className="muted small">{ISSUE_KIND_LABELS[d.kind]}</span>
              </div>
              <div className="cell-sub">
                {[d.recipients || 'ohne Empfänger', d.unitName, `${d.openLines} offen`].filter(Boolean).join(' · ')} · {d.kind === 'loan' ? 'Rückgabe' : 'neu unterschreiben'} bis{' '}
                {formatDate(d.dueAt)}
              </div>
            </div>
            {staff && (
              <Link to={`/ausgaben/${d.id}`} className="btn btn-sm">
                {d.kind === 'loan' ? 'Öffnen' : 'Neu unterschreiben'}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
