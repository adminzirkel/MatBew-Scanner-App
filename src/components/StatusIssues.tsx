/**
 * Hinweise: Datensicherung und Datenschutz (z. B. externe Festplatte fehlt, Sicherung überfällig,
 * BitLocker aus), ablaufende Fristen, Vormerkungen und Termine. In der Kopfleiste als ein Feld
 * „Hinweise“ zum Aufklappen, auf der Startseite ausführlich.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { CalendarOccurrence, CalendarReservation, CalendarStatus, ReservationsDue, StatusIssue } from '../../shared/types';
import { shortDate } from '../domain/calendarView';
import { apiPost, errorText, useApi } from '../lib/api';
import { useCan } from '../lib/session';
import { Icon, type IconName } from './Icons';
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

/** „Heute: 09:00 Prüfung“ bzw. „Do 10.12.: 09:00 Prüfung“ */
function occurrenceText(o: CalendarOccurrence, today: boolean): string {
  return `${today ? 'Heute' : shortDate(o.date)}: ${o.startTime ? `${o.startTime} ` : ''}${o.title}`;
}

function reservationLine(r: CalendarReservation): string {
  return `${r.number}: ${r.lines} ${r.lines === 1 ? 'Zeile' : 'Zeilen'}${r.recipients ? ` an ${r.recipients}` : ''}`;
}

export type HintTone = 'error' | 'warn' | 'info';

export interface Hint {
  key: string;
  tone: HintTone;
  icon: IconName;
  text: string;
  detail?: string;
  to: string;
}

export interface StatusData {
  issues: StatusIssue[];
  due: DueCounts;
  calendar: CalendarStatus;
  reservations: ReservationsDue;
}

/** Alle Hinweise für die Kopfleiste, das Wichtigste zuerst. */
export function buildHints({ issues, due, calendar, reservations }: StatusData, admin: boolean): Hint[] {
  const hints: Hint[] = [];
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  for (const i of [...issues].sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1))) {
    hints.push({
      key: `status-${i.id}`,
      tone: i.level === 'error' ? 'error' : 'warn',
      icon: i.id.startsWith('bitlocker') || i.id === 'second-unencrypted' ? 'lock' : 'alert',
      text: i.title,
      detail: i.detail,
      to: admin ? '/einstellungen/sicherung' : '/',
    });
  }
  if (due.overdue)
    hints.push({ key: 'due-overdue', tone: 'error', icon: 'calendar', text: `${n(due.overdue, 'Frist', 'Fristen')} abgelaufen`, detail: 'Ausgabelisten neu unterschreiben bzw. Leihen zurückfordern', to: '/ausgaben?ansicht=ueberfaellig' });
  if (due.soon)
    hints.push({ key: 'due-soon', tone: 'warn', icon: 'calendar', text: `${n(due.soon, 'Liste läuft', 'Listen laufen')} bald ab`, detail: 'Neu unterschreiben lassen', to: '/ausgaben?ansicht=laeuftab' });
  const { overdue, today, tomorrow } = reservations;
  const target = (list: CalendarReservation[]) => (list.length === 1 ? `/vormerkungen/${list[0]!.id}` : '/vormerkungen');
  if (overdue.length)
    hints.push({ key: 'res-overdue', tone: 'warn', icon: 'bookmark', text: `${n(overdue.length, 'Vormerkung', 'Vormerkungen')} nicht ausgegeben`, detail: overdue.map(reservationLine).join(' · '), to: target(overdue) });
  if (today.length)
    hints.push({ key: 'res-today', tone: 'info', icon: 'bookmark', text: `Heute ${n(today.length, 'Vormerkung', 'Vormerkungen')} ausgeben`, detail: today.map(reservationLine).join(' · '), to: target(today) });
  if (tomorrow.length)
    hints.push({ key: 'res-tomorrow', tone: 'info', icon: 'bookmark', text: `Morgen ${n(tomorrow.length, 'Vormerkung', 'Vormerkungen')}`, detail: tomorrow.map(reservationLine).join(' · '), to: target(tomorrow) });
  for (const o of calendar.today)
    hints.push({ key: `cal-${o.eventId}-${o.occurrence}`, tone: 'info', icon: 'calendar', text: occurrenceText(o, true), detail: o.location || undefined, to: '/kalender' });
  for (const o of calendar.reminders)
    hints.push({
      key: `rem-${o.eventId}-${o.occurrence}`,
      tone: 'info',
      icon: 'calendar',
      text: occurrenceText(o, false),
      detail: ['Erinnerung', o.location].filter(Boolean).join(' · '),
      to: `/kalender?monat=${o.date.slice(0, 7)}&tag=${o.date}`,
    });
  return hints;
}

/** Ein Feld „Hinweise“ in der Kopfleiste: Anzahl und Aufklappliste (Datensicherung, Fristen, Vormerkungen, Termine). */
export function HintsMenu({ status }: { status: StatusData }) {
  const admin = useCan('admin');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const hints = buildHints(status, admin);
  const tone: HintTone | 'none' = hints.some((h) => h.tone === 'error') ? 'error' : hints.some((h) => h.tone === 'warn') ? 'warn' : hints.length ? 'info' : 'none';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // ein einzelner Hinweis steht direkt in der Kopfleiste, mehrere als Anzahl
  const label = hints.length === 0 ? 'Keine Hinweise' : hints.length === 1 ? hints[0]!.text : `${hints.length} Hinweise`;
  return (
    <div className="hints" ref={box}>
      <button
        type="button"
        className={`scanner-pill hints-btn tone-${tone === 'none' ? 'muted' : tone}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Hinweise: ${label}`}
        title={hints.map((h) => h.text).join('\n') || 'Keine Hinweise'}
      >
        <Icon name="bell" size={16} />
        <span className="hints-label">{label}</span>
      </button>
      {open && (
        <div className="hints-panel" role="menu" aria-label="Hinweise">
          {hints.length === 0 ? (
            <p className="muted small hints-empty">Keine Hinweise – alles erledigt.</p>
          ) : (
            <ul>
              {hints.map((h) => (
                <li key={h.key}>
                  <Link to={h.to} className={`hint hint-${h.tone}`} role="menuitem" onClick={() => setOpen(false)}>
                    <Icon name={h.icon} size={16} />
                    <span>
                      <strong>{h.text}</strong>
                      {h.detail && <small>{h.detail}</small>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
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
