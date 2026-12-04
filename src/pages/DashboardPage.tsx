import { materialIdent } from '../../shared/materialInfo';
import { Link } from 'react-router';
import { addDays } from '../../shared/recurrence';
import { ISSUE_KIND_LABELS, type CalendarRange, type CalendarReservation, type DashboardData } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon, type IconName } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { StatusCard } from '../components/StatusIssues';
import { linkTarget, reservationLine, shortDate, timeText } from '../domain/calendarView';
import { handoverTarget } from '../domain/reservations';
import { useApi } from '../lib/api';
import { formatDate, formatQuantity, relativeDays, todayIso } from '../lib/format';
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

/** Tage, die „Nächste Termine“ zeigt (heute steht unter „Heute zu tun“). */
const UPCOMING_DAYS = 7;

export function DashboardPage() {
  const { data, error } = useApi<DashboardData>('/dashboard');
  const { meta, user } = useSession();
  const staff = useCan('staff');
  const today = todayIso();
  const { data: calendar } = useApi<CalendarRange>(`/calendar?from=${today}&to=${addDays(today, UPCOMING_DAYS - 1)}`);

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
              <Link to="/ausgabe" className="btn btn-primary">
                <Icon name="scan" /> Ausgabe &amp; Rücknahme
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
            <Kpi label="Ausgegeben / verliehen" value={data.totals.out} icon="issue" tone="blue" to="/material?status=out" />
            <Kpi label="Vorgemerkt" value={data.totals.reserved ?? 0} icon="bookmark" tone={data.totals.reserved ? 'rose' : 'gray'} to="/material?status=reserved" />
            <Kpi label="Instandsetzung" value={data.totals.unavailable} icon="wrench" tone={data.totals.unavailable ? 'amber' : 'gray'} to="/material?status=repair" />
          </div>

          <TodoCard data={data} calendar={calendar ?? null} today={today} staff={staff} />
          {calendar && <UpcomingCard calendar={calendar} today={today} />}

          <section className="card">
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
        </>
      )}
    </div>
  );
}

/** Farbe der Vormerkungen (wie im Kalender). */
const RESERVATION_COLOR = '#be185d';

type TodoTone = 'danger' | 'warn' | 'info' | 'reserved';

interface TodoItem {
  key: string;
  tone: TodoTone;
  badge: string;
  icon: IconName;
  title: string;
  /** Ziel des Titels. */
  to: string;
  sub: string;
  action?: { label: string; to: string };
  /** Für den Oberflächentest: Nummer der Ausgabeliste. */
  due?: string;
}

const TODO_SHOWN = 12;

/**
 * Heute zu tun: abgelaufene und ablaufende Fristen, nicht ausgegebene und heutige Vormerkungen,
 * fällige Prüfungen, heutige Termine und unterschrittener Mindestbestand – das Dringendste zuerst.
 */
