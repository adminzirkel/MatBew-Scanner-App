/**
 * Termin anlegen oder ändern. Bei Reihen wird zuerst gefragt, was sich ändert: nur dieser Termin,
 * dieser und alle folgenden oder die ganze Reihe. Einzelne Termine speichern nur Tag, Uhrzeit und
 * Text; Farbe, Wiederholung, Erinnerung und Verknüpfung gelten für die Reihe.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  addDays,
  describeRepeat,
  diffDays,
  isDate,
  isoWeekday,
  occurrences,
  weekdayPosition,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  type RepeatFreq,
  type RepeatRule,
} from '../../shared/recurrence';
import type { CalendarEditScope, CalendarEvent, CalendarEventInput, CalendarLink, CalendarOccurrence } from '../../shared/types';
import { dateDe, EVENT_COLORS, REMINDER_OPTIONS, shortDate } from '../domain/calendarView';
import { apiDelete, apiGet, apiPost, apiPut, errorText } from '../lib/api';
import { useSession } from '../lib/session';
import { Icon } from './Icons';
import { confirmDialog, Modal } from './Modal';

export type EventTarget = { kind: 'new'; date: string } | { kind: 'edit'; eventId: number; occurrence: CalendarOccurrence | null };

type EndMode = 'never' | 'until' | 'count';
type LinkType = '' | CalendarLink['type'];

interface Form {
  title: string;
  date: string;
  endDate: string;
  timed: boolean;
  startTime: string;
  endTime: string;
  location: string;
  note: string;
  color: string;
  freq: '' | RepeatFreq;
  interval: number;
  weekdays: number[];
  monthly: 'day' | 'weekday';
  end: EndMode;
  until: string;
  count: number;
  reminderDays: number | null;
  linkType: LinkType;
  typeId: string;
  vehicleId: string;
  categoryId: string;
  locationId: string;
}

const INTERVAL_UNITS: Record<RepeatFreq, [string, string]> = {
  daily: ['Tag', 'Tage'],
  weekly: ['Woche', 'Wochen'],
  monthly: ['Monat', 'Monate'],
  yearly: ['Jahr', 'Jahre'],
};

const FREQ_OPTIONS: { value: '' | RepeatFreq; label: string }[] = [
  { value: '', label: 'Einmalig' },
  { value: 'daily', label: 'Täglich' },
  { value: 'weekly', label: 'Wöchentlich' },
  { value: 'monthly', label: 'Monatlich' },
  { value: 'yearly', label: 'Jährlich' },
];

function emptyForm(date: string): Form {
  return {
    title: '',
    date,
    endDate: '',
    timed: false,
    startTime: '',
    endTime: '',
    location: '',
    note: '',
    color: EVENT_COLORS[0]!.value,
    freq: '',
    interval: 1,
    weekdays: [isoWeekday(date)],
    monthly: 'day',
    end: 'never',
    until: '',
    count: 10,
    reminderDays: null,
    linkType: '',
    typeId: '',
    vehicleId: '',
    categoryId: '',
    locationId: '',
  };
}

/** Formular aus der Reihe; mit Termin: vom Tag dieses Termins aus (für „alle“ bzw. „folgende“). */
function seriesForm(e: CalendarEvent, occurrence: CalendarOccurrence | null): Form {
  const date = occurrence && e.repeat ? occurrence.occurrence : e.date;
  const rule = e.repeat;
  const link = e.link;
  return {
    title: e.title,
    date,
    endDate: e.endDate ? addDays(date, diffDays(e.date, e.endDate)) : '',
    timed: e.startTime !== null,
    startTime: e.startTime ?? '',
    endTime: e.endTime ?? '',
    location: e.location,
    note: e.note,
    color: e.color,
    freq: rule?.freq ?? '',
    interval: rule?.interval ?? 1,
    weekdays: rule?.weekdays?.length ? rule.weekdays : [isoWeekday(date)],
    monthly: rule?.monthly ?? 'day',
    end: rule?.until ? 'until' : rule?.count ? 'count' : 'never',
    until: rule?.until ?? '',
    count: rule?.count ?? 10,
    reminderDays: e.reminderDays,
    linkType: link?.type ?? '',
    typeId: link?.type === 'inspection' ? String(link.typeId) : '',
    vehicleId: link?.type === 'inspection' && link.vehicleId ? String(link.vehicleId) : '',
    categoryId: link?.type === 'inspection' && link.categoryId ? String(link.categoryId) : '',
    locationId: link?.type === 'stocktake' && link.locationId ? String(link.locationId) : '',
  };
}

