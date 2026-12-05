/**
 * Kalender: eigene Termine (auch wiederkehrend), Fristen der Ausgabelisten und Leihen, Vormerkungen,
 * fällige Prüfungen und Feiertage – je Tag zusammengefasst. Monatsansicht mit Tagesdetails und Liste.
 * Termine anlegen und ändern dürfen Administratoren, ansehen alle.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { addDays, diffDays, isDate, isoWeek, WEEKDAY_SHORT } from '../../shared/recurrence';
import type { CalendarOccurrence, CalendarRange, CalendarReservation, DueInspection } from '../../shared/types';
import { Empty } from '../components/Badges';
import { CALENDAR_MONTH_PAGE, CalendarListSheet, CalendarMonthSheet } from '../components/CalendarSheet';
import { EventDialog, type EventTarget } from '../components/EventDialog';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { PrintPortal } from '../components/PrintPortal';
import { useToast } from '../components/Toast';
import {
  applyFilters,
  dateDe,
  FILTER_LABELS,
  inspectionCount,
  isEmptyDay,
  issuesText,
  linkTarget,
  linkText,
  loadFilters,
  longDate,
  monthRange,
  monthTitle,
  reservationLine,
  reservationsText,
  saveFilters,
  shiftMonth,
  spanText,
  timeText,
  type CalendarFilters,
  type ShownDay,
} from '../domain/calendarView';
import { handoverTarget } from '../domain/reservations';
import { useApi } from '../lib/api';
import { todayIso } from '../lib/format';
import { A4_PAGE, printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';

/** Liste: 4 Wochen ab dem gewählten Tag. */
const LIST_DAYS = 28;
/** So viele Einträge passen in ein Feld der Monatsansicht. */
const MAX_CHIPS = 3;

type View = 'monat' | 'liste';

