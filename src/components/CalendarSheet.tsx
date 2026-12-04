/**
 * Kalender drucken: Monat auf A4 quer (eine Seite) und Terminliste auf A4 hoch.
 * Gedruckt wird, was auf dem Bildschirm gefiltert ist (auch Vormerkungen).
 */
import { addDays, isoWeek, WEEKDAY_SHORT } from '../../shared/recurrence';
import type { AppSettings } from '../../shared/types';
import {
  ALL_FILTERS,
  dateDe,
  FILTER_LABELS,
  inspectionCount,
  isEmptyDay,
  issuesText,
  longDate,
  monthTitle,
  spanText,
  timeText,
  type CalendarFilters,
  type ShownDay,
} from '../domain/calendarView';
import { formatDateTime } from '../lib/format';

/** A4 quer mit 10 mm Rand. */
export const CALENDAR_MONTH_PAGE = { widthMm: 297, heightMm: 210, marginMm: 10 };

const MAX_CELL_LINES = 7;

function filterNote(filters: CalendarFilters): string {
  const keys = Object.keys(ALL_FILTERS) as (keyof CalendarFilters)[];
  if (keys.every((k) => filters[k])) return '';
  return `Angezeigt: ${
    keys
      .filter((k) => filters[k])
      .map((k) => FILTER_LABELS[k])
      .join(', ') || 'nichts'
  }`;
}