/** Formular für einen einzelnen Termin der Reihe (so, wie er im Kalender steht). */
function occurrenceForm(e: CalendarEvent, o: CalendarOccurrence): Form {
  return {
    ...seriesForm(e, o),
    title: o.title,
    date: o.date,
    endDate: o.endDate !== o.date ? o.endDate : '',
    timed: o.startTime !== null,
    startTime: o.startTime ?? '',
    endTime: o.endTime ?? '',
    location: o.location,
    note: o.note,
  };
}

function ruleOf(f: Form): RepeatRule | null {
  if (!f.freq) return null;
  const rule: RepeatRule = { freq: f.freq, interval: Math.max(1, Math.floor(f.interval || 1)) };
  if (f.freq === 'weekly') rule.weekdays = [...f.weekdays].sort((a, b) => a - b);
  if (f.freq === 'monthly') rule.monthly = f.monthly;
  if (f.end === 'until' && f.until) rule.until = f.until;
  if (f.end === 'count') rule.count = Math.max(1, Math.floor(f.count || 1));
  return rule;
}

function linkOf(f: Form): CalendarLink | null {
  if (f.linkType === 'inspection') {
    return {
      type: 'inspection',
      typeId: Number(f.typeId),
      vehicleId: f.vehicleId ? Number(f.vehicleId) : null,
      categoryId: f.categoryId ? Number(f.categoryId) : null,
    };
  }
  if (f.linkType === 'stocktake') return { type: 'stocktake', locationId: f.locationId ? Number(f.locationId) : null };
  return null;
}

function bodyOf(f: Form, single: boolean): CalendarEventInput {
  return {
    title: f.title.trim(),
    date: f.date,
    endDate: f.endDate && f.endDate !== f.date ? f.endDate : null,
    startTime: f.timed ? f.startTime || null : null,
    endTime: f.timed ? f.endTime || null : null,
    location: f.location.trim(),
    note: f.note.trim(),
    color: f.color,
    // einzelner Termin einer Reihe: Wiederholung usw. gelten für die Reihe und werden nicht mitgeschickt
    repeat: single ? null : ruleOf(f),
    reminderDays: single ? null : f.reminderDays,
    link: single ? null : linkOf(f),
  };
}

function checkForm(f: Form): string | null {
  if (!f.title.trim()) return 'Bitte einen Titel eingeben.';
  if (!isDate(f.date)) return 'Bitte ein gültiges Datum eingeben.';
  if (f.endDate && f.endDate < f.date) return 'Bis: liegt vor dem Beginn.';
  if (f.timed && !f.startTime) return 'Bitte eine Uhrzeit eingeben oder „Ganztägig“ wählen.';
  if (f.freq === 'weekly' && !f.weekdays.length) return 'Bitte mindestens einen Wochentag wählen.';
  if (f.freq && f.end === 'until' && !f.until) return 'Bitte das Ende der Wiederholung eingeben.';
  if (f.linkType === 'inspection' && !f.typeId) return 'Verknüpfung: Bitte eine Prüfart wählen.';
  return null;
}

