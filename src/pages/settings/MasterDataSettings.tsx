import { useState } from 'react';
import { INTERVAL_UNIT_LABELS, intervalLabel } from '../../../shared/materialInfo';
import {
  FIELD_TYPE_LABELS,
  type AccessoryType,
  type Category,
  type FieldDef,
  type FieldType,
  type InspectionType,
  type IntervalUnit,
  type Location,
  type Vehicle,
} from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { apiDelete, apiPost, apiPut, errorText } from '../../lib/api';
import { useSession } from '../../lib/session';

const COLORS = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#475569'];

function useSaver() {
  const { reloadMeta } = useSession();
  const toast = useToast();
  return async (fn: () => Promise<unknown>, message: string): Promise<boolean> => {
    try {
      await fn();
      await reloadMeta();
      toast(message);
      return true;
    } catch (err) {
      toast(errorText(err), 'error');
      return false;
    }
  };
}

export function MasterDataSettings() {
  const { meta } = useSession();
  return (
    <div className="form-stack">
      <Categories categories={meta.categories} accessoryTypes={meta.accessoryTypes} />
      <InspectionTypes types={meta.inspectionTypes} categories={meta.categories} />
      <Vehicles vehicles={meta.vehicles} />
      <Locations locations={meta.locations} />
      <Fields fields={meta.fields} />
    </div>
  );
}

