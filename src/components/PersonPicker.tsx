import { useEffect, useState, type FormEvent } from 'react';
import type { Person, PersonInput } from '../../shared/types';
import { apiGet, apiPost, apiPut, errorText } from '../lib/api';
import { Icon } from './Icons';
import { Modal } from './Modal';

export function personLabel(p: Pick<Person, 'rank' | 'firstName' | 'lastName'>): string {
  return [p.rank, p.firstName, p.lastName].filter(Boolean).join(' ');
}

/** Empfänger suchen (Name, Einheit, Personalnummer, Ausweis) oder neu anlegen. */
export function PersonPicker({ onPick, canCreate }: { onPick: (p: Person) => void; canCreate: boolean }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Person[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<Person[]>(`/persons?search=${encodeURIComponent(search)}`)
        .then((r) => !cancelled && setResults(r.slice(0, 8)))
        .catch(() => undefined);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search]);

  return (
    <div className="person-picker">
      <div className="search-box">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Name, Einheit, Personalnummer – oder Ausweis scannen"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-scan="global"
          aria-label="Empfänger suchen"
        />
      </div>
      <div className="pick-list">
        {results.map((p) => (
          <button key={p.id} type="button" className="pick" onClick={() => onPick(p)}>
            <div className="avatar small">{(p.lastName[0] ?? '?').toUpperCase()}</div>
            <span>
              <strong>{personLabel(p)}</strong>
              <small>{[p.unit, p.personnelNo, p.openItems ? `${p.openItems} offen` : ''].filter(Boolean).join(' · ') || ' '}</small>
            </span>
          </button>
        ))}
        {results.length === 0 && <p className="muted small">Keine Person gefunden.</p>}
      </div>
      {canCreate && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreating(true)}>
          <Icon name="plus" /> Neue Person anlegen
        </button>
      )}
      {creating && (
        <PersonDialog
          initial={{ lastName: search }}
          onClose={() => setCreating(false)}
          onSaved={(p) => {
            setCreating(false);
            onPick(p);
          }}
        />
      )}
    </div>
  );
}

const EMPTY_PERSON: PersonInput = { rank: '', firstName: '', lastName: '', unit: '', personnelNo: '', phone: '', email: '', badge: '', note: '' };

export function PersonDialog({
  person,
  initial,
  onClose,
  onSaved,
}: {
  person?: Person;
  initial?: Partial<PersonInput>;
  onClose: () => void;
  onSaved: (p: Person) => void;
}) {
  const [form, setForm] = useState<PersonInput>({ ...EMPTY_PERSON, ...(person ?? {}), ...(initial ?? {}) });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof PersonInput, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const saved = person ? await apiPut<Person>(`/persons/${person.id}`, form) : await apiPost<Person>('/persons', form);
      onSaved(saved);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal title={person ? 'Person bearbeiten' : 'Neue Person'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span>Dienstgrad / Titel</span>
            <input value={form.rank} onChange={(e) => set('rank', e.target.value)} />
          </label>
          <label className="field">
            <span>Vorname</span>
            <input value={form.firstName} onChange={(e) => set('firstName', e.target.value)} />
          </label>
          <label className="field">
            <span>Nachname *</span>
            <input value={form.lastName} onChange={(e) => set('lastName', e.target.value)} required autoFocus />
          </label>
          <label className="field">
            <span>Einheit / Abteilung</span>
            <input value={form.unit} onChange={(e) => set('unit', e.target.value)} />
          </label>
          <label className="field">
            <span>Personalnummer</span>
            <input value={form.personnelNo} onChange={(e) => set('personnelNo', e.target.value)} />
          </label>
          <label className="field">
            <span>Telefon</span>
            <input value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </label>
          <label className="field">
            <span>E-Mail</span>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
          </label>
          <label className="field">
            <span>Ausweis-/Kartennummer</span>
            <input value={form.badge} onChange={(e) => set('badge', e.target.value)} placeholder="Ausweis hier scannen" />
          </label>
          <label className="field wide">
            <span>Notiz</span>
            <input value={form.note} onChange={(e) => set('note', e.target.value)} />
          </label>
          {person && (
            <label className="check wide">
              <input type="checkbox" checked={form.active !== false} onChange={(e) => set('active', e.target.checked)} />
              <span>Aktiv (deaktivierte Personen erscheinen nicht in der Auswahl)</span>
            </label>
          )}
        </div>
        {error && <p className="error-box">{error}</p>}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Speichern
          </button>
        </div>
      </form>
    </Modal>
  );
}
