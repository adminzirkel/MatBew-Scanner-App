/**
 * CSV-Import von Material oder Personen: Datei wählen → Spalten zuordnen → prüfen → importieren.
 * Die Datei wird hier gelesen; Umwandlung, Prüfung und Dublettenerkennung übernimmt der Datenkern.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { decodeCsvBytes, parseCsv, toCsv } from '../../shared/csv';
import {
  importFields,
  MAX_IMPORT_ROWS,
  suggestMapping,
  type ImportCheckResult,
  type ImportKind,
  type ImportResult,
  type ImportRow,
} from '../../shared/importSpec';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { apiPost, errorText } from '../lib/api';
import { saveTextFile } from '../lib/files';
import { useCan, useSession } from '../lib/session';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const PREVIEW_ROWS = 300;

const TEXT: Record<
  ImportKind,
  {
    title: string;
    back: string;
    backLabel: string;
    singular: string;
    plural: string;
    api: string;
    template: string;
  }
> = {
  materials: {
    title: 'Material importieren',
    back: '/material',
    backLabel: 'Material',
    singular: 'Material',
    plural: 'Materialien',
    api: '/import/materials',
    template: 'MatBew-Vorlage-Material.csv',
  },
  persons: {
    title: 'Personen importieren',
    back: '/personen',
    backLabel: 'Personen',
    singular: 'Person',
    plural: 'Personen',
    api: '/import/persons',
    template: 'MatBew-Vorlage-Personen.csv',
  },
};

interface LoadedFile {
  name: string;
  headers: string[];
  rows: string[][];
}

export function ImportPage({ kind }: { kind: ImportKind }) {
  const { meta } = useSession();
  const admin = useCan('admin');
  const toast = useToast();
  const navigate = useNavigate();
  const text = TEXT[kind];
  const count = (n: number) => `${n} ${n === 1 ? text.singular : text.plural}`;
  const fields = useMemo(() => importFields(kind, meta.fields), [kind, meta.fields]);
  const fileInput = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLElement>(null);

  const [file, setFile] = useState<LoadedFile | null>(null);
  const [mapping, setMapping] = useState<string[]>([]);
  const [createMissing, setCreateMissing] = useState(true);
  const [check, setCheck] = useState<ImportCheckResult | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<ImportResult | null>(null);

  const reset = () => {
    setFile(null);
    setMapping([]);
    setCheck(null);
    setDone(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    setCheck(null);
    setDone(null);
    try {
      if (f.size > MAX_FILE_BYTES) throw new Error('Die Datei ist zu groß (höchstens 20 MB).');
      const table = parseCsv(decodeCsvBytes(new Uint8Array(await f.arrayBuffer())));
      if (table.length < 2) throw new Error('Die Datei enthält keine Datenzeilen. In der ersten Zeile müssen die Spaltenüberschriften stehen.');
      const [headers, ...rows] = table;
      if (rows.length > MAX_IMPORT_ROWS)
        throw new Error(`Die Datei hat ${rows.length} Zeilen – bitte höchstens ${MAX_IMPORT_ROWS} auf einmal importieren.`);
      setFile({ name: f.name, headers: headers!, rows });
      setMapping(suggestMapping(headers!, fields));
    } catch (err) {
      setFile(null);
      toast(errorText(err), 'error');
    }
  };

  const setColumn = (index: number, key: string) => {
    setCheck(null);
    // Ein Feld kann nur einer Spalte zugeordnet sein
    setMapping((m) => m.map((k, i) => (i === index ? key : key && k === key ? '' : k)));
  };

  const rowsForApi = (): ImportRow[] =>
    (file?.rows ?? []).map((cells) => {
      const row: ImportRow = {};
      mapping.forEach((key, i) => {
        if (key) row[key] = cells[i] ?? '';
      });
      return row;
    });

  const missingRequired = fields.filter((f) => f.required && !mapping.includes(f.key));
  // „Nachname, Vorname“ in einer Spalte geht auch – Pflicht ist dann nur die Nachname-Spalte.
  const canCheck = !!file && mapping.some(Boolean) && missingRequired.length === 0;

  const runCheck = async () => {
    setBusy(true);
    try {
      setCheck(
        await apiPost<ImportCheckResult>(`${text.api}/check`, {
          rows: rowsForApi(),
          createMissing: admin && createMissing,
        }),
      );
      requestAnimationFrame(() =>
        resultRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        }),
      );
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    setConfirm(false);
    setBusy(true);
    try {
      const result = await apiPost<ImportResult>(text.api, {
        rows: rowsForApi(),
        createMissing: admin && createMissing,
      });
      setDone(result);
      toast(`${count(result.createdIds.length)} importiert.`);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = async () => {
    const content = toCsv(
      fields.map((f) => f.label),
      [fields.map((f) => f.example ?? '')],
    );
    await saveTextFile(text.template, content);
  };

  if (done) {
    return (
      <div className="page narrow">
        <div className="card success-card">
          <div className="success-icon">
            <Icon name="check" size={34} />
          </div>
          <h1>
            {count(done.createdIds.length)} importiert
          </h1>
          <p className="muted">
            {[
              done.createdCategories.length > 0 && `Neue Kategorien: ${done.createdCategories.join(', ')}.`,
              done.createdLocations.length > 0 && `Neue Lagerorte: ${done.createdLocations.join(', ')}.`,
              done.duplicates + done.errors > 0 && `${done.duplicates + done.errors} Zeilen wurden übersprungen.`,
              done.backedUp && 'Vor dem Import wurde automatisch gesichert.',
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
          <div className="row center">
            {kind === 'materials' && done.createdIds.length > 0 && (
              <button type="button" className="btn btn-primary" onClick={() => navigate(`/etiketten/drucken?ids=${done.createdIds.join(',')}`)}>
                <Icon name="printer" /> Etiketten drucken
              </button>
            )}
            <Link to={text.back} className="btn">
              Zu {text.backLabel === 'Material' ? 'den Materialien' : 'den Personen'}
            </Link>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Weitere Datei importieren
            </button>
          </div>
        </div>
      </div>
    );
  }

  const shown = check ? check.rows.filter((r) => !onlyProblems || r.status !== 'ok').slice(0, PREVIEW_ROWS) : [];
  const missing = check ? [...check.missingCategories.map((n) => `Kategorie „${n}“`), ...check.missingLocations.map((n) => `Lagerort „${n}“`)] : [];

  return (
    <div className="page">
      <Link to={text.back} className="back-link">
        <Icon name="chevronLeft" size={16} /> {text.backLabel}
      </Link>
      <PageHeader title={text.title} subtitle="Vorhandene Listen aus Excel oder einem anderen Programm übernehmen." />

      <div className="form-stack">
        <section className="card">
          <div className="step-head">
            <span className="step-no">1</span>
            <h2>Datei wählen</h2>
          </div>
          <div className="row wrap">
            <label className="btn btn-primary">
              <Icon name="file" /> CSV-Datei wählen …
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.txt,text/csv"
                hidden
                onChange={(e) => void loadFile(e.target.files?.[0])}
                data-testid="import-file"
              />
            </label>
            <button type="button" className="btn" onClick={() => void downloadTemplate()}>
              <Icon name="download" /> Vorlage herunterladen
            </button>
            {file && (
              <span className="muted">
                <strong>{file.name}</strong> · {file.rows.length} Zeilen · {file.headers.length} Spalten
              </span>
            )}
          </div>
          <p className="hint mt">
            Aus Excel: <strong>Datei → Speichern unter → „CSV UTF-8 (durch Trennzeichen getrennt)“</strong>. In der ersten Zeile müssen die
            Spaltenüberschriften stehen. Datumsangaben wie 15.03.2024 und Beträge wie 1.234,56 werden erkannt.
            {kind === 'materials' && ' Materialnummern und QR-Codes vergibt MatBew immer neu.'}
          </p>
        </section>

        {file && (
          <section className="card flush">
            <div className="card-head">
              <div className="step-head flat">
                <span className="step-no">2</span>
                <h2>Spalten zuordnen</h2>
              </div>
            </div>
            {missingRequired.length > 0 && (
              <p className="warn-box import-warn">
                <Icon name="alert" size={16} /> Bitte eine Spalte für <strong>{missingRequired.map((f) => f.label).join(', ')}</strong> zuordnen.
              </p>
            )}
            <table className="table compact">
              <thead>
                <tr>
                  <th>Spalte in der Datei</th>
                  <th>Beispiel</th>
                  <th>Feld in MatBew</th>
                </tr>
              </thead>
              <tbody>
                {file.headers.map((h, i) => {
                  const field = fields.find((f) => f.key === mapping[i]);
                  return (
                    <tr key={i}>
                      <td className="strong">{h || <span className="muted">(ohne Überschrift)</span>}</td>
                      <td className="muted import-sample">{file.rows.find((r) => r[i])?.[i] ?? ''}</td>
                      <td>
                        <select value={mapping[i] ?? ''} onChange={(e) => setColumn(i, e.target.value)} aria-label={`Feld für Spalte ${h}`}>
                          <option value="">– nicht übernehmen –</option>
                          {fields.map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                              {f.required ? ' *' : ''}
                            </option>
                          ))}
                        </select>
                        {field?.hint && <div className="hint">{field.hint}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {file && (
          <section className="card import-check" ref={resultRef}>
            <div className="step-head">
              <span className="step-no">3</span>
              <h2>Prüfen und importieren</h2>
            </div>
            {kind === 'materials' &&
              (admin ? (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={createMissing}
                    onChange={(e) => {
                      setCreateMissing(e.target.checked);
                      setCheck(null);
                    }}
                  />
                  <span>Fehlende Kategorien und Lagerorte anlegen</span>
                </label>
              ) : (
                <p className="hint">Kategorien und Lagerorte müssen schon angelegt sein (neue anlegen dürfen nur Administratoren).</p>
              ))}
            <div className="row wrap mt">
              <button type="button" className="btn" disabled={!canCheck || busy} onClick={() => void runCheck()}>
                <Icon name="check" /> Prüfen
              </button>
              {check && (
                <button type="button" className="btn btn-primary" disabled={check.ok === 0 || busy} onClick={() => setConfirm(true)}>
                  <Icon name="download" /> {count(check.ok)} importieren
                </button>
              )}
            </div>

            {check && (
              <>
                <div className="row wrap mt" data-testid="import-summary">
                  <span className="badge badge-ok">{check.ok} werden angelegt</span>
                  {check.duplicates > 0 && <span className="badge badge-warn">{check.duplicates} {check.duplicates === 1 ? 'Dublette' : 'Dubletten'}</span>}
                  {check.errors > 0 && <span className="badge badge-danger">{check.errors} fehlerhaft</span>}
                </div>
                {missing.length > 0 && <p className="info-box mt">Wird neu angelegt: {missing.join(', ')}.</p>}
                {(check.duplicates > 0 || check.errors > 0) && (
                  <p className="hint mt">
                    Dubletten und fehlerhafte Zeilen werden übersprungen. Fehler in der Datei korrigieren und neu wählen, um sie mitzunehmen.
                  </p>
                )}
                <div className="row mt">
                  <label className="check">
                    <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
                    <span>Nur Zeilen mit Hinweisen zeigen</span>
                  </label>
                </div>
                {shown.length > 0 && (
                  <table className="table compact mt">
                    <thead>
                      <tr>
                        <th className="num">Zeile</th>
                        <th>Eintrag</th>
                        <th>Ergebnis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => (
                        <tr key={r.line}>
                          <td className="num muted">{r.line}</td>
                          <td>{r.title}</td>
                          <td>
                            {r.status === 'ok' ? (
                              <span className="badge badge-ok">wird angelegt</span>
                            ) : (
                              <>
                                <span className={`badge ${r.status === 'duplicate' ? 'badge-warn' : 'badge-danger'}`}>
                                  {r.status === 'duplicate' ? 'Dublette' : 'Fehler'}
                                </span>{' '}
                                <span className="small">{r.message}</span>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {check.rows.length > PREVIEW_ROWS && shown.length === PREVIEW_ROWS && (
                  <p className="hint mt">Es werden die ersten {PREVIEW_ROWS} Zeilen gezeigt.</p>
                )}
              </>
            )}
          </section>
        )}
      </div>

      {confirm && check && (
        <Modal
          title="Import starten"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirm(false)}>
                Abbrechen
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void runImport()}>
                {count(check.ok)} anlegen
              </button>
            </>
          }
        >
          <p>
            Es {check.ok === 1 ? 'wird' : 'werden'} <strong>{count(check.ok)}</strong> angelegt
            {check.duplicates + check.errors > 0 ? `, ${check.duplicates + check.errors} Zeilen werden übersprungen` : ''}.
          </p>
          <p className="muted small">
            Vorher wird automatisch eine Sicherung erstellt. Mit ihr lässt sich der Stand vor dem Import wiederherstellen.
          </p>
        </Modal>
      )}
    </div>
  );
}
