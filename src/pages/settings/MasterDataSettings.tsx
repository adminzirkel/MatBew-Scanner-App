import { useState } from 'react';
import { FIELD_TYPE_LABELS, type Category, type FieldDef, type FieldType, type Location } from '../../../shared/types';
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
      <Categories categories={meta.categories} />
      <Locations locations={meta.locations} />
      <Fields fields={meta.fields} />
    </div>
  );
}

function Categories({ categories }: { categories: Category[] }) {
  const save = useSaver();
  const [edit, setEdit] = useState<Partial<Category> | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Kategorien</h2>
        <button type="button" className="btn btn-sm" onClick={() => setEdit({ name: '', color: COLORS[categories.length % COLORS.length] })}>
          <Icon name="plus" /> Kategorie
        </button>
      </div>
      <ul className="edit-list">
        {categories.map((c) => (
          <li key={c.id}>
            <span className="dot big" style={{ background: c.color }} />
            <span className="grow">{c.name}</span>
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
