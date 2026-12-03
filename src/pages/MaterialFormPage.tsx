import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { FieldDef, Material, MaterialDetail, MaterialInput } from '../../shared/types';
import { MATERIAL_STATUS_LABELS } from '../../shared/types';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { useToast } from '../components/Toast';
import { apiGet, apiPost, apiPut, errorText } from '../lib/api';
import { useSession } from '../lib/session';

const EMPTY: MaterialInput = {
  name: '',
  kind: 'single',
  quantity: 1,
  unit: 'Stück',
  consumable: false,
  minQuantity: null,
  categoryId: null,
  locationId: null,
  manufacturer: '',
  model: '',
  serialNumber: '',
  supplyNumber: '',
  purchaseDate: null,
  price: null,
  inspectionDue: null,
  description: '',
  notes: '',
  status: 'active',
  custom: {},
};

function toInput(m: Material): MaterialInput {
  const { id: _i, number: _n, code: _c, hasPhoto: _h, issuedQty: _q, loanedQty: _lq, labelPrintedAt: _l, lastSeenAt: _ls, createdAt: _ca, updatedAt: _u, ...rest } = m;
  return rest;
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
        setForm(toInput(d.material));
      })
      .catch((err) => setError(errorText(err)));
  }, [id]);

  const set = <K extends keyof MaterialInput>(key: K, value: MaterialInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const num = (v: string): number | null => (v === '' ? null : Number(v.replace(',', '.')));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        const m = await apiPut<Material>(`/materials/${id}`, form);
        toast(`${m.number} gespeichert.`);
        navigate(`/material/${m.id}`);
      } else {
        const created = await apiPost<Material[]>('/materials', { material: form, count });
        toast(created.length > 1 ? `${created.length} Materialien angelegt (${created[0]!.number} – ${created.at(-1)!.number}).` : `${created[0]!.number} angelegt.`);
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
        title={editing ? `${original?.number ?? ''} bearbeiten` : 'Material anlegen'}
        subtitle={editing ? original?.name : 'Nummer und QR-Code werden automatisch vergeben – einmalig und nie wiederholt.'}
      />
      <form onSubmit={submit} className="form-stack">
        <section className="card">
          <h2>Grunddaten</h2>
          <div className="form-grid">
            <Field label="Bezeichnung *" wide>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} required maxLength={200} autoFocus placeholder="z. B. Funkgerät HRT 7000" />
            </Field>
            <Field label="Art">
              <div className="segmented">
                <button type="button" className={form.kind === 'single' ? 'active' : ''} onClick={() => setForm((f) => ({ ...f, kind: 'single', quantity: 1, consumable: false }))}>
                  Einzelstück
                </button>
                <button type="button" className={form.kind === 'bulk' ? 'active' : ''} onClick={() => setForm((f) => ({ ...f, kind: 'bulk', serialNumber: '' }))}>
                  Mengenartikel
                </button>
              </div>
            </Field>
            <Field label="Kategorie">
              <select value={form.categoryId ?? ''} onChange={(e) => set('categoryId', e.target.value ? Number(e.target.value) : null)}>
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
                  {['Stück', 'Paar', 'Packung', 'Karton', 'Meter', 'Rolle', 'Liter', 'kg', 'Satz'].map((u) => (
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
            <Field label="Kaufdatum">
              <input type="date" value={form.purchaseDate ?? ''} onChange={(e) => set('purchaseDate', e.target.value || null)} />
            </Field>
            <Field label="Preis (€)">
              <input type="number" step="0.01" min={0} value={form.price ?? ''} onChange={(e) => set('price', num(e.target.value))} />
            </Field>
            <Field label="Nächste Prüfung" hint="z. B. DGUV V3 / Sichtprüfung">
              <input type="date" value={form.inspectionDue ?? ''} onChange={(e) => set('inspectionDue', e.target.value || null)} />
            </Field>
          </div>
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
