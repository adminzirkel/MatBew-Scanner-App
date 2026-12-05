/**
 * Eine Ausgabe: Ausgabeliste ansehen und korrigieren (wie in einer Tabellenkalkulation), Material
 * ergänzen oder stornieren, Rücknahme, Unterschrift vermerken und die Liste drucken.
 * Eine Leihe (kind = 'loan') sieht genauso aus, hat aber einen Entleiher und ein festes Rückgabedatum;
 * gedruckt wird ebenfalls die Materialausgabeliste.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Issue, IssueLine, Material, ScanLookup } from '../../shared/types';
import { AccessoryPicker, accessoryLabel, type AccessoryOption } from '../components/AccessoryPicker';
import { Icon } from '../components/Icons';
import { IssueSheet, ISSUE_SHEET_PAGE, SheetPreview } from '../components/IssueSheet';
import { PageHeader } from '../components/Layout';
import { MaterialSearch } from '../components/MaterialSearch';
import { Modal, confirmDialog } from '../components/Modal';
import { PrintPortal } from '../components/PrintPortal';
import { SheetGrid, type GridChange, type GridRow } from '../components/SheetGrid';
import { useToast } from '../components/Toast';
import { confirmReserved } from '../domain/reservations';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { apiDelete, apiGet, apiPost, apiPut, errorText, useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, todayIso } from '../lib/format';
import { printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';
import { accessoryOptions, parseQuantity } from './IssuePage';

const openQty = (l: IssueLine) => Math.round((l.quantity - l.returnedQty) * 1000) / 1000;

/**
 * Zustand einer Ausgabe. Bei einer Ausgabeliste (MAL) heißt das Ende der Frist: neu unterschreiben,
 * bei einer Leihe: Rückgabe überfällig. `reminderDays` vorher gilt die Frist als „läuft ab“.
 */
export function issueState(issue: Pick<Issue, 'closedAt' | 'dueAt' | 'kind'>, reminderDays?: number): { label: string; tone: string } {
  if (issue.closedAt) return { label: 'Abgeschlossen', tone: 'muted' };
  if (issue.dueAt && issue.dueAt < todayIso()) return issue.kind === 'loan' ? { label: 'Überfällig', tone: 'danger' } : { label: 'Frist abgelaufen', tone: 'danger' };
  if (issue.dueAt && reminderDays !== undefined && issue.dueAt <= todayIso(reminderDays)) return { label: 'Läuft ab', tone: 'warn' };
  return { label: 'Offen', tone: 'partial' };
}

/** Zeile offen und nicht in eine neue Liste übertragen. */
const lineOpen = (l: IssueLine) => !l.consumed && !l.transferredTo && openQty(l) > 0;

/** Zubehör einer Zeile als Text, z. B. „2 FSP (1 zurück)“. */
export function lineAccessoryText(l: IssueLine): string {
  return l.accessories
    .filter((a) => a.qty > 0)
    .map((a) => `${a.qty} ${a.short}${a.returned > 0 && a.returned < a.qty ? ` (${a.returned} zurück)` : ''}`)
    .join(', ');
}

/**
 * Wählbares Zubehör einer gebuchten Zeile: Zubehörarten der Kategorie (Anzahl am Gerät) und bereits
 * eingetragenes Zubehör; zurückgegebenes darf nicht unterschritten werden.
 */
function lineAccessoryOptions(l: IssueLine, material: Material | undefined, types: Parameters<typeof accessoryOptions>[0]): AccessoryOption[] {
  const options = material ? accessoryOptions(types, material, l.quantity) : [];
  for (const a of l.accessories) {
    const o = options.find((x) => x.typeId === a.typeId);
    if (o) {
      o.max = Math.max(o.max, a.qty);
      o.min = a.returned;
    } else if (a.qty > 0) options.push({ typeId: a.typeId, short: a.short, name: a.name, max: a.qty, min: a.returned });
  }
  return options;
}