function Field({ label, children, wide, hint }: { label: string; children: ReactNode; wide?: boolean; hint?: string }) {
  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

export function EventDialog({ target, onClose, onDone }: { target: EventTarget; onClose: () => void; onDone: (message: string) => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScope] = useState<CalendarEditScope | null>(target.kind === 'new' ? 'all' : null);
  const [form, setForm] = useState<Form>(() => emptyForm(target.kind === 'new' ? target.date : ''));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const occurrence = target.kind === 'edit' ? target.occurrence : null;

  useEffect(() => {
    if (target.kind !== 'edit') return;
    let cancelled = false;
    apiGet<CalendarEvent>(`/calendar/events/${target.eventId}`)
      .then((e) => {
        if (cancelled) return;
        setEvent(e);
        // einmalige Termine direkt bearbeiten, bei Reihen erst den Umfang wählen
        if (!e.repeat || !target.occurrence) {
          setScope('all');
          setForm(seriesForm(e, null));
        }
      })
      .catch((err) => !cancelled && setLoadError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [target]);

  const chooseScope = (next: CalendarEditScope) => {
    if (!event || !occurrence) return;
    setScope(next);
    setError(null);
    setForm(next === 'this' ? occurrenceForm(event, occurrence) : seriesForm(event, occurrence));
  };

  const recurring = Boolean(event?.repeat);
  const single = recurring && scope === 'this';
  const title = target.kind === 'new' ? 'Neuer Termin' : single ? 'Einzelnen Termin bearbeiten' : recurring ? 'Terminreihe bearbeiten' : 'Termin bearbeiten';

  // Wiederholungs-Vorschau
  const rule = single ? null : ruleOf(form);
  const preview = useMemo(() => {
    if (!rule || !isDate(form.date)) return null;
    if (rule.freq === 'weekly' && !rule.weekdays?.length) return null;
    const next = occurrences(form.date, rule, form.date, addDays(form.date, 800)).slice(0, 4);
    return { text: describeRepeat(form.date, rule), next };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(rule), form.date]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const setDate = (date: string) =>
    setForm((f) => {
      const next = { ...f, date };
      if (isDate(date) && isDate(f.date)) {
        // Wochentag mitnehmen, solange nur der Tag des Beginns gewählt ist
        if (f.weekdays.length === 1 && f.weekdays[0] === isoWeekday(f.date)) next.weekdays = [isoWeekday(date)];
        // mehrtägige Termine behalten ihre Dauer
        if (f.endDate && f.endDate >= f.date) next.endDate = addDays(date, diffDays(f.date, f.endDate));
      }
      return next;
    });

  const setFreq = (freq: '' | RepeatFreq) =>
    setForm((f) => ({ ...f, freq, weekdays: freq === 'weekly' && !f.weekdays.length && isDate(f.date) ? [isoWeekday(f.date)] : f.weekdays }));

  const toggleWeekday = (d: number) =>
    setForm((f) => ({ ...f, weekdays: f.weekdays.includes(d) ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d].sort((a, b) => a - b) }));

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const problem = checkForm(form);
    if (problem) return setError(problem);
    const body = bodyOf(form, single);
    void run(async () => {
      if (target.kind === 'new') {
        await apiPost('/calendar/events', body);
        return `Termin „${body.title}“ angelegt.`;
      }
      const extra = recurring && occurrence ? { scope, occurrence: occurrence.occurrence } : {};
      await apiPut(`/calendar/events/${target.eventId}`, { ...body, ...extra });
      return single ? `Termin am ${dateDe(occurrence!.occurrence)} geändert.` : recurring ? 'Terminreihe geändert.' : 'Termin geändert.';
    });
  };

  const remove = () => {
    if (!event) return;
    let question = `Termin „${event.title}“ löschen?`;
    let query = '';
    if (recurring && occurrence && scope !== 'all') {
      query = `?scope=${scope}&occurrence=${occurrence.occurrence}`;
      question =
        scope === 'this'
          ? `Termin „${occurrence.title}“ am ${dateDe(occurrence.occurrence)} absagen? Die übrigen Termine der Reihe bleiben.`
          : `Terminreihe „${event.title}“ ab ${dateDe(occurrence.occurrence)} beenden? Frühere Termine bleiben.`;
    } else if (recurring) {
      question = `Die ganze Terminreihe „${event.title}“ (${describeRepeat(event.date, event.repeat)}) löschen?`;
    }
    if (!confirmDialog(question)) return;
    void run(async () => {
      await apiDelete(`/calendar/events/${event.id}${query}`);
      return scope === 'this' && recurring ? 'Termin abgesagt.' : scope === 'following' && recurring ? 'Terminreihe beendet.' : 'Termin gelöscht.';
    });
  };

  const restore = (date: string) =>
    void run(async () => {
      await apiPost(`/calendar/events/${event!.id}/restore`, { occurrence: date });
      return `Termin am ${dateDe(date)} wie in der Reihe wiederhergestellt.`;
    });

  const deleteLabel = !recurring ? 'Löschen' : scope === 'this' ? 'Termin absagen' : scope === 'following' ? 'Reihe ab hier beenden' : 'Ganze Reihe löschen';

  if (loadError) {
    return (
      <Modal title={title} onClose={onClose}>
        <p className="error-box">{loadError}</p>
      </Modal>
    );
  }
  if (target.kind === 'edit' && !event) {
    return (
      <Modal title={title} onClose={onClose}>
        <p className="muted">Lädt …</p>
      </Modal>
    );
  }

  // Bei Reihen zuerst: Was soll sich ändern?
  if (event && occurrence && recurring && !scope) {
    return (
      <Modal title={title} onClose={onClose}>
        <p>
          „{event.title}“ wiederholt sich {describeRepeat(event.date, event.repeat)}. Was möchten Sie ändern?
        </p>
        <div className="choice-list">
          <button type="button" className="choice" onClick={() => chooseScope('this')}>
            <Icon name="calendar" />
            <span>
              <strong>Nur diesen Termin</strong>
              <small>{shortDate(occurrence.occurrence)}: verschieben, Uhrzeit oder Text ändern oder absagen</small>
            </span>
          </button>
          {occurrence.occurrence > event.date && (
            <button type="button" className="choice" onClick={() => chooseScope('following')}>
              <Icon name="redo" />
              <span>
                <strong>Diesen und alle folgenden</strong>
                <small>ab {dateDe(occurrence.occurrence)}, z. B. neue Uhrzeit, neuer Rhythmus oder Reihe beenden</small>
              </span>
            </button>
          )}
          <button type="button" className="choice" onClick={() => chooseScope('all')}>
            <Icon name="refresh" />
            <span>
              <strong>Alle Termine der Reihe</strong>
              <small>ab {dateDe(event.date)} – auch abgesagte Termine wiederherstellen</small>
            </span>
          </button>
        </div>
      </Modal>
    );
  }

  const exceptions = event && scope === 'all' ? event.exceptions : [];
  const unit = form.freq ? INTERVAL_UNITS[form.freq] : null;
  const day = isDate(form.date) ? Number(form.date.slice(8, 10)) : 0;
  const pos = isDate(form.date) ? weekdayPosition(form.date) : 1;
  const weekdayName = isDate(form.date) ? WEEKDAY_NAMES[isoWeekday(form.date) - 1] : '';

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          {event && (
            <button type="button" className="btn btn-ghost danger-text" onClick={remove} disabled={busy}>
              <Icon name="trash" /> {deleteLabel}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" form="event-form" className="btn btn-primary" disabled={busy}>
            <Icon name="check" /> Speichern
          </button>
        </>
      }
    >
      <form id="event-form" className="event-form" onSubmit={save}>
        {recurring && occurrence && scope && (
          <div className="info-box event-scope">
            <Icon name="info" size={18} />
            <span>
              {scope === 'this' && (
                <>
                  Sie ändern nur den Termin vom <strong>{dateDe(occurrence.occurrence)}</strong>: Tag, Uhrzeit, Titel, Ort und Notiz. Wiederholung, Farbe,
                  Erinnerung und Verknüpfung gelten für die ganze Reihe.
                </>
              )}
              {scope === 'following' && (
                <>
                  Sie ändern die Reihe ab <strong>{dateDe(occurrence.occurrence)}</strong>. Frühere Termine bleiben unverändert.
                </>
              )}
              {scope === 'all' && <>Sie ändern alle Termine der Reihe. Verschieben Sie das Datum, verschiebt sich die ganze Reihe.</>}{' '}
              <button type="button" className="link-btn" onClick={() => setScope(null)}>
                Anderen Umfang wählen
              </button>
            </span>
          </div>
        )}
        {error && <p className="error-box">{error}</p>}

        <div className="form-grid">
          <Field label="Titel" wide>
            <input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} autoFocus placeholder="z. B. Prüfung der Kammer" />
          </Field>
          <Field label="Datum">
            <input type="date" value={form.date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Bis (mehrtägig)" hint="Nur bei Terminen über mehrere Tage">
            <input type="date" value={form.endDate} min={form.date} onChange={(e) => set('endDate', e.target.value)} />
          </Field>
          <div className="field wide">
            <label className="check">
              <input type="checkbox" checked={!form.timed} onChange={(e) => set('timed', !e.target.checked)} />
              <span>Ganztägig (ohne Uhrzeit)</span>
            </label>
          </div>
          {form.timed && (
            <>
              <Field label="Beginn">
                <input type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} required />
              </Field>
              <Field label="Ende (optional)">
                <input type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </Field>
            </>
          )}
          <Field label="Ort">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} maxLength={200} placeholder="z. B. Kammer" />
          </Field>
          <Field label="Notiz" wide>
            <textarea value={form.note} onChange={(e) => set('note', e.target.value)} maxLength={2000} rows={2} />
          </Field>
        </div>

        {!single && (
          <>
            <fieldset className="event-section">
              <legend>Wiederholung</legend>
              <div className="form-grid">
                <Field label="Wiederholen">
                  <select value={form.freq} onChange={(e) => setFreq(e.target.value as '' | RepeatFreq)}>
                    {FREQ_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                {form.freq && unit && (
                  <Field label={`Alle … ${unit[1]}`}>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={form.interval}
                      onChange={(e) => set('interval', Number(e.target.value))}
                      aria-label={`Wiederholen alle … ${unit[1]}`}
                    />
                  </Field>
                )}
                {form.freq === 'weekly' && (
                  <div className="field wide" role="group" aria-labelledby="event-weekdays">
                    <span id="event-weekdays">An diesen Tagen</span>
                    <div className="segmented weekday-picker">
                      {WEEKDAY_SHORT.map((label, i) => (
                        <button
                          key={label}
                          type="button"
                          className={form.weekdays.includes(i + 1) ? 'active' : ''}
                          aria-pressed={form.weekdays.includes(i + 1)}
                          title={WEEKDAY_NAMES[i]}
                          onClick={() => toggleWeekday(i + 1)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {form.freq === 'monthly' && (
                  <div className="field wide" role="group" aria-labelledby="event-monthly">
                    <span id="event-monthly">Im Monat</span>
                    <div className="segmented">
                      <button
                        type="button"
                        className={form.monthly === 'day' ? 'active' : ''}
                        aria-pressed={form.monthly === 'day'}
                        onClick={() => set('monthly', 'day')}
                      >
                        am {day}.
                      </button>
                      <button
                        type="button"
                        className={form.monthly === 'weekday' ? 'active' : ''}
                        aria-pressed={form.monthly === 'weekday'}
                        onClick={() => set('monthly', 'weekday')}
                      >
                        am {pos >= 5 ? 'letzten' : `${pos}.`} {weekdayName}
                      </button>
                    </div>
                  </div>
                )}
                {form.freq && (
                  <>
                    <Field label="Endet">
                      <select value={form.end} onChange={(e) => set('end', e.target.value as EndMode)}>
                        <option value="never">Nie</option>
                        <option value="until">Am Datum</option>
                        <option value="count">Nach Anzahl Terminen</option>
                      </select>
                    </Field>
                    {form.end === 'until' && (
                      <Field label="Letzter Tag">
                        <input type="date" value={form.until} min={form.date} onChange={(e) => set('until', e.target.value)} />
                      </Field>
                    )}
                    {form.end === 'count' && (
                      <Field label="Anzahl Termine">
                        <input type="number" min={1} max={999} value={form.count} onChange={(e) => set('count', Number(e.target.value))} />
                      </Field>
                    )}
                  </>
                )}
              </div>
              {preview && (
                <p className="event-preview small">
                  <Icon name="refresh" size={14} /> {preview.text[0]!.toUpperCase() + preview.text.slice(1)}
                  {preview.next.length > 0 && <> · nächste: {preview.next.map((d) => dateDe(d).slice(0, 6)).join(', ')}</>}
                </p>
              )}
            </fieldset>

            <div className="event-columns">
              <fieldset className="event-section">
                <legend>Darstellung und Erinnerung</legend>
                <div className="field" role="group" aria-labelledby="event-color">
                  <span id="event-color">Farbe</span>
                  <div className="color-swatches">
                    {EVENT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        className={`swatch ${form.color === c.value ? 'active' : ''}`}
                        style={{ background: c.value }}
                        aria-label={c.label}
                        aria-pressed={form.color === c.value}
                        title={c.label}
                        onClick={() => set('color', c.value)}
                      />
                    ))}
                  </div>
                </div>
                <Field label="Erinnerung" hint="Auf der Startseite und in der Kopfleiste">
                  <select value={form.reminderDays ?? ''} onChange={(e) => set('reminderDays', e.target.value === '' ? null : Number(e.target.value))}>
                    {REMINDER_OPTIONS.map((o) => (
                      <option key={String(o.value)} value={o.value ?? ''}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </fieldset>
              <LinkFields form={form} set={set} />
            </div>
          </>
        )}

        {single && occurrence?.changed && (
          <p className="small">
            Dieser Termin wurde einzeln geändert.{' '}
            <button type="button" className="link-btn" onClick={() => restore(occurrence.occurrence)} disabled={busy}>
              Wie in der Reihe wiederherstellen
            </button>
          </p>
        )}
        {exceptions.length > 0 && (
          <div className="event-section">
            <h3>Einzeln geänderte und abgesagte Termine</h3>
            <p className="hint">Ändern Sie Datum oder Wiederholung der Reihe, gelten diese Ausnahmen nicht mehr.</p>
            <ul className="exception-list">
              {exceptions.map((x) => (
                <li key={x.occurrence}>
                  <span>
                    {shortDate(x.occurrence)} {x.occurrence.slice(0, 4)}:{' '}
                    {x.cancelled ? <strong>abgesagt</strong> : x.date && x.date !== x.occurrence ? `verschoben auf ${dateDe(x.date)}` : 'geändert'}
                  </span>
                  <button type="button" className="btn btn-sm" onClick={() => restore(x.occurrence)} disabled={busy}>
                    <Icon name="undo" size={14} /> Wiederherstellen
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}

function LinkFields({ form, set }: { form: Form; set: <K extends keyof Form>(key: K, value: Form[K]) => void }) {
  const { meta } = useSession();
  return (
    <fieldset className="event-section">
      <legend>Verknüpfung</legend>
      <Field label="Verknüpfen mit" hint="Am Termin erscheint „Jetzt prüfen“ bzw. „Inventur beginnen“.">
        <select value={form.linkType} onChange={(e) => set('linkType', e.target.value as LinkType)}>
          <option value="">Nichts</option>
          <option value="inspection" disabled={!meta.inspectionTypes.length}>
            Prüfung
          </option>
          <option value="stocktake">Inventur</option>
        </select>
      </Field>
      {form.linkType === 'inspection' && (
        <>
          <Field label="Prüfart">
            <select value={form.typeId} onChange={(e) => set('typeId', e.target.value)}>
              <option value="">Bitte wählen …</option>
              {meta.inspectionTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          {meta.vehicles.length > 0 && (
            <Field label="Fahrzeug">
              <select value={form.vehicleId} onChange={(e) => set('vehicleId', e.target.value)}>
                <option value="">Alle</option>
                {meta.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Kategorie">
            <select value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">Alle</option>
              {meta.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      {form.linkType === 'stocktake' && (
        <Field label="Lagerort">
          <select value={form.locationId} onChange={(e) => set('locationId', e.target.value)}>
            <option value="">Alle Lagerorte</option>
            {meta.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
      )}
    </fieldset>
  );
}