function relative(date: string, today: string): string {
  const n = diffDays(today, date);
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  if (n === -1) return 'gestern';
  return n > 0 ? `in ${n} Tagen` : `vor ${-n} Tagen`;
}

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const { meta } = useSession();
  const admin = useCan('admin');
  const toast = useToast();
  const today = todayIso();

  const view: View = params.get('ansicht') === 'liste' ? 'liste' : 'monat';
  const monthParam = params.get('monat') ?? '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7);
  const startParam = params.get('ab') ?? '';
  const listStart = isDate(startParam) ? startParam : today;
  const grid = monthRange(month);
  const range = view === 'monat' ? { from: grid.from, to: grid.to } : { from: listStart, to: addDays(listStart, LIST_DAYS - 1) };
  const dayParam = params.get('tag') ?? '';
  const selected = isDate(dayParam) && dayParam >= range.from && dayParam <= range.to ? dayParam : today.slice(0, 7) === month ? today : grid.first;

  const [filters, setFiltersState] = useState<CalendarFilters>(loadFilters);
  const [dialog, setDialog] = useState<EventTarget | null>(null);
  const { data, error } = useApi<CalendarRange>(`/calendar?from=${range.from}&to=${range.to}`);
  const days = useMemo(
    () => (data && data.from === range.from && data.to === range.to ? applyFilters(data, filters) : null),
    [data, filters, range.from, range.to],
  );

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const setFilter = (key: keyof CalendarFilters, value: boolean) => {
    const next = { ...filters, [key]: value };
    setFiltersState(next);
    saveFilters(next);
  };

  const move = (step: number) => {
    if (view === 'monat') update({ monat: shiftMonth(month, step), tag: null });
    else update({ ab: addDays(listStart, step * LIST_DAYS) });
  };
  const goToday = () => update({ monat: null, ab: null, tag: null });
  const select = (date: string) => {
    if (date.slice(0, 7) !== month) update({ monat: date.slice(0, 7), tag: date });
    else update({ tag: date });
  };

  const onDone = (message: string) => {
    setDialog(null);
    toast(message);
  };

  const page = view === 'monat' ? CALENDAR_MONTH_PAGE : A4_PAGE;
  const print = async () => {
    const r = await printPages(page);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };
  const pdf = async () => {
    const name = view === 'monat' ? `Kalender_${month}.pdf` : `Termine_${range.from}_bis_${range.to}.pdf`;
    const file = await savePdf({ ...page, defaultName: name });
    if (file) toast(`Gespeichert: ${file}`);
  };

  const title = view === 'monat' ? monthTitle(month) : `${dateDe(range.from)} – ${dateDe(range.to)}`;
  const selectedDay = days?.get(selected);
  const isCurrent = view === 'monat' ? month === today.slice(0, 7) : listStart === today;

  return (
    <div className="page calendar-page">
      <PageHeader
        title="Kalender"
        subtitle="Termine, Fristen der Ausgabelisten und Leihen, Vormerkungen, fällige Prüfungen und Feiertage – je Tag zusammengefasst."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void pdf()} disabled={!days}>
              <Icon name="download" /> PDF
            </button>
            <button type="button" className="btn" onClick={() => void print()} disabled={!days}>
              <Icon name="printer" /> {view === 'monat' ? 'Monat drucken' : 'Liste drucken'}
            </button>
            {admin && (
              <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: 'new', date: view === 'monat' ? selected : today })}>
                <Icon name="plus" /> Neuer Termin
              </button>
            )}
          </>
        }
      />
      {error && <p className="error-box">{error}</p>}

      <div className="page-tabs" role="tablist" aria-label="Ansicht">
        {(['monat', 'liste'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            className={`page-tab${view === v ? ' active' : ''}`}
            onClick={() => update({ ansicht: v === 'monat' ? null : v, ab: null })}
          >
            <Icon name={v === 'monat' ? 'calendar' : 'list'} size={16} />
            {v === 'monat' ? 'Monat' : 'Liste'}
          </button>
        ))}
      </div>

      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="icon-btn" onClick={() => move(-1)} aria-label={view === 'monat' ? 'Vorheriger Monat' : 'Frühere Termine'}>
            <Icon name="chevronLeft" />
          </button>
          <h2 className="cal-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={() => move(1)} aria-label={view === 'monat' ? 'Nächster Monat' : 'Spätere Termine'}>
            <Icon name="chevronRight" />
          </button>
          <button type="button" className="btn btn-sm" onClick={goToday} disabled={isCurrent && (view === 'liste' || selected === today)}>
            Heute
          </button>
        </div>
        <div className="cal-filters" role="group" aria-label="Anzeigen">
          {(Object.keys(FILTER_LABELS) as (keyof CalendarFilters)[]).map((key) => (
            <label key={key} className={`cal-filter kind-${key}`}>
              <input type="checkbox" checked={filters[key]} onChange={(e) => setFilter(key, e.target.checked)} />
              <span>{FILTER_LABELS[key]}</span>
            </label>
          ))}
        </div>
      </div>

      {!days ? (
        <p className="muted">Lädt …</p>
      ) : view === 'monat' ? (
        <div className="cal-layout">
          <MonthGrid
            month={month}
            from={range.from}
            to={range.to}
            days={days}
            today={today}
            selected={selected}
            onSelect={select}
            onNew={admin ? (date) => setDialog({ kind: 'new', date }) : undefined}
          />
          <aside className="card cal-day-panel" aria-label="Ausgewählter Tag">
            {selectedDay && (
              <DayDetails
                day={selectedDay}
                today={today}
                onEdit={admin ? (o) => setDialog({ kind: 'edit', eventId: o.eventId, occurrence: o }) : undefined}
                onNew={admin ? () => setDialog({ kind: 'new', date: selected }) : undefined}
              />
            )}
          </aside>
        </div>
      ) : (
        <ListView days={[...days.values()]} today={today} onEdit={admin ? (o) => setDialog({ kind: 'edit', eventId: o.eventId, occurrence: o }) : undefined} />
      )}

      {dialog && <EventDialog target={dialog} onClose={() => setDialog(null)} onDone={onDone} />}

      {days && (
        <PrintPortal>
          {view === 'monat' ? (
            <CalendarMonthSheet month={month} from={range.from} to={range.to} days={days} today={today} filters={filters} settings={meta.settings} />
          ) : (
            <CalendarListSheet from={range.from} to={range.to} days={[...days.values()]} filters={filters} settings={meta.settings} />
          )}
        </PrintPortal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monat
// ---------------------------------------------------------------------------

function dayLabel(d: ShownDay): string {
  const parts = [longDate(d.date)];
  if (d.holidays.length) parts.push(d.holidays.join(', '));
  if (d.events.length) parts.push(`${d.events.length} ${d.events.length === 1 ? 'Termin' : 'Termine'}`);
  if (d.issues.length) parts.push(`Frist: ${issuesText(d.issues.length, false)}`);
  if (d.loans.length) parts.push(`Rückgabe: ${issuesText(d.loans.length, true)}`);
  if (d.reservations.length) parts.push(reservationsText(d.reservations.length));
  if (d.inspections.length) parts.push(`${inspectionCount(d.inspections)} Prüfungen fällig`);
  if (d.overdue) parts.push('Überfälliges');
  return parts.join(' – ');
}

function MonthGrid({
  month,
  from,
  to,
  days,
  today,
  selected,
  onSelect,
  onNew,
}: {
  month: string;
  from: string;
  to: string;
  days: Map<string, ShownDay>;
  today: string;
  selected: string;
  onSelect: (date: string) => void;
  onNew?: (date: string) => void;
}) {
  const weeks: string[][] = [];
  for (let d = from; d <= to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return (
    <div className="cal-month card" aria-label={monthTitle(month)}>
      <div className="cal-row cal-head">
        <div className="cal-kw" title="Kalenderwoche">
          KW
        </div>
        {WEEKDAY_SHORT.map((w, i) => (
          <div key={w} className={`cal-wd${i >= 5 ? ' weekend' : ''}`}>
            {w}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="cal-row">
          <div className="cal-kw">{isoWeek(week[0]!)}</div>
          {week.map((date, i) => {
            const d = days.get(date);
            if (!d) return <div key={date} className="cal-day" />;
            const overdueCount = d.overdue
              ? d.overdue.issues.length + d.overdue.loans.length + d.overdue.reservations.length + inspectionCount(d.overdue.inspections)
              : 0;
            const chips = d.events.slice(0, MAX_CHIPS);
            const classes = [
              'cal-day',
              date.slice(0, 7) !== month && 'other',
              i >= 5 && 'weekend',
              d.holidays.length && 'holiday',
              date === today && 'today',
              date === selected && 'selected',
              date < today && 'past',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={date}
                type="button"
                className={classes}
                onClick={() => onSelect(date)}
                onDoubleClick={onNew ? () => onNew(date) : undefined}
                aria-pressed={date === selected}
                aria-label={dayLabel(d)}
                title={onNew ? 'Doppelklick: neuer Termin an diesem Tag' : undefined}
              >
                <span className="cal-day-top">
                  <span className="cal-num">{Number(date.slice(8, 10))}</span>
                  {d.holidays.length > 0 && <span className="cal-holiday">{d.holidays.join(', ')}</span>}
                </span>
                {overdueCount > 0 && <span className="cal-chip kind-overdue">{overdueCount} überfällig</span>}
                {chips.map((o) => (
                  <span
                    key={`${o.eventId}-${o.occurrence}`}
                    className={`cal-chip kind-event${o.date !== date ? ' cont' : ''}`}
                    style={{ ['--c' as string]: o.color }}
                  >
                    {o.startTime && o.date === date && <span className="cal-chip-time">{o.startTime}</span>}
                    <span className="cal-chip-text">{o.title}</span>
                  </span>
                ))}
                {d.events.length > MAX_CHIPS && <span className="cal-more">+ {d.events.length - MAX_CHIPS} weitere</span>}
                {d.issues.length > 0 && <span className="cal-chip kind-issues">{issuesText(d.issues.length, false)}</span>}
                {d.loans.length > 0 && <span className="cal-chip kind-loans">{issuesText(d.loans.length, true)}</span>}
                {d.reservations.length > 0 && <span className="cal-chip kind-reservations">{reservationsText(d.reservations.length)}</span>}
                {d.inspections.length > 0 && <span className="cal-chip kind-inspections">{inspectionCount(d.inspections)} Prüf.</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

function ListView({ days, today, onEdit }: { days: ShownDay[]; today: string; onEdit?: (o: CalendarOccurrence) => void }) {
  const shown = days.filter((d) => !isEmptyDay(d));
  if (!shown.length) return <Empty title="Keine Einträge" text="In diesem Zeitraum gibt es keine Termine, Fristen oder Feiertage." />;
  return (
    <div className="cal-list">
      {shown.map((d) => (
        <section key={d.date} className={`card cal-list-day${d.date === today ? ' today' : ''}`}>
          <DayDetails day={d} today={today} onEdit={onEdit} compact />
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tag
// ---------------------------------------------------------------------------

function DayDetails({
  day,
  today,
  onEdit,
  onNew,
  compact,
}: {
  day: ShownDay;
  today: string;
  onEdit?: (o: CalendarOccurrence) => void;
  onNew?: () => void;
  compact?: boolean;
}) {
  const empty = !day.events.length && !day.issues.length && !day.loans.length && !day.reservations.length && !day.inspections.length && !day.overdue;
  return (
    <div className="cal-details">
      <div className="cal-details-head">
        <div>
          <h2>{longDate(day.date)}</h2>
          <span className="small muted">
            KW {isoWeek(day.date)} · {relative(day.date, today)}
          </span>
          {day.holidays.length > 0 && <div className="cal-holiday-line">{day.holidays.join(', ')}</div>}
        </div>
        {onNew && (
          <button type="button" className="btn btn-sm" onClick={onNew}>
            <Icon name="plus" size={15} /> Termin
          </button>
        )}
      </div>

      {day.overdue && <OverdueBlock day={day} />}

      {day.events.length > 0 && (
        <div className="cal-block">
          {!compact && <h3>Termine</h3>}
          {day.events.map((o) => (
            <EventItem key={`${o.eventId}-${o.occurrence}`} o={o} date={day.date} onEdit={onEdit} />
          ))}
        </div>
      )}

      {(day.issues.length > 0 || day.loans.length > 0) && (
        <div className="cal-block">
          <h3>Fristen</h3>
          <ul className="cal-due-list">
            {[...day.issues, ...day.loans].map((i) => (
              <li key={i.id} className={`cal-due kind-${i.kind === 'loan' ? 'loans' : 'issues'}`}>
                <Link to={`/ausgaben/${i.id}`} className="mono">
                  {i.number}
                </Link>
                <span>
                  {i.kind === 'loan' ? 'Leihe zurück' : 'neu unterschreiben'}
                  {i.recipients && ` · ${i.recipients}`}
                </span>
                <span className="small muted">{i.openLines} offen</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {day.reservations.length > 0 && (
        <div className="cal-block">
          <h3>Vormerkungen</h3>
          <ul className="cal-due-list">
            {day.reservations.map((r) => (
              <ReservationItem key={r.id} r={r} today={today} />
            ))}
          </ul>
        </div>
      )}

      {day.inspections.length > 0 && (
        <div className="cal-block">
          <h3>Prüfungen fällig</h3>
          {day.inspections.map((i) => (
            <InspectionDue key={i.typeId} date={day.date} typeId={i.typeId} typeName={i.typeName} count={i.count} />
          ))}
        </div>
      )}

      {empty && !compact && <p className="muted small cal-empty">Keine Termine und Fristen{day.holidays.length ? '' : ' an diesem Tag'}.</p>}
    </div>
  );
}

function EventItem({ o, date, onEdit }: { o: CalendarOccurrence; date: string; onEdit?: (o: CalendarOccurrence) => void }) {
  const { meta } = useSession();
  const staff = useCan('staff');
  const target = o.link ? linkTarget(o.link) : null;
  const span = spanText(o);
  return (
    <div className="cal-event" style={{ ['--c' as string]: o.color }}>
      <div className="cal-event-main">
        <span className="cal-event-time">{timeText(o, date)}</span>
        <strong className="cal-event-title">{o.title}</strong>
        <span className="cal-event-meta small">
          {[o.location, span].filter(Boolean).join(' · ')}
          {o.recurring && (
            <span className="cal-repeat">
              <Icon name="refresh" size={12} /> {o.repeatText}
            </span>
          )}
          {o.changed && <span className="badge badge-warn">einzeln geändert</span>}
        </span>
        {o.note && <p className="cal-event-note">{o.note}</p>}
        {o.link && <span className="small muted">{linkText(o.link, meta)}</span>}
      </div>
      <div className="cal-event-actions">
        {target && staff && (
          <Link to={target.to} className="btn btn-sm btn-primary">
            {target.label}
          </Link>
        )}
        {o.link?.type === 'inspection' && !staff && (
          <Link to={`/pruefungen?pruefart=${o.link.typeId}`} className="btn btn-sm">
            Fällige Prüfungen
          </Link>
        )}
        {onEdit && (
          <button type="button" className="btn btn-sm" onClick={() => onEdit(o)} aria-label={`„${o.title}“ bearbeiten`}>
            <Icon name="edit" size={15} /> Bearbeiten
          </button>
        )}
      </div>
    </div>
  );
}

function InspectionDue({ date, typeId, typeName, count }: { date: string; typeId: number; typeName: string; count: number }) {
  const staff = useCan('staff');
  const [open, setOpen] = useState(false);
  const { data } = useApi<DueInspection[]>(open ? `/inspections/due?typeId=${typeId}&until=${date}` : null);
  const list = data?.filter((d) => d.nextDue === date);
  return (
    <div className="cal-due-block">
      <div className="cal-due kind-inspections">
        <button type="button" className="link-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name="chevronRight" size={14} className={open ? 'rot-90' : undefined} /> {typeName}: {count} {count === 1 ? 'Gerät' : 'Geräte'}
        </button>
        {staff && (
          <Link to={`/pruefungen?ansicht=pruefen&pruefart=${typeId}`} className="btn btn-sm">
            Jetzt prüfen
          </Link>
        )}
      </div>
      {open && (
        <ul className="cal-devices">
          {!list && <li className="muted">Lädt …</li>}
          {list?.map((d) => (
            <li key={d.materialId}>
              <Link to={`/material/${d.materialId}`} className="mono">
                {d.materialIdent}
              </Link>{' '}
              {d.materialName}
              {d.issued && <span className="badge badge-out">ausgegeben</span>}
            </li>
          ))}
          {list && list.length === 0 && <li className="muted">Keine Geräte (mehr) fällig.</li>}
        </ul>
      )}
    </div>
  );
}

function ReservationItem({ r, today }: { r: CalendarReservation; today: string }) {
  const staff = useCan('staff');
  return (
    <li className="cal-due kind-reservations">
      <Link to={`/vormerkungen/${r.id}`} className="mono">
        {r.number}
      </Link>
      <span>{reservationLine(r)}</span>
      {staff && r.plannedDate <= today && (
        <Link to={handoverTarget(r)} className="btn btn-sm">
          Jetzt ausgeben
        </Link>
      )}
    </li>
  );
}

function OverdueBlock({ day }: { day: ShownDay }) {
  const o = day.overdue!;
  return (
    <div className="cal-block cal-overdue">
      <h3>Überfällig</h3>
      <ul className="cal-due-list">
        {[...o.issues, ...o.loans].map((i) => (
          <li key={i.id} className="cal-due kind-overdue">
            <Link to={`/ausgaben/${i.id}`} className="mono">
              {i.number}
            </Link>
            <span>
              {i.kind === 'loan' ? 'Leihe' : 'Ausgabeliste'}
              {i.recipients && ` · ${i.recipients}`}
            </span>
            <span className="small">seit {dateDe(i.dueAt)}</span>
          </li>
        ))}
        {o.reservations.map((r) => (
          <li key={`v${r.id}`} className="cal-due kind-overdue">
            <Link to={`/vormerkungen/${r.id}`} className="mono">
              {r.number}
            </Link>
            <span>
              Vormerkung nicht ausgegeben
              {r.recipients && ` · ${r.recipients}`}
            </span>
            <span className="small">seit {dateDe(r.plannedDate)}</span>
          </li>
        ))}
        {o.inspections.map((i) => (
          <li key={`p${i.typeId}`} className="cal-due kind-overdue">
            <Link to={`/pruefungen?zeitraum=ueberfaellig&pruefart=${i.typeId}`}>{i.typeName}</Link>
            <span>
              {i.count} {i.count === 1 ? 'Gerät' : 'Geräte'}
            </span>
            {i.never > 0 && <span className="small">davon {i.never} ohne Termin</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
