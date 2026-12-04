/**
 * Hinweise zu Datensicherung und Datenschutz (z. B. externe Festplatte fehlt, Sicherung überfällig,
 * BitLocker aus) – in der Kopfleiste und auf der Startseite, damit sie im Alltag auffallen.
 */
import { useEffect } from 'react';
import { Link } from 'react-router';
import type { CalendarOccurrence, CalendarReservation, CalendarStatus, ReservationsDue, StatusIssue } from '../../shared/types';
import { shortDate } from '../domain/calendarView';
import { apiPost, errorText, useApi } from '../lib/api';
import { useCan } from '../lib/session';
import { Icon } from './Icons';
import { useToast } from './Toast';

/** Ausgabelisten und Leihen, deren Frist bald abläuft bzw. abgelaufen ist. */
export interface DueCounts {
  soon: number;
  overdue: number;
}

const NO_CALENDAR: CalendarStatus = { today: [], reminders: [] };
const NO_RESERVATIONS: ReservationsDue = { overdue: [], today: [], tomorrow: [] };

/** Hinweise und Termine laden; alle 5 Minuten neu (Sicherungen laufen auch ohne Änderungen im Hintergrund). */
export function useStatusIssues(): { issues: StatusIssue[]; due: DueCounts; calendar: CalendarStatus; reservations: ReservationsDue; reload: () => void } {
  const { data, reload } = useApi<{ issues: StatusIssue[]; due?: DueCounts; calendar?: CalendarStatus; reservations?: ReservationsDue }>('/status');
  useEffect(() => {
    const timer = setInterval(reload, 5 * 60_000);
    window.addEventListener('focus', reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  return {
    issues: data?.issues ?? [],
    due: data?.due ?? { soon: 0, overdue: 0 },
    calendar: data?.calendar ?? NO_CALENDAR,
    reservations: data?.reservations ?? NO_RESERVATIONS,
    reload,
  };
}

function occurrenceLine(o: CalendarOccurrence): string {
  return `${shortDate(o.date)}${o.startTime ? ` ${o.startTime} Uhr` : ''}: ${o.title}${o.location ? ` (${o.location})` : ''}`;
}

/** Termine heute und Erinnerungen an kommende Termine in der Kopfleiste. */
export function CalendarPill({ calendar }: { calendar: CalendarStatus }) {
  const { today, reminders } = calendar;
  if (!today.length && !reminders.length) return null;
  const first = today[0] ?? reminders[0]!;
  let text: string;
  if (today.length === 1) text = `Heute: ${today[0]!.startTime ? `${today[0]!.startTime} ` : ''}${today[0]!.title}`;
  else if (today.length > 1) text = `${today.length} Termine heute`;
  else if (reminders.length === 1) text = `${shortDate(first.date)}: ${first.title}`;
  else text = `${reminders.length} Termine demnächst`;
  const title = [
    ...(today.length ? ['Heute:', ...today.map(occurrenceLine)] : []),
    ...(reminders.length ? ['Erinnerung:', ...reminders.map(occurrenceLine)] : []),
  ].join('\n');
  const target = today.length ? '/kalender' : `/kalender?monat=${first.date.slice(0, 7)}&tag=${first.date}`;
  return (
    <Link to={target} className="scanner-pill tone-info calendar-pill" title={title}>
      <Icon name="calendar" size={16} />
      <span>{text}</span>
    </Link>
  );
}

function reservationLine(r: CalendarReservation): string {
  return `${r.number} (${shortDate(r.plannedDate)}): ${r.lines} ${r.lines === 1 ? 'Zeile' : 'Zeilen'}${r.recipients ? ` an ${r.recipients}` : ''}`;
}

/** Vormerkungen in der Kopfleiste: nicht abgeholt, heute und morgen auszugeben. */
export function ReservationPill({ reservations }: { reservations: ReservationsDue }) {
  const { overdue, today, tomorrow } = reservations;
  const first = overdue[0] ?? today[0] ?? tomorrow[0];
  if (!first) return null;
  const n = (k: number) => `${k} ${k === 1 ? 'Vormerkung' : 'Vormerkungen'}`;
  const text = overdue.length ? `${n(overdue.length)} nicht ausgegeben` : today.length ? `Heute ${n(today.length)} ausgeben` : `Morgen ${n(tomorrow.length)}`;
  const title = [
    ...(overdue.length ? ['Nicht ausgegeben:', ...overdue.map(reservationLine)] : []),
    ...(today.length ? ['Heute:', ...today.map(reservationLine)] : []),
    ...(tomorrow.length ? ['Morgen:', ...tomorrow.map(reservationLine)] : []),
  ].join('\n');
  const all = [...overdue, ...today, ...tomorrow];
  return (
    <Link
      to={all.length === 1 ? `/vormerkungen/${first.id}` : '/vormerkungen'}
      className={`scanner-pill tone-${overdue.length ? 'warn' : 'info'} reservation-pill`}
      title={title}
    >
      <Icon name="bookmark" size={16} />
      <span>{text}</span>
    </Link>
  );
}

/** Erinnerung in der Kopfleiste: Ausgabelisten neu unterschreiben, Leihen zurückfordern. */
export function DuePill({ due }: { due: DueCounts }) {
  const total = due.soon + due.overdue;
  if (!total) return null;
  const text = due.overdue
    ? `${due.overdue} ${due.overdue === 1 ? 'Frist' : 'Fristen'} abgelaufen`
    : `${due.soon} ${due.soon === 1 ? 'Liste läuft' : 'Listen laufen'} ab`;
  return (
    <Link
      to="/ausgaben?ansicht=laeuftab"
      className={`scanner-pill tone-${due.overdue ? 'error' : 'warn'}`}
      title={`${due.overdue} abgelaufen, ${due.soon} laufen bald ab – Ausgabelisten neu unterschreiben bzw. Leihen zurückfordern`}
    >
      <Icon name="calendar" size={16} />
      <span>{text}</span>
    </Link>
  );
}

/** Kurzer Hinweis in der Kopfleiste. */
export function StatusPill() {
  const { issues } = useStatusIssues();
  if (!issues.length) return null;
  const error = issues.some((i) => i.level === 'error');
  const backup = issues.some((i) => !i.id.startsWith('bitlocker'));
  return (
    <Link to="/" className={`scanner-pill tone-${error ? 'error' : 'warn'}`} title={issues.map((i) => `${i.title}: ${i.detail}`).join('\n')}>
      <Icon name="alert" size={16} />
      <span>{backup ? 'Datensicherung prüfen' : 'Datenschutz prüfen'}</span>
    </Link>
  );
}

/** Ausführliche Liste auf der Startseite (mit Aktionen für Administratoren). */
export function StatusCard() {
  const { issues } = useStatusIssues();
  const admin = useCan('admin');
  const toast = useToast();
  if (!issues.length) return null;

  const backupNow = async () => {
    try {
      await apiPost('/backups');
      toast('Sicherung erstellt.');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  const dismiss = async (issue: StatusIssue) => {
    if (!window.confirm(`Hinweis „${issue.title}“ ausblenden? Er lässt sich unter Einstellungen → Datensicherung wieder einblenden.`)) return;
    try {
      await apiPost('/status/dismiss', { id: issue.id, dismissed: true });
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <section className="status-issues" aria-label="Hinweise zur Datensicherung">
      {issues.map((issue) => (
        <div key={issue.id} className={issue.level === 'error' ? 'error-box' : 'warn-box'}>
          <Icon name={issue.id.startsWith('bitlocker') || issue.id === 'second-unencrypted' ? 'lock' : 'alert'} size={18} />
          <div className="status-issue-text">
            <strong>{issue.title}</strong>
            <span>{issue.detail}</span>
            {!admin && <span className="small">Bitte den Administrator informieren.</span>}
          </div>
          {admin && (
            <div className="status-issue-actions">
              {(issue.id.startsWith('backup-') || issue.id === 'folder-second') && (
                <button type="button" className="btn btn-sm" onClick={() => void backupNow()}>
                  Jetzt sichern
                </button>
              )}
              <Link to="/einstellungen/sicherung" className="btn btn-sm">
                Datensicherung
              </Link>
              {issue.dismissible && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => void dismiss(issue)}>
                  Ausblenden
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