function Categories({ categories, accessoryTypes }: { categories: Category[]; accessoryTypes: AccessoryType[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<Partial<Category> | null>(null);
  const [acc, setAcc] = useState<Partial<AccessoryType> | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Kategorien</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ name: '', color: COLORS[categories.length % COLORS.length] })}>
          <Icon name="plus" /> Kategorie
        </button>
      </div>
      <p className="muted small">
        Zubehör gehört zu jedem Gerät der Kategorie, z. B. drei Frequenzspeicher (FSP) je Funkgerät. Es wird am Material mitgezählt und bei der Ausgabe
        mit dem Kürzel auf der Liste vermerkt.
      </p>
      <ul className="edit-list">
        {categories.map((c) => (
          <li key={c.id} data-category={c.name}>
            <span className="dot big" style={{ background: c.color }} />
            <span className="grow">{c.name}</span>
            <span className="chips inline">
              {accessoryTypes
                .filter((t) => t.categoryId === c.id)
                .map((t) => (
                  <button key={t.id} type="button" className="chip" onClick={() => setAcc(t)} title={`${t.name} bearbeiten`}>
                    {t.defaultQty} {t.short}
                  </button>
                ))}
              <button type="button" className="chip" onClick={() => setAcc({ categoryId: c.id, name: '', short: '', defaultQty: 1 })}>
                + Zubehör
              </button>
            </span>
            <button type="button" className="icon-btn" onClick={() => setEdit(c)} aria-label="Bearbeiten">
              <Icon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Löschen"
              onClick={() => window.confirm(`Kategorie „${c.name}“ löschen? Zugeordnetes Material behält seine Daten, verliert aber die Kategorie.`) && void save(() => apiDelete(`/categories/${c.id}`), 'Kategorie gelöscht.')}
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
        {categories.length === 0 && <li className="muted small">Noch keine Kategorien.</li>}
      </ul>
      {edit && (
        <Modal
          title={edit.id ? 'Kategorie bearbeiten' : 'Neue Kategorie'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await save(() => (edit.id ? apiPut(`/categories/${edit.id}`, edit) : apiPost('/categories', edit)), 'Kategorie gespeichert.');
                  if (ok) setEdit(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name</span>
            <input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus maxLength={100} />
          </label>
          <div className="field">
            <span>Farbe</span>
            <div className="color-row">
              {COLORS.map((c) => (
                <button key={c} type="button" className={`swatch ${edit.color === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setEdit({ ...edit, color: c })} aria-label={c} />
              ))}
              <input type="color" value={edit.color ?? '#2563eb'} onChange={(e) => setEdit({ ...edit, color: e.target.value })} aria-label="Eigene Farbe" />
            </div>
          </div>
        </Modal>
      )}
      {acc && (
        <Modal
          title={acc.id ? 'Zubehör bearbeiten' : `Zubehör für ${categories.find((c) => c.id === acc.categoryId)?.name ?? 'Kategorie'}`}
          onClose={() => setAcc(null)}
          footer={
            <>
              {acc.id && (
                <button
                  type="button"
                  className="btn btn-danger-ghost"
                  onClick={async () => {
                    if (!window.confirm(`Zubehör „${acc.name}“ löschen? Bereits gedruckte Listen bleiben unverändert.`)) return;
                    if (await save(() => apiDelete(`/accessory-types/${acc.id}`), 'Zubehör gelöscht.')) setAcc(null);
                  }}
                >
                  Löschen
                </button>
              )}
              <span className="grow" />
              <button type="button" className="btn" onClick={() => setAcc(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await save(() => (acc.id ? apiPut(`/accessory-types/${acc.id}`, acc) : apiPost('/accessory-types', acc)), 'Zubehör gespeichert.');
                  if (ok) setAcc(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Bezeichnung</span>
            <input value={acc.name ?? ''} onChange={(e) => setAcc({ ...acc, name: e.target.value })} autoFocus maxLength={100} placeholder="z. B. Frequenzspeicher" />
          </label>
          <div className="form-grid">
            <label className="field">
              <span>Kürzel auf der Liste</span>
              <input value={acc.short ?? ''} onChange={(e) => setAcc({ ...acc, short: e.target.value })} maxLength={12} placeholder="z. B. FSP" />
            </label>
            <label className="field">
              <span>Anzahl je Gerät</span>
              <input type="number" min={0} max={99} value={acc.defaultQty ?? 0} onChange={(e) => setAcc({ ...acc, defaultQty: Number(e.target.value) })} />
            </label>
          </div>
        </Modal>
      )}
    </section>
  );
}

function InspectionTypes({ types, categories }: { types: InspectionType[]; categories: Category[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<Partial<InspectionType> | null>(null);
  const catName = (id: number) => categories.find((c) => c.id === id)?.name;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Prüfarten</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ name: '', intervalValue: 12, intervalUnit: 'months', categoryIds: [] })}>
          <Icon name="plus" /> Prüfart
        </button>
      </div>
      <p className="muted small">
        Jede Prüfart hat eine Frist in Wochen oder Monaten. Ein Material kann mehrere Prüfungen haben. Mit „Prüfung durchgeführt“ wird der nächste Termin aus der
        Frist berechnet. Ist eine Kategorie gewählt, bekommt neues Material dieser Kategorie die Prüfung automatisch.
      </p>
      <ul className="edit-list">
        {types.map((t) => (
          <li key={t.id} data-inspection-type={t.name}>
            <Icon name="calendar" size={16} className="muted" />
            <span className="grow">
              {t.name} <small className="muted">· alle {intervalLabel(t.intervalValue, t.intervalUnit)}</small>
              {t.categoryIds.length > 0 && <small className="muted"> · {t.categoryIds.map(catName).filter(Boolean).join(', ')}</small>}
            </span>
            <button type="button" className="icon-btn" onClick={() => setEdit(t)} aria-label="Bearbeiten">
              <Icon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Löschen"
              onClick={() =>
                window.confirm(`Prüfart „${t.name}“ löschen? Sie wird auch bei allen Materialien entfernt (der Verlauf bleibt).`) &&
                void save(() => apiDelete(`/inspection-types/${t.id}`), 'Prüfart gelöscht.')
              }
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
        {types.length === 0 && <li className="muted small">Noch keine Prüfarten.</li>}
      </ul>
      {edit && (
        <Modal
          title={edit.id ? 'Prüfart bearbeiten' : 'Neue Prüfart'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await save(() => (edit.id ? apiPut(`/inspection-types/${edit.id}`, edit) : apiPost('/inspection-types', edit)), 'Prüfart gespeichert.');
                  if (ok) setEdit(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name</span>
            <input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus maxLength={100} placeholder="z. B. Sichtprüfung" />
          </label>
          <div className="field">
            <span>Frist</span>
            <div className="inline-fields">
              <input
                type="number"
                min={1}
                max={edit.intervalUnit === 'weeks' ? 520 : 120}
                value={edit.intervalValue ?? 1}
                onChange={(e) => setEdit({ ...edit, intervalValue: Number(e.target.value) })}
                aria-label="Frist"
              />
              <select value={edit.intervalUnit ?? 'months'} onChange={(e) => setEdit({ ...edit, intervalUnit: e.target.value as IntervalUnit })} aria-label="Einheit der Frist">
                {(Object.keys(INTERVAL_UNIT_LABELS) as IntervalUnit[]).map((u) => (
                  <option key={u} value={u}>
                    {INTERVAL_UNIT_LABELS[u][1]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {categories.length > 0 && (
            <div className="field">
              <span>Automatisch bei neuem Material der Kategorie</span>
              <div className="check-list">
                {categories.map((c) => (
                  <label key={c.id} className="check">
                    <input
                      type="checkbox"
                      checked={(edit.categoryIds ?? []).includes(c.id)}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          categoryIds: e.target.checked ? [...(edit.categoryIds ?? []), c.id] : (edit.categoryIds ?? []).filter((x) => x !== c.id),
                        })
                      }
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </Modal>
      )}
    </section>
  );
}

function Vehicles({ vehicles }: { vehicles: Vehicle[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<Partial<Vehicle> | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Fahrzeuge</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ name: '', note: '' })}>
          <Icon name="plus" /> Fahrzeug
        </button>
      </div>
      <ul className="edit-list">
        {vehicles.map((v) => (
          <li key={v.id}>
            <Icon name="truck" size={16} className="muted" />
            <span className="grow">
              {v.name}
              {v.note && <small className="muted"> · {v.note}</small>}
            </span>
            <button type="button" className="icon-btn" onClick={() => setEdit(v)} aria-label="Bearbeiten">
              <Icon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Löschen"
              onClick={() =>
                window.confirm(`Fahrzeug „${v.name}“ löschen? Zugeordnetes Material bleibt erhalten, ist dann aber keinem Fahrzeug mehr zugeordnet.`) &&
                void save(() => apiDelete(`/vehicles/${v.id}`), 'Fahrzeug gelöscht.')
              }
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
        {vehicles.length === 0 && <li className="muted small">Noch keine Fahrzeuge.</li>}
      </ul>
      {edit && (
        <Modal
          title={edit.id ? 'Fahrzeug bearbeiten' : 'Neues Fahrzeug'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await save(() => (edit.id ? apiPut(`/vehicles/${edit.id}`, edit) : apiPost('/vehicles', edit)), 'Fahrzeug gespeichert.');
                  if (ok) setEdit(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Kennzeichen / Name</span>
            <input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus maxLength={100} placeholder="z. B. Y-123 456" />
          </label>
          <label className="field">
            <span>Hinweis</span>
            <input value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} maxLength={500} placeholder="z. B. Typ oder Einheit" />
          </label>
        </Modal>
      )}
    </section>
  );
}

function Locations({ locations }: { locations: Location[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<Partial<Location> | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Lagerorte</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ name: '', note: '' })}>
          <Icon name="plus" /> Lagerort
        </button>
      </div>
      <ul className="edit-list">
        {locations.map((l) => (
          <li key={l.id}>
            <Icon name="box" size={16} className="muted" />
            <span className="grow">
              {l.name}
              {l.note && <small className="muted"> · {l.note}</small>}
            </span>
            <button type="button" className="icon-btn" onClick={() => setEdit(l)} aria-label="Bearbeiten">
              <Icon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Löschen"
              onClick={() => window.confirm(`Lagerort „${l.name}“ löschen?`) && void save(() => apiDelete(`/locations/${l.id}`), 'Lagerort gelöscht.')}
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
        {locations.length === 0 && <li className="muted small">Noch keine Lagerorte.</li>}
      </ul>
      {edit && (
        <Modal
          title={edit.id ? 'Lagerort bearbeiten' : 'Neuer Lagerort'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const ok = await save(() => (edit.id ? apiPut(`/locations/${edit.id}`, edit) : apiPost('/locations', edit)), 'Lagerort gespeichert.');
                  if (ok) setEdit(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name</span>
            <input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus maxLength={100} placeholder="z. B. Regal A3" />
          </label>
          <label className="field">
            <span>Hinweis</span>
            <input value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} maxLength={500} />
          </label>
        </Modal>
      )}
    </section>
  );
}

function Fields({ fields }: { fields: FieldDef[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<{ id?: number; label: string; type: FieldType; options: string; key?: string } | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Zusatzfelder</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ label: '', type: 'text', options: '' })}>
          <Icon name="plus" /> Feld
        </button>
      </div>
      <p className="muted small">Eigene Angaben für alle Materialien, z. B. „Farbe“, „Größe“ oder „Prüfintervall“. Jedes Feld kann als Platzhalter auf Etiketten verwendet werden.</p>
      <ul className="edit-list">
        {fields.map((f) => (
          <li key={f.id}>
            <span className="grow">
              {f.label} <small className="muted">· {FIELD_TYPE_LABELS[f.type]}</small>
            </span>
            <code className="chip static">{`{${f.key}}`}</code>
            <button type="button" className="icon-btn" onClick={() => setEdit({ id: f.id, label: f.label, type: f.type, options: f.options.join('\n'), key: f.key })} aria-label="Bearbeiten">
              <Icon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Löschen"
              onClick={() =>
                window.confirm(`Feld „${f.label}“ löschen? Die eingetragenen Werte werden nicht mehr angezeigt.`) && void save(() => apiDelete(`/fields/${f.id}`), 'Feld gelöscht.')
              }
            >
              <Icon name="trash" size={16} />
            </button>
          </li>
        ))}
        {fields.length === 0 && <li className="muted small">Noch keine Zusatzfelder.</li>}
      </ul>
      {edit && (
        <Modal
          title={edit.id ? 'Feld bearbeiten' : 'Neues Zusatzfeld'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEdit(null)}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const body = { label: edit.label, type: edit.type, options: edit.options.split('\n').map((o) => o.trim()).filter(Boolean) };
                  const ok = await save(() => (edit.id ? apiPut(`/fields/${edit.id}`, body) : apiPost('/fields', body)), 'Feld gespeichert.');
                  if (ok) setEdit(null);
                }}
              >
                Speichern
              </button>
            </>
          }
        >
          <label className="field">
            <span>Bezeichnung</span>
            <input value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} autoFocus maxLength={60} />
            {edit.key && <small className="hint">Platzhalter: {`{${edit.key}}`} (bleibt bei Umbenennung gleich)</small>}
          </label>
          <label className="field">
            <span>Art</span>
            <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value as FieldType })}>
              {Object.entries(FIELD_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {edit.type === 'select' && (
            <label className="field">
              <span>Auswahlmöglichkeiten (eine je Zeile)</span>
              <textarea rows={5} value={edit.options} onChange={(e) => setEdit({ ...edit, options: e.target.value })} />
            </label>
          )}
        </Modal>
      )}
    </section>
  );
}
