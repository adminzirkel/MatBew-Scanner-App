import { useState } from 'react';
import { toCsv } from '../../../shared/csv';
import { AUDIT_AREAS, auditArea, type AuditArea, type AuditEntry } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { useToast } from '../../components/Toast';
import { useApi } from '../../lib/api';
import { saveTextFile } from '../../lib/files';
import { formatDateTime, todayIso } from '../../lib/format';

const LIMIT = 1000;

/** Änderungsprotokoll (Journal): jede Buchung und jede Änderung mit Zeitpunkt und Benutzer. */
export function AuditLog() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [area, setArea] = useState<AuditArea | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = new URLSearchParams({ search, limit: String(LIMIT) });
  if (area) query.set('area', area);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  const { data, error } = useApi<AuditEntry[]>(`/audit?${query.toString()}`);
  const entries = data ?? [];
  const filtered = Boolean(search || area || from || to);

  const reset = () => {
    setSearch('');
    setArea('');
    setFrom('');
    setTo('');
  };

  const exportCsv = async () => {
    const content = toCsv(
      ['Zeitpunkt', 'Benutzer', 'Bereich', 'Vorgang', 'Beschreibung'],
      entries.map((a) => {
        const key = auditArea(a.entity);
        return [formatDateTime(a.at), a.userName, key ? AUDIT_AREAS[key].label : a.entity, a.action, a.summary];
      }),
    );
    const file = await saveTextFile(`Protokoll_${todayIso()}.csv`, content);
    if (file) toast(`Gespeichert: ${file}`);
  };

  return (
    <section className="card flush">
      <div className="card-head">
        <h2>Protokoll</h2>
        <button type="button" className="btn btn-sm" onClick={() => void exportCsv()} disabled={!entries.length}>
          <Icon name="download" size={15} /> Als CSV speichern
        </button>
      </div>
      <p className="muted small pad">
        Alle Buchungen und Änderungen mit Zeitpunkt und Benutzer – auch Termine im Kalender. Einträge können nicht bearbeitet oder gelöscht werden.
      </p>
      <div className="audit-filters pad">
        <div className="search-box small">
          <Icon name="search" />
          <input type="search" placeholder="Suchen …" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Protokoll durchsuchen" />
        </div>
        <label className="field compact">
          <span>Bereich</span>
          <select value={area} onChange={(e) => setArea(e.target.value as AuditArea | '')}>
            <option value="">Alle Bereiche</option>
            {(Object.keys(AUDIT_AREAS) as AuditArea[]).map((key) => (
              <option key={key} value={key}>
                {AUDIT_AREAS[key].label}
              </option>
            ))}
          </select>
        </label>
        <label className="field compact">
          <span>Von</span>
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="field compact">
          <span>Bis</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        {filtered && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={reset}>
            Filter zurücksetzen
          </button>
        )}
      </div>
      {error && <p className="error-box">{error}</p>}
      <p className="muted small pad">
        {entries.length === LIMIT ? `Die neuesten ${LIMIT} Einträge` : `${entries.length} ${entries.length === 1 ? 'Eintrag' : 'Einträge'}`}
        {filtered ? ' (gefiltert)' : ''}
      </p>
      <table className="table compact">
        <thead>
          <tr>
            <th>Zeitpunkt</th>
            <th>Benutzer</th>
            <th>Bereich</th>
            <th>Vorgang</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((a) => {
            const key = auditArea(a.entity);
            return (
              <tr key={a.id}>
                <td className="nowrap">{formatDateTime(a.at)}</td>
                <td>{a.userName}</td>
                <td className="nowrap muted">{key ? AUDIT_AREAS[key].label : a.entity}</td>
                <td>{a.summary}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
