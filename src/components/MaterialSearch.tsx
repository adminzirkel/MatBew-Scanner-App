/**
 * Ein Feld „Scannen oder suchen“ für alle Seiten, auf denen Material erfasst wird (Ausgabe,
 * Ausgabeliste ergänzen, Werkstatt, Prüfen, Inventur):
 * - Tippen zeigt Vorschläge, ein Klick übernimmt das Material (`onPick`).
 * - Enter wirkt wie ein Scan: Der Text geht an die Scan-Verarbeitung der Seite (Seriennummer,
 *   Versorgungsnummer, Materialnummer oder QR-Code).
 * - Ein Scanner im Tastatur-Modus wird auch in diesem Feld als Scan erkannt (`data-scan="global"`).
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import type { Material } from '../../shared/types';
import { useScanner } from '../hooks/useScanner';
import { apiGet } from '../lib/api';
import { AvailabilityBadge } from './Badges';
import { Icon } from './Icons';
import { Ident } from './Ident';

export const SCAN_SEARCH_PLACEHOLDER = 'Scannen oder suchen: Seriennummer, Versorgungsnummer oder Bezeichnung';

export function MaterialSearch({ onPick, placeholder = SCAN_SEARCH_PLACEHOLDER }: { onPick: (m: Material) => void; placeholder?: string }) {
  const { emit } = useScanner();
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

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // ein Scan ist schon verarbeitet (Enter verschluckt); sonst: Enter = wie gescannt
    if (e.key !== 'Enter' || e.defaultPrevented) return;
    e.preventDefault();
    const text = search.trim();
    if (!text) return;
    setSearch('');
    setSuggestions([]);
    emit(text, 'manual');
  };

  return (
    <div className="material-add">
      <div className="search-box">
        <Icon name="search" />
        <input
          type="search"
          placeholder={placeholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Material suchen"
          data-scan="global"
          title="Enter übernimmt eine eingetippte Seriennummer, Versorgungsnummer oder einen Code wie ein Scan."
        />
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
              <span className="mono">
                <Ident m={m} />
              </span>
              <span className="grow">{m.name}</span>
              <AvailabilityBadge material={m} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
