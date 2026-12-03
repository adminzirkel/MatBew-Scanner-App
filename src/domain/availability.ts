import { formatQuantity } from '../../shared/labelLayout';
import type { Material } from '../../shared/types';

export type AvailabilityTone = 'ok' | 'out' | 'loan' | 'partial' | 'warn' | 'muted' | 'danger';

export interface Availability {
  label: string;
  tone: AvailabilityTone;
  available: number;
}

/** Verfügbarkeit eines Materials für Anzeige und Ausgabe. */
export function availability(m: Material): Availability {
  const available = Math.max(0, Math.round((m.quantity - m.issuedQty) * 1000) / 1000);
  if (m.status === 'retired') return { label: 'Ausgemustert', tone: 'muted', available: 0 };
  if (m.status === 'repair') return { label: 'Instandsetzung', tone: 'warn', available: 0 };
  if (m.kind === 'single') {
    if (m.loanedQty > 0) return { label: 'Leihe', tone: 'loan', available: 0 };
    return m.issuedQty > 0 ? { label: 'Ausgegeben (MAL)', tone: 'out', available: 0 } : { label: 'Verfügbar', tone: 'ok', available: 1 };
  }
  if (available <= 0) return { label: m.consumable ? 'Kein Bestand' : 'Alles ausgegeben', tone: m.consumable ? 'danger' : 'out', available: 0 };
  if (m.issuedQty > 0) return { label: `${formatQuantity(available)} von ${formatQuantity(m.quantity)} verfügbar`, tone: 'partial', available };
  if (m.minQuantity !== null && m.quantity <= m.minQuantity) return { label: `${formatQuantity(available)} ${m.unit} – Mindestbestand`, tone: 'warn', available };
  return { label: `${formatQuantity(available)} ${m.unit} verfügbar`, tone: 'ok', available };
}