function TodoCard({ data, calendar, today, staff }: { data: DashboardData; calendar: CalendarRange | null; today: string; staff: boolean }) {
  const items: TodoItem[] = [];
  const day = calendar?.days.find((d) => d.date === today);
  const dueItem = (d: DashboardData['due'][number]): TodoItem => ({
    key: `due-${d.id}`,
    tone: d.overdue ? 'danger' : 'warn',
    badge: d.overdue ? 'abgelaufen' : relativeDays(d.dueAt),
    icon: d.kind === 'loan' ? 'loan' : 'list',
    title: `${d.number} · ${ISSUE_KIND_LABELS[d.kind]}`,
    to: `/ausgaben/${d.id}`,
    sub: `${[d.recipients || 'ohne Empfänger', d.unitName, `${d.openLines} offen`].filter(Boolean).join(' · ')} · ${d.kind === 'loan' ? 'Rückgabe' : 'neu unterschreiben'} bis ${formatDate(d.dueAt)}`,
    action: staff ? { label: d.kind === 'loan' ? 'Öffnen' : 'Neu unterschreiben', to: `/ausgaben/${d.id}` } : undefined,
    due: d.number,
  });
  const reservationItem = (r: CalendarReservation, overdue: boolean): TodoItem => ({
    key: `res-${r.id}`,
    tone: overdue ? 'warn' : 'reserved',
    badge: overdue ? 'nicht ausgegeben' : 'heute',
    icon: 'bookmark',
    title: `${r.number} · Vormerkung`,
    to: `/vormerkungen/${r.id}`,
    sub: `${reservationLine(r)}${overdue ? ` · geplant ${formatDate(r.plannedDate)}` : ''}`,
    action: staff ? { label: 'Jetzt ausgeben', to: handoverTarget(r) } : undefined,
  });
  const inspectionItem = (i: { typeId: number; typeName: string; count: number }, overdue: boolean): TodoItem => ({
    key: `insp-${overdue ? 'o' : 't'}-${i.typeId}`,
    tone: overdue ? 'danger' : 'warn',
    badge: overdue ? 'überfällig' : 'heute fällig',
    icon: 'check',
    title: `Prüfung: ${i.typeName}`,
    to: `/pruefungen?${overdue ? 'zeitraum=ueberfaellig&' : ''}pruefart=${i.typeId}`,
    sub: `${i.count} ${i.count === 1 ? 'Gerät' : 'Geräte'}`,
    action: staff ? { label: 'Jetzt prüfen', to: `/pruefungen?ansicht=pruefen&pruefart=${i.typeId}` } : undefined,
  });

  for (const d of data.due.filter((d) => d.overdue)) items.push(dueItem(d));
  for (const r of calendar?.overdue.reservations ?? []) items.push(reservationItem(r, true));
  for (const i of calendar?.overdue.inspections ?? []) items.push(inspectionItem(i, true));
  for (const r of day?.reservations ?? []) items.push(reservationItem(r, false));
  for (const i of day?.inspections ?? []) items.push(inspectionItem(i, false));
  for (const o of day?.events ?? []) {
    const target = o.link ? linkTarget(o.link) : null;
    items.push({
      key: `ev-${o.eventId}-${o.occurrence}`,
      tone: 'info',
      badge: o.startTime ? `${o.startTime} Uhr` : 'heute',
      icon: 'calendar',
      title: o.title,
      to: `/kalender?monat=${today.slice(0, 7)}&tag=${today}`,
      sub: [timeText(o, today), o.location].filter(Boolean).join(' · '),
      action: target && staff ? target : undefined,
    });
  }
  for (const d of data.due.filter((d) => !d.overdue)) items.push(dueItem(d));
  for (const m of data.attention.filter((m) => m.kind === 'bulk' && m.minQuantity !== null && m.quantity <= m.minQuantity))
    items.push({
      key: `low-${m.id}`,
      tone: 'warn',
      badge: 'Mindestbestand',
      icon: 'box',
      title: m.name,
      to: `/material/${m.id}`,
      sub: `${materialIdent(m)} · noch ${formatQuantity(m.quantity)} ${m.unit} (Mindestbestand ${formatQuantity(m.minQuantity ?? 0)})`,
    });

  return (
    <section className="card todo-card" aria-label="Heute zu tun">
      <div className="card-head">
        <h2>
          <Icon name="check" size={18} /> Heute zu tun
          {items.length > 0 && <span className="count-badge">{items.length}</span>}
        </h2>
        {data.due.length > 0 && (
          <Link to="/ausgaben?ansicht=laeuftab" className="link">
            Fristen <Icon name="chevronRight" size={14} />
          </Link>
        )}
      </div>
      {items.length === 0 ? (
        <p className="muted todo-empty">Heute ist nichts zu tun – keine abgelaufenen Fristen, Vormerkungen, fälligen Prüfungen oder Termine.</p>
      ) : (
        <ul className="due-list todo-list">
          {items.slice(0, TODO_SHOWN).map((i) => (
            <li key={i.key} data-due={i.due} className={`todo-${i.tone}`}>
              <span className="todo-icon">
                <Icon name={i.icon} size={16} />
              </span>
              <div className="grow">
                <div className="cell-main">
                  <Link to={i.to}>{i.title}</Link> <span className={`badge ${TODO_BADGE[i.tone]}`}>{i.badge}</span>
                </div>
                {i.sub && <div className="cell-sub">{i.sub}</div>}
              </div>
              {i.action && (
                <Link to={i.action.to} className="btn btn-sm">
                  {i.action.label}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length > TODO_SHOWN && <p className="small muted">und {items.length - TODO_SHOWN} weitere</p>}
    </section>
  );
}

const TODO_BADGE: Record<TodoTone, string> = { danger: 'badge-danger', warn: 'badge-warn', info: 'badge-muted', reserved: 'badge-reserved' };

interface UpcomingItem {
  key: string;
  date: string;
  to: string;
  color: string;
  time: string;
  title: string;
  sub: string;
}

/** Nächste Termine ab morgen: eigene Termine und Vormerkungen. */
function UpcomingCard({ calendar, today }: { calendar: CalendarRange; today: string }) {
  const seen = new Set<string>();
  const items: UpcomingItem[] = [];
  for (const d of calendar.days) {
    if (d.date <= today) continue;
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
    for (const r of d.reservations ?? [])
      items.push({
        key: `v${r.id}`,
        date: d.date,
        to: `/vormerkungen/${r.id}`,
        color: RESERVATION_COLOR,
        time: 'Vormerkung',
        title: `${r.number} · ${r.recipients || (r.kind === 'loan' ? 'Leihe' : 'Ausgabe')}`,
        sub: reservationLine(r),
      });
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
              <span className="upcoming-date">{shortDate(i.date)}</span>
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
