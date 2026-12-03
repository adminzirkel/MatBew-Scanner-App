/**
 * Eine Ausgabe: Ausgabeliste ansehen und korrigieren (wie in einer Tabellenkalkulation), Material
 * ergänzen oder stornieren, Rücknahme, Unterschrift vermerken und die Liste drucken.
 * Eine Leihe (kind = 'loan') sieht genauso aus, hat aber einen Entleiher und druckt den Leihschein.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Issue, IssueLine, ScanLookup } from '../../shared/types';
import { Icon } from '../components/Icons';
import { IssueSheet, ISSUE_SHEET_PAGE, SheetPreview } from '../components/IssueSheet';
import { LoanSheet, LOAN_SHEET_PAGE } from '../components/LoanSheet';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { Modal, confirmDialog } from '../components/Modal';
import { PrintPortal } from '../components/PrintPortal';
import { SheetGrid, type GridChange, type GridRow } from '../components/SheetGrid';
import { useToast } from '../components/Toast';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiDelete, apiGet, apiPost, apiPut, errorText, useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, todayIso } from '../lib/format';
import { printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';
import { parseQuantity } from './IssuePage';

const openQty = (l: IssueLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;

export function issueState(issue: Pick<Issue, 'closedAt' | 'dueAt'>): { label: string; tone: string } {
  if (issue.closedAt) return { label: 'Abgeschlossen', tone: 'muted' };
  if (issue.dueAt && issue.dueAt < todayIso()) return { label: 'Überfällig', tone: 'danger' };
  return { label: 'Offen', tone: 'partial' };
}

export function LineStatus({ line }: { line: IssueLine }) {
  if (line.consumed) return <span className="badge badge-muted">Verbraucht</span>;
  if (openQty(line) <= 0) return <span className="badge badge-ok">Zurück {line.returnedAt ? formatDate(line.returnedAt.slice(0, 10)) : ''}</span>;
  if (line.returnedQty > 0)
    return (
      <span className="badge badge-partial">
        {formatQuantity(line.returnedQty)} zurück, {formatQuantity(openQty(line))} offen
      </span>
    );
  return <span className="badge badge-warn">Offen</span>;
}

export function IssueDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { settings: scanSettings } = useScanner();
  const { data: issue, error, reload } = useApi<Issue>(`/issues/${id}`);
  const { data: recipients } = useApi<string[]>('/recipients');
  const [returning, setReturning] = useState(false);
  const [editInfo, setEditInfo] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [gridVersion, setGridVersion] = useState(0);
  const printed = useRef(false);

  const page = issue?.kind === 'loan' ? LOAN_SHEET_PAGE : ISSUE_SHEET_PAGE;
  const print = async () => {
    const r = await printPages(page);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };

  // direkt nach der Ausgabe: Ausgabeliste sofort drucken
  useEffect(() => {
    if (!issue || printed.current || params.get('drucken') !== '1') return;
    printed.current = true;
    setParams({}, { replace: true });
    void print();
  }, [issue]); // eslint-disable-line

  const editable = Boolean(staff && issue && (!issue.signedAt || unlocked));

  const addMaterial = async (materialId: number) => {
    if (!issue) return;
    try {
      // Leihe: neue Zeilen gehören zum selben Entleiher
      const recipient = issue.kind === 'loan' ? (issue.lines[0]?.recipient ?? issue.recipients) : '';
      await apiPost<Issue>(`/issues/${issue.id}/lines`, { lines: [{ materialId, quantity: 1, recipient }] });
      if (scanSettings.beep) beep('ok');
      toast('Zeile hinzugefügt.');
    } catch (err) {
      if (scanSettings.beep) beep('error');
      toast(errorText(err), 'error');
    }
  };

  // QR-Code scannen ergänzt die Liste, solange sie bearbeitet werden darf
  useScanHandler(async (scan) => {
    try {
      const r = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(scan.raw)}`);
      if (r.kind === 'material') await addMaterial(r.material.id);
      else toast(`Unbekannter Code: ${scan.raw}`, 'error');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  }, editable);

  const saveLines = async (changes: GridChange[]) => {
    if (!issue) return;
    const patches = new Map<number, Record<string, unknown>>();
    for (const c of changes) {
      const patch = patches.get(c.key) ?? { id: c.key };
      if (c.field === 'quantity') {
        const q = parseQuantity(c.value);
        if (q === null) {
          toast('Bitte eine Menge größer als 0 eintragen.', 'error');
          setGridVersion((v) => v + 1);
          continue;
        }
        patch.quantity = q;
      } else patch[c.field] = c.value;
      patches.set(c.key, patch);
    }
    if (!patches.size) return;
    try {
      await apiPut<Issue>(`/issues/${issue.id}/lines`, { lines: [...patches.values()] });
    } catch (err) {
      toast(errorText(err), 'error');
      setGridVersion((v) => v + 1);
      reload();
    }
  };

  const removeLine = async (line: IssueLine) => {
    const what = issue?.kind === 'loan' ? 'Leihe' : 'Ausgabe';
    if (!issue || !confirmDialog(`Zeile „${line.sheetName || line.materialName}“ entfernen? Die ${what} dieser Zeile wird storniert.`)) return;
    try {
      await apiDelete(`/issues/${issue.id}/lines/${line.id}`);
      toast(`Zeile entfernt, ${what} storniert.`);
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const toggleSigned = async () => {
    if (!issue) return;
    try {
      await apiPut(`/issues/${issue.id}`, { signed: !issue.signedAt });
      toast(issue.signedAt ? 'Unterschrift zurückgenommen.' : 'Als unterschrieben markiert.');
      setUnlocked(false);
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!issue) return <div className="page"><p className="muted">Lädt …</p></div>;
  const state = issueState(issue);
  const open = issue.lines.filter((l) => !l.consumed && openQty(l) > 0);
  const loan = issue.kind === 'loan';
  const sheetName = loan ? 'Leihschein' : 'Ausgabeliste';
  const sheet = loan ? <LoanSheet issue={issue} settings={meta.settings} /> : <IssueSheet issue={issue} settings={meta.settings} />;

  const rows: GridRow[] = issue.lines.map((l) => ({
    key: l.id,
    quantity: l.quantity,
    unit: l.unit,
    quantityEditable: l.bulk,
    sheetName: l.sheetName,
    sheetNumber: l.sheetNumber,
    recipient: l.recipient,
    sheetDate: l.sheetDate,
    sub: (
      <>
        <Link to={`/material/${l.materialId}`}>{l.sheetNumber || l.materialNumber}</Link>
        {l.sheetName !== l.materialName && <span>· {l.materialName}</span>}
      </>
    ),
    status: (
      <>
        <LineStatus line={l} />
        {l.returnNote && <div className="cell-sub">{l.returnNote}</div>}
      </>
    ),
    actions:
      l.returnedQty === 0 && issue.lines.length > 1 ? (
        <button type="button" className="icon-btn danger" onClick={() => void removeLine(l)} aria-label="Zeile entfernen" title="Zeile entfernen (Ausgabe stornieren)">
          <Icon name="trash" />
        </button>
      ) : null,
  }));

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/ausgaben" className="back-link">
            <Icon name="chevronLeft" size={16} /> Ausgaben & Leihen
          </Link>
        }
        title={
          <>
            {loan ? 'Leihe' : 'Ausgabe'} <span className="title-number">{issue.number}</span> <span className={`badge badge-${state.tone}`}>{state.label}</span>
          </>
        }
        subtitle={
          <>
            {issue.unitName && <>{issue.unitName} · </>}
            {issue.recipients ? <>an {issue.recipients} · </> : null}
            {formatDateTime(issue.issuedAt)} durch {issue.issuedBy}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => void savePdf({ ...page, defaultName: `${sheetName}_${issue.number}.pdf` }).then((f) => f && toast(`Gespeichert: ${f}`))}
            >
              <Icon name="download" /> PDF
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void print()}>
              <Icon name="printer" /> {sheetName} drucken
            </button>
          </>
        }
      />

      <section className="card issue-sheet-card">
        <div className="card-head">
          <h2>{loan ? 'Geliehenes Material' : 'Ausgabeliste'}</h2>
          <div className="row">
            {staff && open.length > 0 && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setReturning(true)}>
                <Icon name="return" /> Rücknahme
              </button>
            )}
          </div>
        </div>
        {staff && issue.signedAt && !unlocked && (
          <div className="info-box small row">
            <Icon name="lock" size={16} />
            <span className="grow">
              {loan ? 'Der unterschriebene Leihschein' : 'Die unterschriebene Liste'} liegt vor. Damit alles zum Ausdruck passt, ist die Bearbeitung gegen
              versehentliche Änderungen gesperrt.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setUnlocked(true)}>
              <Icon name="edit" /> Trotzdem bearbeiten
            </button>
          </div>
        )}
        {editable && (
          <MaterialSearch placeholder="Material hinzufügen: QR-Code scannen oder Nummer / Bezeichnung suchen" onPick={(m) => void addMaterial(m.id)} />
        )}
        <SheetGrid key={gridVersion} rows={rows} editable={editable} loan={loan} onChange={(c) => void saveLines(c)} suggestions={recipients ?? []} showStatus />
        {editable && (
          <p className="muted small grid-hint">
            Änderungen werden sofort gespeichert. Wert am Kästchen unten rechts nach unten ziehen (Doppelklick: bis zur letzten Zeile) oder Zeilen markieren
            und gemeinsam ändern. Eine geänderte Menge wird auch im Bestand gebucht.
          </p>
        )}
      </section>

      <div className="detail-grid issue-detail-grid">
        <section className="card">
          <div className="card-head">
            <h2>Vorschau {sheetName}</h2>
            {!loan && (
              <Link to="/einstellungen/ausgabeliste" className="link small">
                Vordruck anpassen
              </Link>
            )}
          </div>
          <SheetPreview portrait={loan}>{sheet}</SheetPreview>
        </section>

        <aside className="detail-side">
          <section className="card">
            <div className="card-head">
              <h2>Angaben</h2>
              {staff && (
                <button type="button" className="link small" onClick={() => setEditInfo(true)}>
                  ändern
                </button>
              )}
            </div>
            <dl className="details">
              {loan && (
                <>
                  <dt>Entleiher</dt>
                  <dd>
                    <strong>{issue.recipients || '–'}</strong>
                  </dd>
                </>
              )}
              <dt>{loan ? 'Verleihende Einheit' : 'Einheit/Teileinheit'}</dt>
              <dd>{issue.unitName || '–'}</dd>
              <dt>Rückgabe bis</dt>
              <dd>{issue.dueAt ? formatDate(issue.dueAt) : 'ohne Frist'}</dd>
              {issue.purpose && (
                <>
                  <dt>Zweck</dt>
                  <dd>{issue.purpose}</dd>
                </>
              )}
              {issue.note && (
                <>
                  <dt>Bemerkung</dt>
                  <dd>{issue.note}</dd>
                </>
              )}
              <dt>Abgeschlossen</dt>
              <dd>{issue.closedAt ? formatDateTime(issue.closedAt) : 'nein'}</dd>
            </dl>
          </section>
          <section className={`card ${issue.signedAt ? '' : 'highlight'}`}>
            <h2>Unterschrift</h2>
            {issue.signedAt ? (
              <p className="small">
                <Icon name="check" size={16} /> {loan ? 'Unterschriebener Leihschein' : 'Unterschriebene Liste'} liegt vor (vermerkt am{' '}
                {formatDateTime(issue.signedAt)}).
              </p>
            ) : (
              <p className="small muted">
                {loan
                  ? 'Leihschein drucken, vom Entleiher unterschreiben lassen und ablegen – dann hier vermerken.'
                  : 'Ausgabeliste drucken, von den Empfängern unterschreiben lassen und ablegen – dann hier vermerken.'}
              </p>
            )}
            {staff && (
              <button type="button" className={`btn btn-block ${issue.signedAt ? 'btn-ghost' : ''}`} onClick={() => void toggleSigned()}>
                <Icon name={issue.signedAt ? 'undo' : 'check'} /> {issue.signedAt ? 'Vermerk zurücknehmen' : 'Als unterschrieben vermerken'}
              </button>
            )}
          </section>
        </aside>
      </div>

      {returning && (
        <ReturnDialog
          issue={issue}
          onClose={() => setReturning(false)}
          onDone={() => {
            setReturning(false);
            reload();
          }}
        />
      )}
      {editInfo && <InfoDialog issue={issue} onClose={() => setEditInfo(false)} />}

      <PrintPortal>{sheet}</PrintPortal>
    </div>
  );
}

function InfoDialog({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const toast = useToast();
  const loan = issue.kind === 'loan';
  const { data: recipients } = useApi<string[]>('/recipients');
  const [borrower, setBorrower] = useState(issue.recipients);
  const [unitName, setUnitName] = useState(issue.unitName);
  const [due, setDue] = useState(issue.dueAt ?? '');
  const [purpose, setPurpose] = useState(issue.purpose);
  const [note, setNote] = useState(issue.note);
  const save = async () => {
    try {
      await apiPut(`/issues/${issue.id}`, {
        unitName,
        dueAt: due || null,
        purpose,
        note,
        ...(loan && borrower.trim() !== issue.recipients ? { recipient: borrower.trim() } : {}),
      });
      toast('Angaben gespeichert.');
      onClose();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  return (
    <Modal
      title={`Angaben ${issue.number}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()}>
            Speichern
          </button>
        </>
      }
    >
      <div className="form-grid one">
        {loan && (
          <label className="field">
            <span>Entleiher</span>
            <input value={borrower} onChange={(e) => setBorrower(e.target.value)} list="info-borrower-suggestions" autoComplete="off" autoFocus />
            <datalist id="info-borrower-suggestions">
              {(recipients ?? []).map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </label>
        )}
        <label className="field">
          <span>{loan ? 'Verleihende Einheit' : 'Einheit/Teileinheit'}</span>
          <input value={unitName} onChange={(e) => setUnitName(e.target.value)} autoFocus={!loan} />
        </label>
        <label className="field">
          <span>Zweck / Einsatz</span>
          <input value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <label className="field">
          <span>{loan ? 'Rückgabe bis' : 'Rückgabe bis (leer = ohne Frist)'}</span>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} required={loan} />
        </label>
        <label className="field">
          <span>Bemerkung</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

function ReturnDialog({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = issue.lines.filter((l) => !l.consumed && openQty(l) > 0);
  const [rows, setRows] = useState(() => open.map((l) => ({ line: l, selected: true, quantity: openQty(l), defect: false, note: '' })));
  const [busy, setBusy] = useState(false);
  const update = (lineId: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.line.id === lineId ? { ...x, ...patch } : x)));
  const chosen = rows.filter((r) => r.selected && r.quantity > 0);
  const submit = async () => {
    setBusy(true);
    try {
      await apiPost<{ issues: Issue[]; returned: number }>('/returns', {
        items: chosen.map((r) => ({ lineId: r.line.id, quantity: r.quantity, defect: r.defect, note: r.note })),
      });
      toast(`${chosen.length} Position(en) zurückgenommen.`);
      onDone();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Rücknahme ${issue.number}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0} onClick={() => void submit()}>
            <Icon name="check" /> {chosen.length} Position(en) zurücknehmen
          </button>
        </>
      }
    >
      <table className="table compact">
        <thead>
          <tr>
            <th className="check-col">
              <input type="checkbox" checked={rows.every((r) => r.selected)} onChange={(e) => setRows((r) => r.map((x) => ({ ...x, selected: e.target.checked })))} aria-label="Alle" />
            </th>
            <th>Material</th>
            <th>{issue.kind === 'loan' ? 'Entleiher' : 'Empfänger'}</th>
            <th className="num">Menge</th>
            <th>Mangel</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line.id} className={r.selected ? 'selected' : ''}>
              <td className="check-col">
                <input type="checkbox" checked={r.selected} onChange={(e) => update(r.line.id, { selected: e.target.checked })} aria-label="Auswählen" />
              </td>
              <td>
                <div className="cell-main">{r.line.sheetName || r.line.materialName}</div>
                <div className="cell-sub">
                  {r.line.sheetNumber || r.line.materialNumber}
                  {r.line.sheetNumber && <span>· {r.line.sheetNumber}</span>}
                </div>
              </td>
              <td>{r.line.recipient || <span className="muted">–</span>}</td>
              <td className="num">
                {openQty(r.line) === 1 ? (
                  '1'
                ) : (
                  <span className="qty">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      max={openQty(r.line)}
                      value={r.quantity}
                      onChange={(e) => update(r.line.id, { quantity: Math.min(openQty(r.line), Math.max(0, Number(e.target.value))) })}
                    />
                    <small>
                      von {formatQuantity(openQty(r.line))} {r.line.unit}
                    </small>
                  </span>
                )}
              </td>
              <td>
                <label className="check small">
                  <input type="checkbox" checked={r.defect} onChange={(e) => update(r.line.id, { defect: e.target.checked })} />
                  <span>Mangel</span>
                </label>
                {r.defect && (
                  <input className="small-input" placeholder="Mangel beschreiben (kommt in den Kommentar)" value={r.note} onChange={(e) => update(r.line.id, { note: e.target.value })} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
