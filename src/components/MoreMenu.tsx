/**
 * Knopf „Weitere“ mit aufklappender Liste seltener Aktionen (z. B. auf der Materialseite).
 * Schließt bei Klick daneben, Escape oder nach Auswahl.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from './Icons';

export interface MenuAction {
  label: string;
  icon: IconName;
  /** Ziel eines Links … */
  to?: string;
  /** … oder Aktion eines Knopfs */
  onClick?: () => void;
  title?: string;
  danger?: boolean;
}

export function MoreMenu({ actions, label = 'Weitere' }: { actions: (MenuAction | false | null | undefined)[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shown = actions.filter((a): a is MenuAction => Boolean(a));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!shown.length) return null;
  return (
    <div className="more-menu" ref={box}>
      <button type="button" className="btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">
        <Icon name="more" /> {label}
      </button>
      {open && (
        <div className="more-panel" role="menu" aria-label={label}>
          {shown.map((a) => {
            const cls = `more-item${a.danger ? ' danger' : ''}`;
            const body = (
              <>
                <Icon name={a.icon} size={16} /> {a.label}
              </>
            );
            return a.to ? (
              <Link key={a.label} to={a.to} className={cls} role="menuitem" title={a.title} onClick={() => setOpen(false)}>
                {body}
              </Link>
            ) : (
              <button
                key={a.label}
                type="button"
                className={cls}
                role="menuitem"
                title={a.title}
                onClick={() => {
                  setOpen(false);
                  a.onClick?.();
                }}
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