export function LineStatus({ line }: { line: IssueLine }) {
  if (line.consumed) return <span className="badge badge-muted">Verbraucht</span>;
  if (line.transferredTo)
    return (
      <Link to={`/ausgaben/${line.transferredTo}`} className="badge badge-muted" title="In eine neue Ausgabeliste übernommen (neu unterschrieben)">
        neu unterschrieben: {line.transferredNumber}
      </Link>
    );
  if (openQty(line) <= 0) return <span className="badge badge-ok">Zurück {line.returnedAt ? formatDate(line.returnedAt.slice(0, 10)) : ''}</span>;
  if (line.returnedQty > 0)
    return (
      <span className="badge badge-partial">
        {formatQuantity(line.returnedQty)} zurück, {formatQuantity(openQty(line))} offen
      </span>
    );
  return <span className="badge badge-warn">Offen</span>;
}

/** Neu laden beim Wechsel zu einer anderen Liste (z. B. nach „Neu unterschreiben“). */
export function IssueDetailPage() {
  const { id } = useParams();
  return <IssueDetail key={id} id={id ?? ''} />;
}

function IssueDetail({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const { settings: scanSettings } = useScanner();
  const { data: issue, error, reload } = useApi<Issue>(`/issues/${id}`);
  const { data: recipients } = useApi<string[]>('/recipients');
  const navigate = useNavigate();
  // Materialdaten für die Zubehörauswahl (Anzahl am Gerät)
  const accIds = issue?.lines
    .filter((l) => lineOpen(l))
    .map((l) => l.materialId)
    .join(',');
  const { data: materials } = useApi<Material[]>(accIds ? `/materials?ids=${accIds}` : null);
  const [returning, setReturning] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [editInfo, setEditInfo] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [gridVersion, setGridVersion] = useState(0);
  const printed = useRef(false);

  const print = async () => {
    const r = await printPages(ISSUE_SHEET_PAGE);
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
      // vorgemerktes Material nur nach Rückfrage
      if (!(await confirmReserved([{ materialId, quantity: 1 }], issue.dueAt))) return;
      await apiPost<Issue>(`/issues/${issue.id}/lines`, { lines: [{ materialId, quantity: 1, recipient }], ignoreReservations: true });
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

  const saveAccessory = async (line: IssueLine, options: AccessoryOption[], typeId: number, qty: number) => {
    if (!issue) return;
    // immer die ganze Auswahl der Zeile senden, sonst fiele anderes Zubehör weg
    const accessories = options.map((o) => ({
      typeId: o.typeId,
      qty: o.typeId === typeId ? qty : (line.accessories.find((a) => a.typeId === o.typeId)?.qty ?? 0),
    }));
    try {
      await apiPut<Issue>(`/issues/${issue.id}/lines`, { lines: [{ id: line.id, accessories }] });
    } catch (err) {
      toast(errorText(err), 'error');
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
  const state = issueState(issue, meta.settings.dueReminderDays ?? 7);
  const open = issue.lines.filter(lineOpen);
  const loan = issue.kind === 'loan';
  const sheetName = 'Ausgabeliste';
  const sheet = <IssueSheet issue={issue} settings={meta.settings} />;

  const material = (mid: number) => materials?.find((m) => m.id === mid);
  const rows: GridRow[] = issue.lines.map((l, index) => {
    const options = lineAccessoryOptions(l, material(l.materialId), meta.accessoryTypes);
    const value = Object.fromEntries(l.accessories.map((a) => [a.typeId, a.qty]));
    return {
    key: l.id,
    quantity: l.quantity,
    unit: l.unit,
    quantityEditable: l.bulk && !l.transferredTo,
    sheetName: l.sheetName,
    sheetNumber: l.sheetNumber,
    recipient: l.recipient,
    sheetDate: l.sheetDate,
    accessories: !options.length ? undefined : editable && lineOpen(l) ? (
      <AccessoryPicker options={options} value={value} label={`Zeile ${index + 1}`} onChange={(typeId, qty) => void saveAccessory(l, options, typeId, qty)} />
    ) : (
      <span className="small">{lineAccessoryText(l) || <span className="muted">–</span>}</span>
    ),
    sub:
      !l.sheetNumber || l.sheetName !== l.materialName ? (
        <>
          {!l.sheetNumber && <span>{l.materialNumber}</span>}
          {!l.sheetNumber && l.sheetName !== l.materialName && ' · '}
          {l.sheetName !== l.materialName && <span>{l.materialName}</span>}
        </>
      ) : undefined,
    status: (
      <>
        <LineStatus line={l} />
        {l.returnNote && <div className="cell-sub">{l.returnNote}</div>}
      </>
    ),
    actions: (
      <span className="row-actions">
        <Link to={`/material/${l.materialId}`} className="icon-btn" aria-label={`Material ${l.sheetNumber || l.materialNumber} öffnen`} title="Material öffnen">
          <Icon name="box" />
        </Link>
        {l.returnedQty === 0 && issue.lines.length > 1 && (
          <button type="button" className="icon-btn danger" onClick={() => void removeLine(l)} aria-label="Zeile entfernen" title="Zeile entfernen (Ausgabe stornieren)">
            <Icon name="trash" />
          </button>
        )}
      </span>
    ),
    };
  });

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/ausgaben" className="back-link">
            <Icon name="chevronLeft" size={16} /> Ausgabelisten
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
            {issue.renewedFromAll.length > 0 ? (
              <>
                {' '}
                · {issue.renewedFromAll.length > 1 ? 'zusammengefasst aus ' : 'neu unterschrieben aus '}
                {issue.renewedFromAll.map((p, n) => (
                  <span key={p.id}>
                    {n > 0 && ', '}
                    <Link to={`/ausgaben/${p.id}`}>{p.number}</Link>
                  </span>
                ))}
              </>
            ) : (
              issue.renewedFrom && (
                <>
                  {' '}
                  · neu unterschrieben aus <Link to={`/ausgaben/${issue.renewedFrom}`}>{issue.renewedFromNumber}</Link>
                </>
              )
            )}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => void savePdf({ ...ISSUE_SHEET_PAGE, defaultName: `${sheetName}_${issue.number}.pdf` }).then((f) => f && toast(`Gespeichert: ${f}`))}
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
            {staff && !loan && open.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setRenewing(true)}
                title="Offene Zeilen in eine neue Ausgabeliste übernehmen, die neu unterschrieben wird"
              >
                <Icon name="refresh" /> Neu unterschreiben
              </button>
            )}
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
              Die unterschriebene Liste liegt vor. Damit alles zum Ausdruck passt, ist die Bearbeitung gegen
              versehentliche Änderungen gesperrt.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setUnlocked(true)}>
              <Icon name="edit" /> Trotzdem bearbeiten
            </button>
          </div>
        )}
        {editable && (
          <MaterialSearch placeholder="Material hinzufügen: scannen oder suchen (Seriennummer, Versorgungsnummer, Bezeichnung)" onPick={(m) => void addMaterial(m.id)} />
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
            <Link to="/einstellungen/ausgabeliste" className="link small">
              Vordruck anpassen
            </Link>
          </div>
          <SheetPreview>{sheet}</SheetPreview>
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
              <dt>{loan ? 'Rückgabe bis' : 'Neu unterschreiben bis'}</dt>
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
                <Icon name="check" size={16} /> Unterschriebene Liste liegt vor (vermerkt am{' '}
                {formatDateTime(issue.signedAt)}).
              </p>
            ) : (
              <p className="small muted">
                {loan
                  ? 'Ausgabeliste drucken, vom Entleiher unterschreiben lassen und ablegen – dann hier vermerken.'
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
      {renewing && (
        <RenewDialog
          issues={[issue]}
          onClose={() => setRenewing(false)}
          onDone={(next) => {
            setRenewing(false);
            navigate(`/ausgaben/${next.id}?drucken=1`);
          }}
        />
      )}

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
          <span>{loan ? 'Rückgabe bis' : 'Neu unterschreiben bis (leer = ohne Frist)'}</span>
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

/**
 * Neu unterschreiben: Nach Ablauf der Frist werden die gewählten offenen Zeilen in eine neue
 * Ausgabeliste übernommen (gleiches Material, gleiche Empfänger, gleiches Zubehör). Die alte Liste
 * vermerkt bei diesen Zeilen, wohin sie übertragen wurden.
 */
/**
 * Neu unterschreiben: offene Zeilen einer oder mehrerer Materialausgabelisten in eine neue Liste
 * übernehmen. Bei mehreren Listen werden sie so zusammengefasst; die erste liefert die Einheit.
 */
export function RenewDialog({ issues: given, onClose, onDone }: { issues: Issue[]; onClose: () => void; onDone: (next: Issue) => void }) {
  const toast = useToast();
  // älteste Liste zuerst (Reihenfolge der Zeilen in der neuen Liste)
  const issues = [...given].sort((a, b) => a.id - b.id);
  const { meta } = useSession();
  const base = issues[0]!;
  const merge = issues.length > 1;
  const open = issues.flatMap((i) => i.lines.filter(lineOpen).map((l) => ({ line: l, issue: i })));
  const [selected, setSelected] = useState(() => new Set(open.map((o) => o.line.id)));
  const [dueAt, setDueAt] = useState(todayIso((meta.settings.issueDueWeeks ?? 6) * 7));
  const [unitName, setUnitName] = useState(base.unitName);
  const [busy, setBusy] = useState(false);
  const toggle = (lineId: number, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(lineId);
      else next.delete(lineId);
      return next;
    });
  const submit = async () => {
    setBusy(true);
    try {
      const body = { lineIds: open.filter((o) => selected.has(o.line.id)).map((o) => o.line.id), dueAt: dueAt || null, unitName };
      const next = merge
        ? await apiPost<Issue>('/issues/renew', { ...body, issueIds: issues.map((i) => i.id) })
        : await apiPost<Issue>(`/issues/${base.id}/renew`, body);
      toast(`Neue Ausgabeliste ${next.number} angelegt.`);
      onDone(next);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const numbers = issues.map((i) => i.number).join(', ');
  return (
    <Modal
      title={merge ? `Listen zusammenfassen – ${numbers}` : `Neu unterschreiben – ${base.number}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || selected.size === 0} onClick={() => void submit()}>
            <Icon name="printer" /> Neue Liste mit {selected.size} {selected.size === 1 ? 'Zeile' : 'Zeilen'} anlegen und drucken
          </button>
        </>
      }
    >
      <p className="small muted">
        {merge
          ? `Das gewählte Material aus ${issues.length} Listen wird in eine gemeinsame neue Ausgabeliste übernommen, die die Empfänger neu unterschreiben. In den bisherigen Listen werden die Zeilen als „neu unterschrieben“ abgeschlossen. Nicht gewähltes Material bleibt dort offen.`
          : `Das gewählte Material wird in eine neue Ausgabeliste übernommen, die die Empfänger neu unterschreiben. In dieser Liste (${base.number}) werden die Zeilen als „neu unterschrieben“ abgeschlossen. Nicht gewähltes Material bleibt hier offen.`}
      </p>
      <div className="form-grid">
        <label className="field">
          <span>Neu unterschreiben bis</span>
          <input type="date" value={dueAt} min={todayIso()} onChange={(e) => setDueAt(e.target.value)} />
        </label>
        <label className="field">
          <span>Einheit/Teileinheit</span>
          <input value={unitName} onChange={(e) => setUnitName(e.target.value)} />
        </label>
      </div>
      <table className="table compact renew-table">
        <thead>
          <tr>
            <th className="check-col">
              <input
                type="checkbox"
                checked={selected.size === open.length}
                onChange={(e) => setSelected(new Set(e.target.checked ? open.map((o) => o.line.id) : []))}
                aria-label="Alle Zeilen"
              />
            </th>
            {merge && <th>Liste</th>}
            <th>Material</th>
            <th>Empfänger</th>
            <th className="num">Menge</th>
            <th>Zubehör</th>
          </tr>
        </thead>
        <tbody>
          {open.map(({ line: l, issue: i }) => (
            <tr key={l.id} className={selected.has(l.id) ? 'selected' : ''}>
              <td className="check-col">
                <input type="checkbox" checked={selected.has(l.id)} onChange={(e) => toggle(l.id, e.target.checked)} aria-label={`${l.sheetNumber || l.materialName} übernehmen`} />
              </td>
              {merge && <td className="mono nowrap small">{i.number}</td>}
              <td>
                <div className="cell-main">{l.sheetName || l.materialName}</div>
                <div className="cell-sub">{l.sheetNumber || l.materialNumber}</div>
              </td>
              <td>{l.recipient || <span className="muted">–</span>}</td>
              <td className="num">
                {formatQuantity(openQty(l))} {l.unit || 'EA'}
              </td>
              <td>{accessoryLabel(l.accessories.map((a) => ({ short: a.short, qty: a.qty - a.returned }))) || <span className="muted">–</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

/** Offenes Zubehör einer Zeile (ausgegeben, noch nicht zurück). */
const openAccessories = (l: IssueLine) => l.accessories.filter((a) => a.qty - a.returned > 0);

function ReturnDialog({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = issue.lines.filter(lineOpen);
  const [rows, setRows] = useState(() =>
    open.map((l) => ({
      line: l,
      selected: true,
      quantity: openQty(l),
      defect: false,
      note: '',
      // Vorgabe: alles offene Zubehör kommt zurück
      accessories: Object.fromEntries(openAccessories(l).map((a) => [a.typeId, a.qty - a.returned])) as Record<number, number>,
    })),
  );
  const [busy, setBusy] = useState(false);
  const update = (lineId: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.line.id === lineId ? { ...x, ...patch } : x)));
  const chosen = rows.filter((r) => r.selected && r.quantity > 0);
  const withAcc = rows.some((r) => openAccessories(r.line).length > 0);
  const missingAcc = chosen.flatMap((r) =>
    r.quantity >= openQty(r.line)
      ? openAccessories(r.line)
          .map((a) => ({ short: a.short, qty: a.qty - a.returned - (r.accessories[a.typeId] ?? 0) }))
          .filter((a) => a.qty > 0)
      : [],
  );
  const submit = async () => {
    setBusy(true);
    try {
      await apiPost<{ issues: Issue[]; returned: number }>('/returns', {
        items: chosen.map((r) => ({
          lineId: r.line.id,
          quantity: r.quantity,
          defect: r.defect,
          note: r.note,
          accessories: openAccessories(r.line).map((a) => ({ typeId: a.typeId, qty: r.accessories[a.typeId] ?? 0 })),
        })),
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
            {withAcc && <th>Zubehör zurück</th>}
            <th>Mangel</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, index) => (
            <tr key={r.line.id} className={r.selected ? 'selected' : ''}>
              <td className="check-col">
                <input type="checkbox" checked={r.selected} onChange={(e) => update(r.line.id, { selected: e.target.checked })} aria-label="Auswählen" />
              </td>
              <td>
                <div className="cell-main">{r.line.sheetName || r.line.materialName}</div>
                <div className="cell-sub">{r.line.sheetNumber || r.line.materialNumber}</div>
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
              {withAcc && (
                <td>
                  <AccessoryPicker
                    options={openAccessories(r.line).map((a) => ({ typeId: a.typeId, short: a.short, name: a.name, max: a.qty - a.returned }))}
                    value={r.accessories}
                    label={`zurück Zeile ${index + 1}`}
                    onChange={(typeId, qty) => update(r.line.id, { accessories: { ...r.accessories, [typeId]: qty } })}
                  />
                </td>
              )}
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
      {missingAcc.length > 0 && (
        <p className="warn-box small">
          Fehlt: {accessoryLabel(missingAcc)}. Das fehlende Zubehör wird am Gerät abgezogen und im Kommentar des Materials vermerkt.
        </p>
      )}
    </Modal>
  );
}
