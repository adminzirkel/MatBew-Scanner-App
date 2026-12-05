import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { accessoryCount, accessoryTypesFor, addInterval, intervalLabel, materialIdent } from '../../shared/materialInfo';
import type { FieldDef, InspectionType, Material, MaterialDetail, MaterialInput, MaterialInspectionInput } from '../../shared/types';
import { MATERIAL_STATUS_LABELS } from '../../shared/types';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { confirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';
import { apiGet, apiPost, apiPut, errorText } from '../lib/api';
import { useSession } from '../lib/session';

const EMPTY: MaterialInput = {
  name: '',
  kind: 'single',
  quantity: 1,
  unit: 'EA',
  consumable: false,
  minQuantity: null,
  categoryId: null,
  locationId: null,
  vehicleId: null,
  manufacturer: '',
  model: '',
  serialNumber: '',
  supplyNumber: '',
  accessories: {},
  inspections: [],
  description: '',
  notes: '',
  status: 'active',
  custom: {},
};

const UNITS = ['EA', 'SE', 'Paar', 'Packung', 'Karton', 'Meter', 'Rolle', 'Liter', 'kg'];

function toInput(d: MaterialDetail): MaterialInput {
  const {
    id: _i,
    number: _n,
    code: _c,
    hasPhoto: _h,
    issuedQty: _q,
    loanedQty: _lq,
    reservation: _r,
    reservedQty: _rq,
    labelPrintedAt: _l,
    lastSeenAt: _ls,
    createdAt: _ca,
    updatedAt: _u,
    inspectionDue: _id,
    ...rest
  } = d.material;
  return { ...rest, inspections: d.inspections.map((i) => ({ typeId: i.typeId, lastDone: i.lastDone, nextDue: i.nextDue })) };
}

/** Prüfungen, die neues Material einer Kategorie automatisch bekommt (bereits eingetragene bleiben). */
function withCategoryDefaults(current: MaterialInspectionInput[], types: InspectionType[], categoryId: number | null): MaterialInspectionInput[] {
  const kept = current.filter((i) => i.lastDone || i.nextDue);
  const add = types
    .filter((t) => categoryId && t.categoryIds.includes(categoryId) && !kept.some((i) => i.typeId === t.id))
    .map((t) => ({ typeId: t.id, lastDone: null, nextDue: null }));
  return [...kept, ...add];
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

function CustomField({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  switch (def.type) {
    case 'number':
      return <input type="number" step="any" value={value} onChange={(e) => onChange(e.target.value)} />;
    case 'date':
      return <input type="date" value={value} onChange={(e) => onChange(e.target.value)} />;
    case 'select':
      return (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">–</option>
          {def.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case 'checkbox':
      return (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">–</option>
          <option value="1">Ja</option>
          <option value="0">Nein</option>
        </select>
      );
    default:
      return <input value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function MaterialFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { meta } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<MaterialInput>(EMPTY);
  const [original, setOriginal] = useState<Material | null>(null);
  const [count, setCount] = useState(1);
  const [printAfter, setPrintAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiGet<MaterialDetail>(`/materials/${id}`)
      .then((d) => {
        setOriginal(d.material);
        setForm(toInput(d));
      })
      .catch((err) => setError(errorText(err)));
  }, [id]);

  // Versorgungsnummer ohne Seriennummer schon vergeben? Dann ist die Kennung nicht eindeutig.
  const [sameSupply, setSameSupply] = useState<Material[]>([]);
  const supply = form.supplyNumber.trim();
  const withoutSerial = form.kind === 'bulk' || !form.serialNumber.trim();
  useEffect(() => {
    if (!supply || !withoutSerial) return setSameSupply([]);
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<Material[]>(`/materials?status=all&search=${encodeURIComponent(supply)}`)
        .then((list) => !cancelled && setSameSupply(list.filter((m) => m.supplyNumber === supply && !m.serialNumber && String(m.id) !== id)))
        .catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [supply, withoutSerial, id]);
  const sharedCopies = !editing && count > 1 && form.kind === 'single' && Boolean(supply) && withoutSerial;
  const identWarning = sameSupply.length > 0 || sharedCopies;

  const set = <K extends keyof MaterialInput>(key: K, value: MaterialInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const num = (v: string): number | null => (v === '' ? null : Number(v.replace(',', '.')));
  const inspections = form.inspections ?? [];
  const setInspection = (typeId: number, patch: Partial<MaterialInspectionInput>) =>
    set(
      'inspections',
      inspections.map((i) => (i.typeId === typeId ? { ...i, ...patch } : i)),
    );
  const accessoryTypes = accessoryTypesFor(meta.accessoryTypes, form.categoryId);
  const freeTypes = meta.inspectionTypes.filter((t) => !inspections.some((i) => i.typeId === t.id));
  const changeCategory = (categoryId: number | null) =>
    setForm((f) => ({
      ...f,
      categoryId,
      accessories: {},
      inspections: editing ? f.inspections : withCategoryDefaults(f.inspections ?? [], meta.inspectionTypes, categoryId),
    }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (
      identWarning &&
      !confirmDialog(
        `Die Versorgungsnummer ${supply} ist ohne Seriennummer nicht eindeutig. In Listen und auf dem Etikett steht deshalb zusätzlich die Materialnummer.\n\nTrotzdem speichern?`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        const m = await apiPut<Material>(`/materials/${id}`, form);
        toast(`${materialIdent(m)} gespeichert.`);
        navigate(`/material/${m.id}`);
      } else {
        const created = await apiPost<Material[]>('/materials', { material: form, count });
        toast(created.length > 1 ? `${created.length} Materialien angelegt.` : `${materialIdent(created[0]!)} angelegt.`);
        if (printAfter) navigate(`/etiketten/drucken?ids=${created.map((m) => m.id).join(',')}`);
        else navigate(created.length === 1 ? `/material/${created[0]!.id}` : '/material');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page narrow">
      <PageHeader
        back={
          <Link to={editing ? `/material/${id}` : '/material'} className="back-link">
            <Icon name="chevronLeft" size={16} /> {editing ? 'Zurück zum Material' : 'Material'}
          </Link>
        }
        title={editing ? `${original ? materialIdent(original) : ''} bearbeiten` : 'Material anlegen'}
        subtitle={editing ? original?.name : 'Der QR-Code wird automatisch vergeben – einmalig und nie wiederholt.'}
      />
      <form onSubmit={submit} className="form-stack">
        <section className="card">
          <h2>Grunddaten</h2>
          <div className="form-grid">
            <Field label="Bezeichnung *" wide>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} required maxLength={200} autoFocus placeholder="z. B. Funkgerät HRT 7000" />
            </Field>
            {/* kein <label>: es würde den ersten Knopf beschriften und bei Klick auslösen */}
            <div className="field" role="group" aria-labelledby="material-kind-label">
              <span id="material-kind-label">Art</span>
              <div className="segmented">
                <button
                  type="button"
                  className={form.kind === 'single' && form.unit !== 'SE' ? 'active' : ''}
                  onClick={() => setForm((f) => ({ ...f, kind: 'single', unit: 'EA', quantity: 1, consumable: false }))}
                  title="Ein einzelnes Gerät, auf der Liste „1 EA“"
                >
                  Einzelstück (EA)
                </button>
                <button
                  type="button"
                  className={form.kind === 'single' && form.unit === 'SE' ? 'active' : ''}
                  onClick={() => setForm((f) => ({ ...f, kind: 'single', unit: 'SE', quantity: 1, consumable: false }))}
                  title="Mehrere Teile, die zusammen ausgegeben werden, auf der Liste „1 SE“"
                >
                  Satz (SE)
                </button>
                <button
                  type="button"
                  className={form.kind === 'bulk' ? 'active' : ''}
                  onClick={() => setForm((f) => ({ ...f, kind: 'bulk', unit: f.unit === 'SE' ? 'EA' : f.unit, serialNumber: '' }))}
                >
                  Mengenartikel
                </button>
              </div>
            </div>
            <Field label="Kategorie">
              <select value={form.categoryId ?? ''} onChange={(e) => changeCategory(e.target.value ? Number(e.target.value) : null)}>
                <option value="">–</option>
                {meta.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Lagerort">
              <select value={form.locationId ?? ''} onChange={(e) => set('locationId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">–</option>
                {meta.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Fahrzeug">
              <select value={form.vehicleId ?? ''} onChange={(e) => set('vehicleId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">–</option>
                {meta.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            {editing && (
              <Field label="Zustand">
                <select value={form.status} onChange={(e) => set('status', e.target.value as MaterialInput['status'])}>
                  {Object.entries(MATERIAL_STATUS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Beschreibung" wide>
              <textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} />
            </Field>
          </div>
        </section>

        {form.kind === 'bulk' && (
          <section className="card">
            <h2>Bestand</h2>
            <div className="form-grid">
              <Field label="Bestand">
                <input type="number" step="any" min={0} value={form.quantity} onChange={(e) => set('quantity', num(e.target.value) ?? 0)} />
              </Field>
              <Field label="Einheit">
                <input value={form.unit} onChange={(e) => set('unit', e.target.value)} list="units" />
                <datalist id="units">
                  {UNITS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </Field>
              <Field label="Mindestbestand" hint="Warnung in der Übersicht, wenn erreicht">
                <input type="number" step="any" min={0} value={form.minQuantity ?? ''} onChange={(e) => set('minQuantity', num(e.target.value))} />
              </Field>
              <label className="check wide">
                <input type="checkbox" checked={form.consumable} onChange={(e) => set('consumable', e.target.checked)} />
                <span>
                  <strong>Verbrauchsmaterial</strong> – wird bei der Ausgabe dauerhaft vom Bestand abgebucht (keine Rückgabe)
                </span>
              </label>
            </div>
          </section>
        )}

        <section className="card">
          <h2>Details</h2>
          <div className="form-grid">
            <Field label="Hersteller">
              <input value={form.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} />
            </Field>
            <Field label="Modell / Typ">
              <input value={form.model} onChange={(e) => set('model', e.target.value)} />
            </Field>
            {form.kind === 'single' && (
              <Field label="Seriennummer" hint="Barcode des Herstellers kann direkt hineingescannt werden">
                <input value={form.serialNumber} onChange={(e) => set('serialNumber', e.target.value)} />
              </Field>
            )}
            <Field label="Versorgungsnummer" hint="Steht auf der Ausgabeliste, wenn keine Seriennummer hinterlegt ist.">
              <input value={form.supplyNumber} onChange={(e) => set('supplyNumber', e.target.value)} />
            </Field>
          </div>
          {identWarning && (
            <div className="warn-box small" role="note" aria-label="Kennung nicht eindeutig">
              <Icon name="alert" size={16} />
              <div>
                <strong>Kennung nicht eindeutig.</strong>{' '}
                {sameSupply.length > 0
                  ? `Die Versorgungsnummer ${supply} hat schon ${sameSupply
                      .slice(0, 3)
                      .map((m) => `${m.number} „${m.name}“`)
                      .join(', ')}${sameSupply.length > 3 ? ` und ${sameSupply.length - 3} weitere` : ''} (ohne Seriennummer).`
                  : `Alle ${count} Stück erhalten dieselbe Versorgungsnummer ${supply}.`}{' '}
                {form.kind === 'single' ? 'Am besten die Seriennummer eintragen. Sonst' : 'Deshalb'} steht in Listen und auf dem Etikett zusätzlich die Materialnummer.
              </div>
            </div>
          )}
        </section>

        {accessoryTypes.length > 0 && (
          <section className="card">
            <h2>Zubehör</h2>
            <p className="muted small">Wird am Gerät mitgezählt. Bei der Ausgabe wird gewählt, wie viel davon mit ausgegeben wird.</p>
            <div className="form-grid">
              {accessoryTypes.map((t) => (
                <Field key={t.id} label={`${t.name} (${t.short})`} hint={`Standard: ${t.defaultQty} je Gerät`}>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={accessoryCount(form, t)}
                    onChange={(e) => set('accessories', { ...form.accessories, [t.id]: Math.max(0, Math.min(99, Number(e.target.value) || 0)) })}
                    data-accessory={t.short}
                  />
                </Field>
              ))}
            </div>
          </section>
        )}

        <section className="card">
          <div className="card-head">
            <h2>Prüfungen</h2>
            {freeTypes.length > 0 && (
              <select
                className="select-sm"
                value=""
                aria-label="Prüfung hinzufügen"
                onChange={(e) => e.target.value && set('inspections', [...inspections, { typeId: Number(e.target.value), lastDone: null, nextDue: null }])}
              >
                <option value="">+ Prüfung hinzufügen</option>
                {freeTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (alle {intervalLabel(t.intervalValue, t.intervalUnit)})
                  </option>
                ))}
              </select>
            )}
          </div>
          {meta.inspectionTypes.length === 0 ? (
            <p className="muted small">Noch keine Prüfarten. Administratoren legen sie unter Einstellungen → Stammdaten mit ihrer Frist an.</p>
          ) : inspections.length === 0 ? (
            <p className="muted small">Keine Prüfungen für dieses Material.</p>
          ) : (
            <table className="table inspections-edit">
              <thead>
                <tr>
                  <th>Prüfart</th>
                  <th>Zuletzt geprüft</th>
                  <th>Nächste Prüfung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {inspections.map((i) => {
                  const t = meta.inspectionTypes.find((x) => x.id === i.typeId);
                  if (!t) return null;
                  return (
                    <tr key={i.typeId} data-inspection={t.name}>
                      <td>
                        {t.name}
                        <div className="muted small">alle {intervalLabel(t.intervalValue, t.intervalUnit)}</div>
                      </td>
                      <td>
                        <input
                          type="date"
                          value={i.lastDone ?? ''}
                          aria-label={`${t.name}: zuletzt geprüft`}
                          onChange={(e) => {
                            const lastDone = e.target.value || null;
                            setInspection(i.typeId, { lastDone, nextDue: lastDone ? addInterval(lastDone, t.intervalValue, t.intervalUnit) : i.nextDue });
                          }}
                        />
                      </td>
                      <td>
                        <input type="date" value={i.nextDue ?? ''} aria-label={`${t.name}: nächste Prüfung`} onChange={(e) => setInspection(i.typeId, { nextDue: e.target.value || null })} />
                      </td>
                      <td className="right">
                        <button
                          type="button"
                          className="icon-btn danger"
                          aria-label={`${t.name} entfernen`}
                          onClick={() => set('inspections', inspections.filter((x) => x.typeId !== i.typeId))}
                        >
                          <Icon name="x" size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {meta.fields.length > 0 && (
          <section className="card">
            <h2>Weitere Angaben</h2>
            <div className="form-grid">
              {meta.fields.map((f) => (
                <Field key={f.id} label={f.label}>
                  <CustomField def={f} value={form.custom[f.key] ?? ''} onChange={(v) => set('custom', { ...form.custom, [f.key]: v })} />
                </Field>
              ))}
            </div>
          </section>
        )}

        <section className="card">
          <h2>Kommentar</h2>
          <textarea
            rows={3}
            maxLength={4000}
            value={form.notes}
            onChange={(e) => set('notes', e.target.value)}
            placeholder="z. B. Mängel oder Besonderheiten (nicht auf dem Etikett). Erscheint in der Materialliste und auf der Materialseite."
          />
        </section>

        {error && <p className="error-box">{error}</p>}
        <div className="form-actions">
          {!editing && (
            <>
              <label className="inline-field">
                Anzahl
                <input type="number" min={1} max={500} value={count} onChange={(e) => setCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
              </label>
              <label className="check">
                <input type="checkbox" checked={printAfter} onChange={(e) => setPrintAfter(e.target.checked)} />
                <span>Danach Etikett{count > 1 ? 'en' : ''} drucken</span>
              </label>
            </>
          )}
          <div className="spacer" />
          <Link to={editing ? `/material/${id}` : '/material'} className="btn">
            Abbrechen
          </Link>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name="check" /> {editing ? 'Speichern' : count > 1 ? `${count} Materialien anlegen` : 'Anlegen'}
          </button>
        </div>
      </form>
    </div>
  );
}
