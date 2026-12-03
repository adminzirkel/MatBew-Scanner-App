/** Material über Nummer oder Bezeichnung suchen und auswählen (Ausgabe, Ausgabeliste ergänzen). */
import { materialIdent } from '../../shared/materialInfo';
import { useEffect, useState } from 'react';
import type { Material } from '../../shared/types';
import { apiGet } from '../lib/api';
import { AvailabilityBadge } from './Badges';
import { Icon } from './Icons';

export function MaterialSearch({ onPick, placeholder }: { onPick: (m: Material) => void; placeholder: string }) {
  const [search, setSearch] = useState('');
  const [suggestions, setSuggestions] = useState<Material[]>([]);

  useEffect(() => {
    const q = search.trim();
    if (!q) return setSuggestions([]);
    let cancelled = false;
    const t = setTimeout(() => {
      apiGet<Material[]>(`/materials?search=${encodeURIComponent(q)}`)
        .then((r) => !cancelled && setSuggestions(r.slice(0, 8)))
        .catch(() => undefined);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search]);

  return (
    <div className="material-add">
      <div className="search-box">
        <Icon name="search" />
        <input type="search" placeholder={placeholder} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Material suchen" />
      </div>
      {suggestions.length > 0 && (
        <div className="suggestions">
          {suggestions.map((m) => (
            <button
              key={m.id}
              type="button"
              className="suggestion"
              onClick={() => {
                onPick(m);
                setSearch('');
              }}
            >
              <span className="mono">{materialIdent(m)}</span>
              <span className="grow">{m.name}</span>
              <AvailabilityBadge material={m} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
