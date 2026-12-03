import { useState } from 'react';
import type { AuditEntry } from '../../../shared/types';
import { Icon } from '../../components/Icons';
import { useApi } from '../../lib/api';
import { formatDateTime } from '../../lib/format';

export function AuditLog() {
  const [search, setSearch] = useState('');
  const { data } = useApi<AuditEntry[]>(`/audit?search=${encodeURIComponent(search)}&limit=500`);
  return (
    <section className="card flush">
      <div className="card-head">
        <h2>Protokoll</h2>
        <div className="search-box small">
          <Icon name="search" />
          <input type="search" placeholder="Suchen …" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Protokoll durchsuchen" />
        </div>
      </div>
      <p className="muted small pad">Alle Änderungen mit Zeitpunkt, Benutzer und Arbeitsplatz – Einträge können nicht bearbeitet oder gelöscht werden.</p>
      <table className="table compact">
        <thead>
          <tr>
            <th>Zeitpunkt</th>
            <th>Benutzer</th>
            <th>Vorgang</th>
            <th>Arbeitsplatz</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((a) => (
            <tr key={a.id}>
              <td className="nowrap">{formatDateTime(a.at)}</td>
              <td>{a.userName}</td>
              <td>{a.summary}</td>
              <td className="muted small mono">{a.client}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
