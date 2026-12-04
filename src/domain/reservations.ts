/**
 * Vormerkungen in der Oberfläche: Hinweise am Material, Zustand und die Rückfrage, bevor vorgemerktes
 * Material normal ausgegeben wird.
 */
import type { MaterialReservation, Reservation, ReservationConflict } from '../../shared/types';
import { confirmDialog } from '../components/Modal';
import { apiPost } from '../lib/api';
import { formatDate, todayIso } from '../lib/format';

const short = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;

/** „Vorgemerkt 14.12.“, „Vorgemerkt heute“ oder „Vorgemerkt seit 01.12.“ (nicht abgeholt). */
export function reservedText(r: Pick<MaterialReservation, 'plannedDate'>, today = todayIso()): string {
  if (r.plannedDate === today) return 'Vorgemerkt heute';
  if (r.plannedDate < today) return `Vorgemerkt seit ${short(r.plannedDate)}`;
  return `Vorgemerkt ${short(r.plannedDate)}`;
}

/** „VM-2026-0001: Ausgabe am 14.12.2026 – OFw Muster“ */
export function reservedTitle(r: MaterialReservation): string {
  return `${r.number}: ${r.kind === 'loan' ? 'Leihe' : 'Ausgabe'} am ${formatDate(r.plannedDate)}${r.returnDate ? ` bis ${formatDate(r.returnDate)}` : ''}${
    r.recipient ? ` – ${r.recipient}` : ''
  }`;
}

export function reservationState(r: Pick<Reservation, 'status' | 'plannedDate'>): { label: string; tone: string } {
  if (r.status === 'issued') return { label: 'Ausgegeben', tone: 'ok' };
  if (r.status === 'cancelled') return { label: 'Storniert', tone: 'muted' };
  const today = todayIso();
  if (r.plannedDate < today) return { label: 'Nicht ausgegeben', tone: 'warn' };
  if (r.plannedDate === today) return { label: 'Heute ausgeben', tone: 'reserved' };
  return { label: 'Vorgemerkt', tone: 'reserved' };
}

/** Ziel „Jetzt ausgeben“: Ausgabe- bzw. Leihe-Seite mit der Vormerkung. */
export const handoverTarget = (r: Pick<Reservation, 'id' | 'kind'>) => `${r.kind === 'loan' ? '/leihe' : '/ausgabe'}?vormerkung=${r.id}`;
export const editTarget = (r: Pick<Reservation, 'id' | 'kind'>) => `${handoverTarget(r)}&aendern=1`;

export function conflictQuestion(list: ReservationConflict[]): string {
  const lines = list
    .slice(0, 8)
    .map((c) => `• ${c.materialIdent} „${c.materialName}“: ${c.number}, ${c.kind === 'loan' ? 'Leihe' : 'Ausgabe'} am ${formatDate(c.plannedDate)}${c.recipient ? ` (${c.recipient})` : ''}`);
  if (list.length > 8) lines.push(`• und ${list.length - 8} weitere`);
  return `Vorgemerktes Material:\n${lines.join('\n')}\n\nTrotzdem jetzt ausgeben? Die Vormerkung bleibt bestehen – das Material muss bis dahin zurück sein.`;
}

/**
 * Vor dem Buchen: Ist Material davon vorgemerkt? Dann nachfragen.
 * true = buchen (ggf. mit `ignoreReservations`), false = abgebrochen.
 */
export async function confirmReserved(items: { materialId: number; quantity: number }[], dueAt: string | null, reservationId: number | null = null): Promise<boolean> {
  const list = await apiPost<ReservationConflict[]>('/reservations/conflicts', { items, dueAt, reservationId });
  return list.length === 0 || confirmDialog(conflictQuestion(list));
}
