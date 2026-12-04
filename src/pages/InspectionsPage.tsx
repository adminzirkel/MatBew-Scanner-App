/**
 * Prüfungen: fällige Prüfungen im Blick (filterbar nach Prüfart, Fahrzeug, Kategorie), Geräte
 * nacheinander scannen und als geprüft eintragen, Prüfprotokoll und Prüfliste drucken.
 */
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { DueInspection, InspectionRecord, InspectionResult, InspectionScanResult, Material, ScanLookup } from '../../shared/types';
import { INSPECTION_RESULT_LABELS } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { InspectionChecklistSheet, InspectionProtocolSheet } from '../components/InspectionSheet';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { confirmDialog } from '../components/Modal';
import { PrintPortal } from '../components/PrintPortal';
import { useToast } from '../components/Toast';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiDelete, apiGet, apiPost, errorText, useApi } from '../lib/api';
import { formatDate, relativeDays, todayIso } from '../lib/format';
import { A4_PAGE, printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';

type Tab = 'faellig' | 'pruefen' | 'protokoll';

const TABS: { key: Tab; label: string; staff?: boolean }[] = [
  { key: 'faellig', label: 'Fällig' },
  { key: 'pruefen', label: 'Prüfen (Scan)', staff: true },
  { key: 'protokoll', label: 'Prüfprotokoll' },
];

const RANGES = [
  { key: 'ueberfaellig', label: 'Überfällig', until: () => todayIso(-1) },
  { key: '30', label: 'Fällig in 30 Tagen', until: () => todayIso(30) },
  { key: '90', label: 'Fällig in 90 Tagen', until: () => todayIso(90) },
  { key: 'alle', label: 'Alle Termine', until: () => null },
] as const;

type Tone = 'ok' | 'warn' | 'error';

export function InspectionsPage() {
  const [params, setParams] = useSearchParams();
  const { meta } = useSession();
  const staff = useCan('staff');
  const tab = (TABS.find((t) => t.key === params.get('ansicht') && (!t.staff || staff))?.key ?? 'faellig') as Tab;
  const typeId = params.get('pruefart') ?? '';
  const vehicleId = params.get('fahrzeug') ?? '';
  const categoryId = params.get('kategorie') ?? '';

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const filterQuery = new URLSearchParams();
  if (typeId) filterQuery.set('typeId', typeId);
  if (vehicleId) filterQuery.set('vehicleId', vehicleId);
  if (categoryId) filterQuery.set('categoryId', categoryId);

  const vehicles = useMemo(() => new Map(meta.vehicles.map((v) => [v.id, v.name])), [meta.vehicles]);
  const locations = useMemo(() => new Map(meta.locations.map((l) => [l.id, l.name])), [meta.locations]);
  const place = (d: { vehicleId: number | null; locationId: number | null }) =>
    [d.vehicleId ? vehicles.get(d.vehicleId) : '', d.locationId ? locations.get(d.locationId) : ''].filter(Boolean).join(' · ');
  const scope =
    [
      typeId && meta.inspectionTypes.find((t) => String(t.id) === typeId)?.name,
      vehicleId && `Fahrzeug ${vehicles.get(Number(vehicleId)) ?? ''}`,
      categoryId && `Kategorie ${meta.categories.find((c) => String(c.id) === categoryId)?.name ?? ''}`,
    ]
      .filter(Boolean)
      .join(' · ') || 'Alle Prüfarten und Geräte';

  return (
    <div className="page">
      <PageHeader title="Prüfungen" subtitle="Fällige Prüfungen, Geräte per Scan als geprüft eintragen, Prüfprotokoll drucken." />
      {meta.inspectionTypes.length === 0 ? (
        <section className="card">
          <Empty title="Noch keine Prüfarten" text="Prüfarten mit Frist (z. B. Sichtprüfung alle 6 Monate) legen Administratoren unter Einstellungen → Stammdaten an.">
            <Link to="/einstellungen/stammdaten" className="btn">
              <Icon name="settings" /> Zu den Stammdaten
            </Link>
          </Empty>
        </section>
      ) : (
        <>
          <div className="toolbar">
            <div className="segmented" role="tablist">
              {TABS.filter((t) => !t.staff || staff).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={t.key === tab}
                  className={t.key === tab ? 'active' : ''}
                  onClick={() => setParam('ansicht', t.key === 'faellig' ? '' : t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <select value={typeId} onChange={(e) => setParam('pruefart', e.target.value)} aria-label="Prüfart">
              <option value="">{tab === 'pruefen' ? 'Prüfart wählen …' : 'Alle Prüfarten'}</option>
              {meta.inspectionTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {meta.vehicles.length > 0 && (
              <select value={vehicleId} onChange={(e) => setParam('fahrzeug', e.target.value)} aria-label="Fahrzeug">
                <option value="">Alle Fahrzeuge</option>
                {meta.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            )}
            <select value={categoryId} onChange={(e) => setParam('kategorie', e.target.value)} aria-label="Kategorie">
              <option value="">Alle Kategorien</option>
              {meta.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {tab === 'faellig' && <DueView filterQuery={filterQuery} scope={scope} place={place} onInspect={() => setParam('ansicht', 'pruefen')} />}
          {tab === 'pruefen' && <ScanView typeId={typeId ? Number(typeId) : null} filterQuery={filterQuery} place={place} />}
          {tab === 'protokoll' && <ProtocolView filterQuery={filterQuery} scope={scope} />}
        </>
      )}
    </div>
  );
}

function DueBadge({ due }: { due: string | null }) {
  const today = todayIso();
  if (!due) return <span className="badge badge-warn">noch nie geprüft</span>;
  return (
    <span className={due < today ? 'text-danger' : due <= todayIso(30) ? 'text-warn' : ''}>
      {formatDate(due)}
      <span className="cell-sub">{relativeDays(due)}</span>
    </span>
  );
}

function StateNote({ d }: { d: Pick<DueInspection, 'status' | 'issued'> }) {
  if (d.status === 'repair') return <span className="badge badge-warn">Instandsetzung</span>;
  if (d.issued) return <span className="badge badge-out">ausgegeben</span>;
  return null;
}

function DueView({
  filterQuery,
  scope,
  place,
  onInspect,
}: {
  filterQuery: URLSearchParams;
  scope: string;
  place: (d: DueInspection) => string;
  onInspect: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const staff = useCan('staff');
  const { meta } = useSession();
  const range = RANGES.find((r) => r.key === params.get('zeitraum')) ?? RANGES[1];
  const until = range.until();
  const q = new URLSearchParams(filterQuery);
  if (until) q.set('until', until);
  const { data, error, loading } = useApi<DueInspection[]>(`/inspections/due?${q.toString()}`);
  const due = data ?? [];
  const today = todayIso();
  const overdue = due.filter((d) => !d.nextDue || d.nextDue < today).length;

  const print = async () => {
    const r = await printPages(A4_PAGE);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };

  return (
    <>
      <div className="toolbar">
        <div className="segmented">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              className={r.key === range.key ? 'active' : ''}
              onClick={() => {
                const next = new URLSearchParams(params);
                if (r.key === '30') next.delete('zeitraum');
                else next.set('zeitraum', r.key);
                setParams(next, { replace: true });
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
        <span className="muted small">
          {loading ? 'Lädt …' : `${due.length} ${due.length === 1 ? 'Prüfung' : 'Prüfungen'}${overdue ? `, davon ${overdue} überfällig oder noch nie geprüft` : ''}`}
        </span>
        <span className="spacer" />
        <button type="button" className="btn" disabled={!due.length} onClick={() => void print()}>
          <Icon name="printer" /> Prüfliste drucken
        </button>
        {staff && (
          <button type="button" className="btn btn-primary" disabled={!due.length} onClick={onInspect}>
            <Icon name="scan" /> Jetzt prüfen
          </button>
        )}
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && due.length === 0 ? (
          <Empty title="Nichts fällig" text={until ? `Bis ${formatDate(until)} ist keine Prüfung fällig.` : 'Keine Prüfungen eingetragen.'} />
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th>SN / VersNr</th>
                <th>Bezeichnung</th>
                <th>Prüfart</th>
                <th>Zuletzt</th>
                <th>Fällig</th>
                <th>Standort</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {due.map((d) => (
                <tr key={`${d.materialId}-${d.typeId}`} onClick={() => navigate(`/material/${d.materialId}`)}>
                  <td className="mono nowrap">{d.materialIdent}</td>
                  <td>{d.materialName}</td>
                  <td>{d.typeName}</td>
                  <td className="nowrap">{d.lastDone ? formatDate(d.lastDone) : <span className="muted">–</span>}</td>
                  <td className="nowrap">
                    <DueBadge due={d.nextDue} />
                  </td>
                  <td>{place(d) || <span className="muted">–</span>}</td>
                  <td>
                    <StateNote d={d} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {due.length > 0 && (
        <PrintPortal>
          <InspectionChecklistSheet due={due} scope={scope} until={until ? formatDate(until) : 'alle Termine'} place={place} settings={meta.settings} />
        </PrintPortal>
      )}
    </>
  );
}

function ScanView({ typeId, filterQuery, place }: { typeId: number | null; filterQuery: URLSearchParams; place: (d: DueInspection) => string }) {
  const toast = useToast();
  const { meta } = useSession();
  const { settings } = useScanner();
  const [date, setDate] = useState(todayIso());
  const [result, setResult] = useState<InspectionResult>('passed');
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const [last, setLast] = useState<{ tone: Tone; text: string } | null>(null);
  const [done, setDone] = useState<InspectionRecord[]>([]);
  const busy = useRef(false);
  const type = meta.inspectionTypes.find((t) => t.id === typeId) ?? null;
  const q = new URLSearchParams(filterQuery);
  q.set('until', todayIso(30));
  const { data: due } = useApi<DueInspection[]>(type ? `/inspections/due?${q.toString()}` : null);

  const signal = (tone: Tone) => {
    if (settings.beep) beep(tone === 'error' ? 'error' : 'ok');
  };

  const inspect = async (materialId: number) => {
    if (!type) {
      signal('error');
      setLast({ tone: 'error', text: 'Bitte zuerst oben die Prüfart wählen.' });
      return;
    }
    const r = await apiPost<InspectionScanResult>('/inspections', { materialId, typeId: type.id, date, result, note });
    const who = `${r.record.materialIdent} „${r.record.materialName}“`;
    if (r.duplicate) {
      signal('warn');
      setLast({ tone: 'warn', text: `${who}: ${type.name} am ${formatDate(date)} bereits eingetragen.` });
      return;
    }
    signal(r.record.result === 'failed' ? 'warn' : 'ok');
    setDone((list) => [r.record, ...list.filter((x) => x.id !== r.record.id)]);
    setNote('');
    setLast(
      r.record.result === 'failed'
        ? { tone: 'warn', text: `${who}: nicht bestanden – in Instandsetzung.` }
        : {
            tone: 'ok',
            text: `${who}: ${type.name} eingetragen, nächste ${r.record.nextDue ? formatDate(r.record.nextDue) : '–'}${r.added ? ' (Prüfart neu am Gerät)' : ''}.`,
          },
    );
  };

  const run = async (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await fn();
    } catch (err) {
      signal('error');
      setLast({ tone: 'error', text: errorText(err) });
    } finally {
      busy.current = false;
    }
  };

  const byCode = (raw: string) =>
    run(async () => {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(raw)}`);
      if (r.kind !== 'material') throw new Error(`Unbekannter Code: ${raw}`);
      await inspect(r.material.id);
    });

  useScanHandler((s) => void byCode(s.raw));

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void byCode(code.trim());
    setCode('');
  };

  const undo = async (rec: InspectionRecord) => {
    if (!confirmDialog(`Prüfung von ${rec.materialIdent} „${rec.materialName}“ zurücknehmen?`)) return;
    try {
      await apiDelete(`/inspections/records/${rec.id}`);
      setDone((list) => list.filter((x) => x.id !== rec.id));
      setLast({ tone: 'ok', text: `${rec.materialIdent}: Prüfung zurückgenommen.` });
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const doneKeys = new Set(done.map((r) => `${r.materialId}-${r.typeId}`));
  const remaining = (due ?? []).filter((d) => !doneKeys.has(`${d.materialId}-${d.typeId}`));

  return (
    <div className="inspect-grid">
      <section className="card">
        <div className="step-head">
          <h2>Prüfen</h2>
          <span className="scan-hint">
            <Icon name="scan" size={16} /> QR-Code scannen
          </span>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>Prüfdatum</span>
            <input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value || todayIso())} />
          </label>
          <div className="field">
            <span>Ergebnis der nächsten Scans</span>
            <div className="segmented">
              {(['passed', 'failed'] as const).map((r) => (
                <button key={r} type="button" className={result === r ? 'active' : ''} onClick={() => setResult(r)}>
                  {INSPECTION_RESULT_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
          <label className="field wide">
            <span>Bemerkung zum nächsten Gerät{result === 'failed' ? ' (Mangel)' : ''}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={result === 'failed' ? 'z. B. Antenne gebrochen' : 'optional'} />
          </label>
        </div>
        {!type ? (
          <p className="warn-box">Bitte oben die Prüfart wählen, dann die Geräte nacheinander scannen.</p>
        ) : (
          <>
            <form className="row" onSubmit={submitCode}>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Oder Seriennummer bzw. Code eintippen" aria-label="Seriennummer oder Code" />
              <button type="submit" className="btn" disabled={!code.trim()}>
                Eintragen
              </button>
            </form>
            <MaterialSearch placeholder="Gerät suchen und als geprüft eintragen" onPick={(m: Material) => void run(() => inspect(m.id))} />
          </>
        )}
        {last ? (
          <p className={`scan-result scan-result-${last.tone}`} role="status">
            <Icon name={last.tone === 'ok' ? 'check' : 'alert'} size={18} />
            <span>{last.text}</span>
          </p>
        ) : (
          type && (
            <p className="muted small">
              {type.name}: Jedes gescannte Gerät wird mit {result === 'passed' ? '„bestanden“' : '„nicht bestanden“ (→ Instandsetzung)'} eingetragen.
            </p>
          )
        )}

        <h3 className="section-title">Heute in dieser Sitzung ({done.length})</h3>
        {done.length === 0 ? (
          <p className="muted small">Noch nichts eingetragen.</p>
        ) : (
          <table className="table compact">
            <tbody>
              {done.map((r) => (
                <tr key={r.id}>
                  <td className="mono nowrap">{r.materialIdent}</td>
                  <td>
                    {r.materialName}
                    {r.note && <div className="cell-sub">{r.note}</div>}
                  </td>
                  <td>
                    <span className={`badge ${r.result === 'failed' ? 'badge-danger' : 'badge-ok'}`}>{INSPECTION_RESULT_LABELS[r.result]}</span>
                  </td>
                  <td className="nowrap small">{r.nextDue ? `nächste ${formatDate(r.nextDue)}` : ''}</td>
                  <td className="right">
                    <button type="button" className="icon-btn" onClick={() => void undo(r)} title="Zurücknehmen" aria-label={`${r.materialIdent} zurücknehmen`}>
                      <Icon name="undo" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <div className="step-head">
          <h2>Noch fällig{type ? ` (${remaining.length})` : ''}</h2>
          <span className="muted small">in den nächsten 30 Tagen</span>
        </div>
        {!type ? (
          <p className="muted small">Nach Wahl der Prüfart erscheinen hier die Geräte, die noch geprüft werden müssen.</p>
        ) : remaining.length === 0 ? (
          <Empty title="Alles geprüft" text={`Keine ${type.name} mehr fällig.`} />
        ) : (
          <ul className="mini-list due-remaining">
            {remaining.slice(0, 200).map((d) => (
              <li key={`${d.materialId}-${d.typeId}`} className="with-action">
                <div>
                  <strong>
                    <span className="mono">{d.materialIdent}</span> {d.materialName}
                  </strong>
                  <span>
                    {d.nextDue ? `fällig ${formatDate(d.nextDue)} (${relativeDays(d.nextDue)})` : 'noch nie geprüft'}
                    {place(d) ? ` · ${place(d)}` : ''}
                  </span>
                </div>
                <StateNote d={d} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ProtocolView({ filterQuery, scope }: { filterQuery: URLSearchParams; scope: string }) {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const staff = useCan('staff');
  const { meta } = useSession();
  const from = params.get('von') ?? todayIso(-30);
  const to = params.get('bis') ?? todayIso();
  const result = params.get('ergebnis') ?? '';
  const q = new URLSearchParams(filterQuery);
  q.set('from', from);
  q.set('to', to);
  if (result) q.set('result', result);
  const { data, error, loading } = useApi<InspectionRecord[]>(`/inspections/records?${q.toString()}`);
  const records = data ?? [];
  const period = from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const print = async () => {
    const r = await printPages(A4_PAGE);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };
  const pdf = async () => {
    const file = await savePdf({ ...A4_PAGE, defaultName: `Pruefprotokoll_${from}_${to}.pdf` });
    if (file) toast(`Gespeichert: ${file}`);
  };
  const undo = async (rec: InspectionRecord) => {
    if (!confirmDialog(`Prüfung von ${rec.materialIdent} „${rec.materialName}“ vom ${formatDate(rec.doneOn)} zurücknehmen?`)) return;
    try {
      await apiDelete(`/inspections/records/${rec.id}`);
      toast('Prüfung zurückgenommen.');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <>
      <div className="toolbar">
        <label className="inline-field">
          <span>Von</span>
          <input type="date" value={from} max={to} onChange={(e) => setParam('von', e.target.value)} aria-label="Von" />
        </label>
        <label className="inline-field">
          <span>Bis</span>
          <input type="date" value={to} min={from} onChange={(e) => setParam('bis', e.target.value)} aria-label="Bis" />
        </label>
        <select value={result} onChange={(e) => setParam('ergebnis', e.target.value)} aria-label="Ergebnis">
          <option value="">Alle Ergebnisse</option>
          <option value="passed">Bestanden</option>
          <option value="failed">Nicht bestanden</option>
        </select>
        <span className="spacer" />
        <button type="button" className="btn" disabled={!records.length} onClick={() => void pdf()}>
          <Icon name="download" /> Als PDF
        </button>
        <button type="button" className="btn btn-primary" disabled={!records.length} onClick={() => void print()}>
          <Icon name="printer" /> Prüfprotokoll drucken
        </button>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && records.length === 0 ? (
          <Empty title="Keine Prüfungen" text={`Im Zeitraum ${period} wurde nichts geprüft.`} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Geprüft</th>
                <th>SN / VersNr</th>
                <th>Bezeichnung</th>
                <th>Prüfart</th>
                <th>Ergebnis</th>
                <th>Nächste</th>
                <th>Prüfer</th>
                {staff && <th />}
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{formatDate(r.doneOn)}</td>
                  <td className="mono nowrap">{r.materialId ? <Link to={`/material/${r.materialId}`}>{r.materialIdent}</Link> : r.materialIdent}</td>
                  <td>
                    {r.materialName}
                    {r.note && <div className="cell-sub">{r.note}</div>}
                  </td>
                  <td>{r.typeName}</td>
                  <td>
                    <span className={`badge ${r.result === 'failed' ? 'badge-danger' : 'badge-ok'}`}>{INSPECTION_RESULT_LABELS[r.result]}</span>
                  </td>
                  <td className="nowrap">{r.nextDue ? formatDate(r.nextDue) : <span className="muted">–</span>}</td>
                  <td>{r.userName}</td>
                  {staff && (
                    <td className="right">
                      {r.canUndo && (
                        <button type="button" className="icon-btn" onClick={() => void undo(r)} title="Zurücknehmen" aria-label={`${r.materialIdent} zurücknehmen`}>
                          <Icon name="undo" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {records.length > 0 && (
        <PrintPortal>
          <InspectionProtocolSheet records={records} scope={scope} period={period} settings={meta.settings} />
        </PrintPortal>
      )}
    </>
  );
}
