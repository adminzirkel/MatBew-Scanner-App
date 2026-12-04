import type { Category, Material } from '../../shared/types';
import { availability } from '../domain/availability';
import { reservedText, reservedTitle } from '../domain/reservations';

/** Zustand des Materials; vorgemerktes Material bekommt zusätzlich „Vorgemerkt …“ (bleibt aber verfügbar). */
export function AvailabilityBadge({ material, reservation = true }: { material: Material; reservation?: boolean }) {
  const a = availability(material);
  const badge = <span className={`badge badge-${a.tone}`}>{a.label}</span>;
  if (!reservation || !material.reservation) return badge;
  return (
    <span className="badge-pair">
      {badge}
      <ReservedBadge material={material} />
    </span>
  );
}

export function ReservedBadge({ material }: { material: Material }) {
  if (!material.reservation) return null;
  return (
    <span className="badge badge-reserved" title={reservedTitle(material.reservation)}>
      {reservedText(material.reservation)}
    </span>
  );
}

export function CategoryBadge({ category }: { category: Category | undefined }) {
  if (!category) return null;
  return (
    <span className="cat-badge">
      <span className="dot" style={{ background: category.color }} />
      {category.name}
    </span>
  );
}

export function Empty({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
