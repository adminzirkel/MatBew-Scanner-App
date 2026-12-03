import type { Category, Material } from '../../shared/types';
import { availability } from '../domain/availability';

export function AvailabilityBadge({ material }: { material: Material }) {
  const a = availability(material);
  return <span className={`badge badge-${a.tone}`}>{a.label}</span>;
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