function SheetOrg({ settings }: { settings: AppSettings }) {
  return (
    <div className="sheet-org">
      {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
      {settings.orgName && <span>{settings.orgName}</span>}
    </div>
  );
}

interface CellLine {
  key: string;
  text: string;
  className: string;
  color?: string;
}

function cellLines(d: ShownDay): CellLine[] {
  const lines: CellLine[] = [];
  if (d.overdue) {
    const parts = [
      d.overdue.issues.length ? `${d.overdue.issues.length} MAL` : '',
      d.overdue.loans.length ? `${d.overdue.loans.length} Leihe${d.overdue.loans.length === 1 ? '' : 'n'}` : '',
      d.overdue.reservations.length ? `${d.overdue.reservations.length} Vorm.` : '',
      d.overdue.inspections.length ? `${inspectionCount(d.overdue.inspections)} Prüf.` : '',
    ].filter(Boolean);
    lines.push({ key: 'overdue', text: `Überfällig: ${parts.join(' · ')}`, className: 'overdue' });
  }
  for (const o of d.events) {
    const time = o.startTime && o.date === d.date ? `${o.startTime} ` : '';
    lines.push({ key: `e${o.eventId}-${o.occurrence}`, text: `${time}${o.title}`, className: 'event', color: o.color });
  }
  if (d.issues.length) lines.push({ key: 'issues', text: `Frist: ${issuesText(d.issues.length, false)}`, className: 'issue' });
  if (d.loans.length) lines.push({ key: 'loans', text: `Rückgabe: ${issuesText(d.loans.length, true)}`, className: 'loan' });
  if (d.reservations.length) lines.push({ key: 'reservations', text: `Vormerkung: ${d.reservations.length}`, className: 'reservation' });
  for (const i of d.inspections) lines.push({ key: `i${i.typeId}`, text: `${i.typeName}: ${i.count}`, className: 'inspection' });
  return lines;
}

export function CalendarMonthSheet({
  month,
  from,
  to,
  days,
  today,
  filters,
  settings,
}: {
  month: string;
  from: string;
  to: string;
  days: Map<string, ShownDay>;
  today: string;
  filters: CalendarFilters;
  settings: AppSettings;
}) {
  const weeks: string[][] = [];
  for (let d = from; d <= to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  const note = filterNote(filters);
  return (
    <div className="print-page cal-sheet">
      <header className="cal-sheet-head">
        <SheetOrg settings={settings} />
        <div className="cal-sheet-title">
          <h1>{monthTitle(month)}</h1>
          <div className="cal-sheet-meta">
            Stand {formatDateTime(new Date().toISOString())}
            {note && ` · ${note}`}
          </div>
        </div>
      </header>
      <div className="cal-sheet-grid" style={{ gridTemplateRows: `auto repeat(${weeks.length}, 1fr)` }}>
        <div className="cal-sheet-wd kw">KW</div>
        {WEEKDAY_SHORT.map((w) => (
          <div key={w} className="cal-sheet-wd">
            {w}
          </div>
        ))}
        {weeks.map((week) => [
          <div key={`kw${week[0]}`} className="cal-sheet-kw">
            {isoWeek(week[0]!)}
          </div>,
          ...week.map((date) => {
            const d = days.get(date);
            const lines = d ? cellLines(d) : [];
            const shown = lines.length > MAX_CELL_LINES ? lines.slice(0, MAX_CELL_LINES - 1) : lines;
            const weekend = week.indexOf(date) >= 5;
            return (
              <div
                key={date}
                className={`cal-sheet-day${date.slice(0, 7) !== month ? ' other' : ''}${weekend || d?.holidays.length ? ' off' : ''}${date === today ? ' today' : ''}`}
              >
                <div className="cal-sheet-daytop">
                  <span className="cal-sheet-num">{Number(date.slice(8, 10))}</span>
                  {d?.holidays.length ? <span className="cal-sheet-holiday">{d.holidays.join(', ')}</span> : null}
                </div>
                {shown.map((l) => (
                  <div key={l.key} className={`cal-sheet-line ${l.className}`} style={l.color ? { borderLeftColor: l.color } : undefined}>
                    {l.text}
                  </div>
                ))}
                {shown.length < lines.length && <div className="cal-sheet-line more">+ {lines.length - shown.length} weitere</div>}
              </div>
            );
          }),
        ])}
      </div>
    </div>
  );
}

export function CalendarListSheet({
  from,
  to,
  days,
  filters,
  settings,
}: {
  from: string;
  to: string;
  days: ShownDay[];
  filters: CalendarFilters;
  settings: AppSettings;
}) {
  const shown = days.filter((d) => !isEmptyDay(d));
  const note = filterNote(filters);
  return (
    <div className="sheet cal-list-sheet">
      <header className="sheet-head">
        <SheetOrg settings={settings} />
        <div className="sheet-title">
          <h1>Termine und Fristen</h1>
          <div className="sheet-no">
            {dateDe(from)} – {dateDe(to)}
          </div>
        </div>
      </header>
      <p className="sheet-intro small">
        Stand {formatDateTime(new Date().toISOString())}
        {note && ` · ${note}`}
      </p>
      {shown.length === 0 ? (
        <p>Keine Termine und Fristen in diesem Zeitraum.</p>
      ) : (
        <table className="sheet-lines cal-list-table">
          <thead>
            <tr>
              <th className="cal-col-time">Zeit</th>
              <th>Eintrag</th>
              <th className="cal-col-info">Ort / Hinweis</th>
            </tr>
          </thead>
          {shown.map((d) => (
            <tbody key={d.date}>
              <tr className="cal-list-dayrow">
                <td colSpan={3}>
                  <strong>{longDate(d.date)}</strong>
                  {d.holidays.length > 0 && <span className="cal-list-holiday"> · {d.holidays.join(', ')}</span>}
                </td>
              </tr>
              {d.overdue && (
                <>
                  {[...d.overdue.issues, ...d.overdue.loans].map((i) => (
                    <tr key={`o${i.id}`}>
                      <td className="cal-col-time">überfällig</td>
                      <td>
                        {i.kind === 'loan' ? 'Leihe' : 'Ausgabeliste'} {i.number}
                        {i.recipients && ` – ${i.recipients}`}
                      </td>
                      <td className="cal-col-info">
                        Frist {dateDe(i.dueAt)} · {i.openLines} offen
                      </td>
                    </tr>
                  ))}
                  {d.overdue.reservations.map((r) => (
                    <tr key={`ov${r.id}`}>
                      <td className="cal-col-time">überfällig</td>
                      <td>
                        Vormerkung {r.number} nicht ausgegeben
                        {r.recipients && ` – ${r.recipients}`}
                      </td>
                      <td className="cal-col-info">
                        {r.kind === 'loan' ? 'Leihe' : 'Ausgabe'} am {dateDe(r.plannedDate)} · {r.lines} {r.lines === 1 ? 'Zeile' : 'Zeilen'}
                      </td>
                    </tr>
                  ))}
                  {d.overdue.inspections.map((i) => (
                    <tr key={`oi${i.typeId}`}>
                      <td className="cal-col-time">überfällig</td>
                      <td>
                        Prüfung {i.typeName}: {i.count} {i.count === 1 ? 'Gerät' : 'Geräte'}
                      </td>
                      <td className="cal-col-info">{i.never > 0 && `davon ${i.never} ohne Termin`}</td>
                    </tr>
                  ))}
                </>
              )}
              {d.events.map((o) => (
                <tr key={`e${o.eventId}-${o.occurrence}`}>
                  <td className="cal-col-time">{timeText(o, d.date)}</td>
                  <td>
                    <span className="cal-list-dot" style={{ background: o.color }} />
                    <strong>{o.title}</strong>
                    {o.note && <div className="small">{o.note}</div>}
                  </td>
                  <td className="cal-col-info">{[o.location, spanText(o), o.recurring ? o.repeatText : ''].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
              {[...d.issues, ...d.loans].map((i) => (
                <tr key={`i${i.id}`}>
                  <td className="cal-col-time">Frist</td>
                  <td>
                    {i.kind === 'loan' ? 'Leihe zurück' : 'Ausgabeliste neu unterschreiben'}: {i.number}
                    {i.recipients && ` – ${i.recipients}`}
                  </td>
                  <td className="cal-col-info">{i.openLines} offen</td>
                </tr>
              ))}
              {d.reservations.map((r) => (
                <tr key={`v${r.id}`}>
                  <td className="cal-col-time">Vormerkung</td>
                  <td>
                    {r.kind === 'loan' ? 'Leihe' : 'Ausgabe'}: {r.number}
                    {r.recipients && ` – ${r.recipients}`}
                  </td>
                  <td className="cal-col-info">
                    {[r.purpose, `${r.lines} ${r.lines === 1 ? 'Zeile' : 'Zeilen'}`, r.returnDate ? `bis ${dateDe(r.returnDate)}` : ''].filter(Boolean).join(' · ')}
                  </td>
                </tr>
              ))}
              {d.inspections.map((i) => (
                <tr key={`p${i.typeId}`}>
                  <td className="cal-col-time">Prüfung</td>
                  <td>
                    {i.typeName}: {i.count} {i.count === 1 ? 'Gerät' : 'Geräte'} fällig
                  </td>
                  <td className="cal-col-info" />
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
    </div>
  );
}
