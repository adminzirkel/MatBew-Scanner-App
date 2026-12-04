import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { labelValues } from '../../shared/labelLayout';
import { accessoryCount, accessoryTypesFor, addInterval, identLabel, intervalLabel, kindLabel, materialIdent } from '../../shared/materialInfo';
import { formatCode } from '../../shared/qrCode';
import {
  MATERIAL_STATUS_LABELS,
  MOVEMENT_LABELS,
  type Material,
  type MaterialDetail,
  type MaterialInspection,
  type MaterialStatus,
  type Reservation,
} from '../../shared/types';
import { AvailabilityBadge, CategoryBadge, Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { MaterialWorkshopCard } from './WorkshopPage';
import { ScaledLabel } from '../components/LabelView';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { availability } from '../domain/availability';
import { reservationState } from '../domain/reservations';
import { apiDelete, apiGet, apiPost, apiPut, errorText, useApi } from '../lib/api';
import { readImage } from '../lib/files';
import { formatDate, formatDateTime, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';

export function MaterialDetailPage() {
  const { id } = useParams();
  const { data, error, reload } = useApi<MaterialDetail>(`/materials/${id}`);
  const { meta } = useSession();
  const staff = useCan('staff');
  const admin = useCan('admin');
  const navigate = useNavigate();
  const toast = useToast();
  const [photo, setPhoto] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'status' | 'stock' | null>(null);
  const [inspecting, setInspecting] = useState<MaterialInspection | null>(null);
  const [comment, setComment] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const m = data?.material;
  useEffect(() => {
    if (!m?.hasPhoto) return setPhoto(null);
    apiGet<{ data: string | null }>(`/materials/${m.id}/photo`)
      .then((r) => setPhoto(r.data))
      .catch(() => setPhoto(null));
  }, [m?.id, m?.hasPhoto, m?.updatedAt]);

  if (error) return <div className="page"><p className="error-box">{error}</p></div>;
  if (!data || !m) return <div className="page muted">Lädt …</div>;

  const layout = meta.labelLayouts.find((l) => l.isDefault) ?? meta.labelLayouts[0];
  const category = meta.categories.find((c) => c.id === m.categoryId);
  const location = meta.locations.find((l) => l.id === m.locationId);
  const vehicle = meta.vehicles.find((v) => v.id === m.vehicleId);
  const accessories = accessoryTypesFor(meta.accessoryTypes, m.categoryId);
  const avail = availability(m);

  const action = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok);
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const data = await readImage(file, 900);
      await apiPut(`/materials/${m.id}/photo`, { data });
      toast('Foto gespeichert.');
      reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const details: [string, React.ReactNode][] = [
    ['Art', `${kindLabel(m)}${m.consumable ? ' (Verbrauchsmaterial)' : ''}`],
    ...(m.kind === 'bulk'
      ? ([
          ['Bestand', `${formatQuantity(m.quantity)} ${m.unit}`],
          ['Ausgegeben (MAL)', m.consumable ? '–' : `${formatQuantity(m.issuedQty - m.loanedQty)} ${m.unit}`],
          ...(m.loanedQty > 0 ? ([['Verliehen', `${formatQuantity(m.loanedQty)} ${m.unit}`]] as [string, React.ReactNode][]) : []),
          ['Mindestbestand', m.minQuantity !== null ? `${formatQuantity(m.minQuantity)} ${m.unit}` : '–'],
        ] as [string, React.ReactNode][])
      : []),
    ['Kategorie', category ? <CategoryBadge category={category} /> : '–'],
    ['Lagerort', location?.name ?? '–'],
    ['Fahrzeug', vehicle?.name ?? '–'],
    ...(accessories.length
      ? ([['Zubehör', accessories.map((t) => `${accessoryCount(m, t)} ${t.short}`).join(', ')]] as [string, React.ReactNode][])
      : []),
    ['Hersteller', m.manufacturer || '–'],
    ['Modell / Typ', m.model || '–'],
    ...(m.kind === 'single' ? ([['Seriennummer', m.serialNumber || '–']] as [string, React.ReactNode][]) : []),
    ['Versorgungsnummer', m.supplyNumber || '–'],
    ...meta.fields.map((f) => {
      const v = m.custom[f.key] ?? '';
      return [f.label, (f.type === 'date' ? formatDate(v) : f.type === 'checkbox' ? (v === '1' ? 'Ja' : v ? 'Nein' : '') : v) || '–'] as [string, React.ReactNode];
    }),
    ['QR-Code', <span className="mono">{formatCode(m.code)}</span>],
    ['Zuletzt bei Inventur', m.lastSeenAt ? formatDateTime(m.lastSeenAt) : '–'],
    ['Etikett gedruckt', m.labelPrintedAt ? formatDateTime(m.labelPrintedAt) : <span className="badge badge-warn">noch nicht</span>],
    ['Angelegt', formatDateTime(m.createdAt)],
  ];

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/material" className="back-link">
            <Icon name="chevronLeft" size={16} /> Material
          </Link>
        }
        title={
          <>
            <span className="mono title-number" title={identLabel(m)}>
              {materialIdent(m)}
            </span>{' '}
            {m.name}
          </>
        }
        subtitle={<AvailabilityBadge material={m} />}
        actions={
          <>
            <Link to={`/etiketten/drucken?ids=${m.id}`} className="btn">
              <Icon name="printer" /> Etikett
            </Link>
            {staff && (
              <Link to={`/material/${m.id}/bearbeiten`} className="btn">
                <Icon name="edit" /> Bearbeiten
              </Link>
            )}
            {staff && m.issuedQty > 0 && (
              <Link to={`/ruecknahme?material=${m.id}`} className="btn">
                <Icon name="return" /> Zurücknehmen
              </Link>
            )}
            {staff && avail.available > 0 && !m.consumable && (
              <Link to={`/leihe?material=${m.id}`} className="btn">
                <Icon name="loan" /> Verleihen
              </Link>
            )}
            {staff && m.status !== 'retired' && (
              <Link to={`/ausgabe?material=${m.id}&vormerken=1`} className="btn" title="Für einen späteren Tag vormerken">
                <Icon name="bookmark" /> Vormerken
              </Link>
            )}
            {staff && avail.available > 0 && (
              <Link to={`/ausgabe?material=${m.id}`} className="btn btn-primary">
                <Icon name="issue" /> Ausgeben
              </Link>
            )}
          </>
        }
      />

      <div className="detail-grid">
        <div className="detail-side">
          {layout && (
            <section className="card">
              <h2>Etikett</h2>
              <div className="label-preview">
                <ScaledLabel
                  scale={Math.min(1.6, 72 / layout.widthMm, 48 / layout.heightMm)}
                  layout={layout}
                  data={{ values: labelValues(m, { ...meta, settings: meta.settings }), code: m.code, photo }}
                  logo={meta.settings.orgLogo}
                  className="shadow"
                />
              </div>
            </section>
          )}
          <section className="card">
            <h2>Foto</h2>
            {photo ? <img src={photo} alt={m.name} className="material-photo" /> : <p className="muted small">Kein Foto hinterlegt.</p>}
            {staff && (
              <div className="row">
                <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>
                  <Icon name="camera" /> {photo ? 'Ersetzen' : 'Foto hinzufügen'}
                </button>
                {photo && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void action(() => apiPut(`/materials/${m.id}/photo`, { data: null }), 'Foto entfernt.')}>
                    Entfernen
                  </button>
                )}
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void onPhoto(e.target.files?.[0])} />
              </div>
            )}
          </section>
          {staff && (
            <section className="card">
              <h2>Aktionen</h2>
              <div className="action-list">
                <button type="button" className="btn btn-block" onClick={() => setDialog('status')}>
                  <Icon name="edit" /> Zustand ändern
                </button>
                {m.kind === 'single' && m.status !== 'retired' && m.issuedQty === 0 && (
                  <Link to={`/werkstatt/abgabe?material=${m.id}`} className="btn btn-block">
                    <Icon name="wrench" /> An Werkstatt abgeben
                  </Link>
                )}
                {m.kind === 'bulk' && (
                  <button type="button" className="btn btn-block" onClick={() => setDialog('stock')}>
                    <Icon name="plus" /> Zugang / Inventur
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-block"
                  onClick={() => {
                    if (window.confirm('Neuen QR-Code erzeugen? Das bisherige Etikett wird ungültig (beim Scannen erscheint „Alter QR-Code“). Danach neues Etikett drucken.')) {
                      void action(() => apiPost(`/materials/${m.id}/new-code`), 'Neuer QR-Code erzeugt – bitte neues Etikett drucken.');
                    }
                  }}
                >
                  <Icon name="qr" /> Neuer QR-Code (Etikett verloren)
                </button>
                {admin && (
                  <button
                    type="button"
                    className="btn btn-block btn-danger-ghost"
                    onClick={() => {
                      if (window.confirm(`${materialIdent(m)} „${m.name}“ endgültig löschen? (Nur möglich, wenn es nie ausgegeben wurde – sonst bitte ausmustern.)`)) {
                        apiDelete(`/materials/${m.id}`)
                          .then(() => {
                            toast('Material gelöscht.');
                            navigate('/material');
                          })
                          .catch((err) => toast(errorText(err), 'error'));
                      }
                    }}
                  >
                    <Icon name="trash" /> Löschen
                  </button>
                )}
              </div>
            </section>
          )}
        </div>

        <div className="detail-main">
          {m.reservation && <MaterialReservations materialId={m.id} />}
          {(m.notes || staff) && (
            <section className={`card comment-card${m.notes ? ' has-comment' : ''}`}>
              <div className="card-head">
                <h2>Kommentar</h2>
                {staff && comment === null && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setComment(m.notes)}>
                    <Icon name="edit" /> {m.notes ? 'Bearbeiten' : 'Hinzufügen'}
                  </button>
                )}
              </div>
              {comment !== null ? (
                <>
                  <textarea
                    className="comment-input"
                    rows={4}
                    maxLength={4000}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="z. B. Display hat einen Sprung, Antenne fehlt, Akku hält nur noch kurz …"
                    aria-label="Kommentar"
                    autoFocus
                  />
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        void action(async () => {
                          await apiPut(`/materials/${m.id}/comment`, { comment });
                          setComment(null);
                        }, 'Kommentar gespeichert.')
                      }
                    >
                      <Icon name="check" /> Speichern
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setComment(null)}>
                      Abbrechen
                    </button>
                  </div>
                </>
              ) : m.notes ? (
                <p className="pre comment-text">{m.notes}</p>
              ) : (
                <p className="muted small">Kein Kommentar. Hier lassen sich Mängel oder Besonderheiten festhalten. Bei einer Rücknahme mit Mangel wird er automatisch ergänzt.</p>
              )}
            </section>
          )}

          {data.openLines.length > 0 && (
            <section className="card highlight">
              <h2>{data.openLines.every((l) => l.issueKind === 'loan') ? 'Verliehen an' : 'Ausgegeben an'}</h2>
              <table className="table">
                <tbody>
                  {data.openLines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <Link to={`/ausgaben/${l.issueId}`} className="cell-main">
                          {l.recipient || 'ohne Empfänger'}
                        </Link>
                        <div className="cell-sub">
                          {l.issueKind === 'loan' && <span className="badge badge-loan">Leihe</span>}
                          {l.issueNumber}
                        </div>
                      </td>
                      <td>
                        {formatQuantity(l.quantity - l.returnedQty)} {l.unit}
                      </td>
                      <td>seit {formatDate(l.issuedAt.slice(0, 10))} ({relativeDays(l.issuedAt)})</td>
                      <td>{l.dueAt ? `bis ${formatDate(l.dueAt)}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="card">
            <h2>Angaben</h2>
            <dl className="details">
              {details.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {m.description && (
              <>
                <h3>Beschreibung</h3>
                <p className="pre">{m.description}</p>
              </>
            )}
          </section>

          {(data.inspections.length > 0 || meta.inspectionTypes.length > 0) && (
            <section className="card" data-section="inspections">
              <div className="card-head">
                <h2>Prüfungen</h2>
                {staff && (
                  <Link to={`/material/${m.id}/bearbeiten`} className="btn btn-sm btn-ghost">
                    <Icon name="edit" /> Prüfungen ändern
                  </Link>
                )}
              </div>
              {data.inspections.length === 0 ? (
                <p className="muted small">Keine Prüfungen eingetragen.</p>
              ) : (
                <ul className="inspection-list">
                  {data.inspections.map((i) => (
                    <li key={i.id} data-inspection={i.name}>
                      <div className="inspection-info">
                        <strong>{i.name}</strong>
                        <div className="muted small">
                          alle {intervalLabel(i.intervalValue, i.intervalUnit)} · {i.lastDone ? `zuletzt am ${formatDate(i.lastDone)}` : 'noch nicht geprüft'}
                        </div>
                      </div>
                      <div className="inspection-actions">
                        <DueBadge due={i.nextDue} />
                        {staff && (
                          <button type="button" className="btn btn-sm" onClick={() => setInspecting(i)}>
                            <Icon name="check" /> Prüfung durchgeführt
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <MaterialWorkshopCard materialId={m.id} />

          <section className="card">
            <h2>Verlauf</h2>
            {data.movements.length === 0 ? (
              <Empty title="Keine Bewegungen" />
            ) : (
              <ol className="timeline">
                {data.movements.map((mv) => (
                  <li key={mv.id}>
                    <span className={`mv mv-${mv.type}`}>{MOVEMENT_LABELS[mv.type]}</span>
                    <div>
                      <div>
                        {mv.recipient && <strong>{mv.recipient} </strong>}
                        {mv.issueNumber && (
                          <Link to={`/ausgaben/${mv.issueId}`} className="muted">
                            {mv.issueNumber}
                          </Link>
                        )}
                        {(mv.type !== 'status' && mv.type !== 'code' && (m.kind === 'bulk' || mv.quantity !== 1)) && mv.quantity !== 0 && (
                          <span> · {formatQuantity(mv.quantity)} {m.unit}</span>
                        )}
                        {mv.note && <span className="muted"> · {mv.note}</span>}
                      </div>
                      <div className="muted small">
                        {formatDateTime(mv.at)} · {mv.userName}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {data.codes.length > 1 && (
            <section className="card">
              <h2>QR-Codes</h2>
              <table className="table compact">
                <tbody>
                  {data.codes.map((c) => (
                    <tr key={c.code}>
                      <td className="mono">{formatCode(c.code)}</td>
                      <td>{c.retiredAt ? <span className="badge badge-muted">ersetzt am {formatDate(c.retiredAt.slice(0, 10))}</span> : <span className="badge badge-ok">aktuell</span>}</td>
                      <td className="muted">vergeben {formatDateTime(c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>

      {dialog === 'status' && <StatusDialog material={m} onClose={() => setDialog(null)} onDone={(text) => void action(async () => undefined, text)} />}
      {dialog === 'stock' && <StockDialog material={m} onClose={() => setDialog(null)} onDone={(text) => void action(async () => undefined, text)} />}
      {inspecting && (
        <InspectionDialog
          material={m}
          inspection={inspecting}
          onClose={() => setInspecting(null)}
          onDone={(text) => void action(async () => undefined, text)}
        />
      )}
    </div>
  );
}

/** Fälligkeit: überfällig (rot), in den nächsten 30 Tagen (gelb), sonst neutral. */
export function DueBadge({ due }: { due: string | null }) {
  if (!due) return <span className="badge badge-muted">ohne Termin</span>;
  const today = todayIso();
  const tone = due < today ? 'badge-danger' : due <= todayIso(30) ? 'badge-warn' : 'badge-muted';
  return (
    <span className={`badge ${tone}`} title={relativeDays(due)}>
      {due < today ? 'überfällig seit' : 'fällig'} {formatDate(due)}
    </span>
  );
}

function InspectionDialog({
  material,
  inspection,
  onClose,
  onDone,
}: {
  material: Material;
  inspection: MaterialInspection;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [date, setDate] = useState(todayIso());
  const [nextDue, setNextDue] = useState(addInterval(todayIso(), inspection.intervalValue, inspection.intervalUnit));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await apiPost(`/materials/${material.id}/inspections/${inspection.typeId}/done`, { date, nextDue, note });
      onClose();
      onDone(`${inspection.name} eingetragen, nächste Prüfung ${formatDate(nextDue)}.`);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal
      title={`${inspection.name} durchgeführt`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!date || !nextDue}>
            Eintragen
          </button>
        </>
      }
    >
      <p className="muted small">
        Frist: alle {intervalLabel(inspection.intervalValue, inspection.intervalUnit)}. Der nächste Termin wird aus dem Prüfdatum berechnet und kann angepasst werden.
      </p>
      <div className="form-grid">
        <label className="field">
          <span>Geprüft am</span>
          <input
            type="date"
            value={date}
            max={todayIso()}
            onChange={(e) => {
              setDate(e.target.value);
              if (e.target.value) setNextDue(addInterval(e.target.value, inspection.intervalValue, inspection.intervalUnit));
            }}
          />
        </label>
        <label className="field">
          <span>Nächste Prüfung</span>
          <input type="date" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>Bemerkung (erscheint im Verlauf)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. ohne Befund" />
      </label>
      {error && <p className="error-box">{error}</p>}
    </Modal>
  );
}

function StatusDialog({ material, onClose, onDone }: { material: Material; onClose: () => void; onDone: (text: string) => void }) {
  const [status, setStatus] = useState<MaterialStatus>(material.status);
  const [note, setNote] = useState('');
  const [comment, setComment] = useState(material.notes);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await apiPost(`/materials/${material.id}/status`, { status, note, comment });
      onClose();
      onDone(`Zustand: ${MATERIAL_STATUS_LABELS[status]}`);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal
      title="Zustand ändern"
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
      <div className="choice-list">
        {(Object.keys(MATERIAL_STATUS_LABELS) as MaterialStatus[]).map((s) => (
          <label key={s} className={`choice ${status === s ? 'active' : ''}`}>
            <input type="radio" name="status" checked={status === s} onChange={() => setStatus(s)} />
            <span>
              <strong>{MATERIAL_STATUS_LABELS[s]}</strong>
              <small>
                {s === 'active'
                  ? 'kann ausgegeben und verliehen werden'
                  : s === 'retired'
                    ? 'nicht mehr im Bestand – erscheint nur noch, wenn „Ausgemustert“ gewählt ist (bleibt im Verlauf erhalten)'
                    : 'defekt oder in Reparatur – kann nicht ausgegeben werden'}
              </small>
            </span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>Grund (erscheint im Verlauf)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === 'active' ? 'z. B. Instandsetzung abgeschlossen' : 'z. B. Display gesprungen'} />
      </label>
      <label className="field">
        <span>Kommentar zum Material</span>
        <textarea rows={3} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Mängel oder Besonderheiten, bleibt am Material stehen" />
      </label>
      {error && <p className="error-box">{error}</p>}
    </Modal>
  );
}

function StockDialog({ material, onClose, onDone }: { material: Material; onClose: () => void; onDone: (text: string) => void }) {
  const [mode, setMode] = useState<'receive' | 'count'>('receive');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await apiPost(`/materials/${material.id}/stock`, { mode, quantity: Number(quantity.replace(',', '.')), note });
      onClose();
      onDone(mode === 'receive' ? 'Zugang gebucht.' : 'Bestand korrigiert.');
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal
      title="Bestand ändern"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!quantity}>
            Buchen
          </button>
        </>
      }
    >
      <div className="segmented">
        <button type="button" className={mode === 'receive' ? 'active' : ''} onClick={() => setMode('receive')}>
          Zugang
        </button>
        <button type="button" className={mode === 'count' ? 'active' : ''} onClick={() => setMode('count')}>
          Inventur (gezählt)
        </button>
      </div>
      <p className="muted small">
        Aktueller Bestand: {formatQuantity(material.quantity)} {material.unit}
        {material.issuedQty > 0 ? `, davon ${formatQuantity(material.issuedQty)} ausgegeben` : ''}
      </p>
      <label className="field">
        <span>{mode === 'receive' ? `Hinzugekommene Menge (${material.unit})` : `Gezählter Gesamtbestand (${material.unit})`}</span>
        <input type="number" step="any" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} autoFocus />
      </label>
      <label className="field">
        <span>Bemerkung</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Lieferschein 4711" />
      </label>
      {error && <p className="error-box">{error}</p>}
    </Modal>
  );
}

/** Offene Vormerkungen des Materials. */
function MaterialReservations({ materialId }: { materialId: number }) {
  const { data } = useApi<Reservation[]>(`/reservations?material=${materialId}`);
  if (!data?.length) return null;
  return (
    <section className="card reservations-card" aria-label="Vormerkungen">
      <div className="card-head">
        <h2>
          <Icon name="bookmark" size={18} /> Vorgemerkt
        </h2>
        <Link to="/vormerkungen" className="link">
          Alle Vormerkungen
        </Link>
      </div>
      <p className="small muted">Das Material ist verfügbar, aber für folgende Ausgabe vorgemerkt. Bitte bis dahin bereithalten.</p>
      <ul className="due-list">
        {data.map((r) => {
          const line = r.lines.find((l) => l.materialId === materialId);
          const state = reservationState(r);
          return (
            <li key={r.id}>
              <span className={`badge badge-${state.tone}`}>{state.label}</span>
              <div className="grow">
                <div className="cell-main">
                  <Link to={`/vormerkungen/${r.id}`}>{r.number}</Link>{' '}
                  <span className="muted small">
                    {r.kind === 'loan' ? 'Leihe' : 'Ausgabe'} am {formatDate(r.plannedDate)}
                    {r.returnDate && ` bis ${formatDate(r.returnDate)}`}
                  </span>
                </div>
                <div className="cell-sub">{[line?.recipient || r.recipients || 'ohne Empfänger', r.purpose].filter(Boolean).join(' · ')}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
