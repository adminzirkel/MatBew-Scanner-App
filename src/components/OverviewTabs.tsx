/**
 * Reiter der „Übersichten“: Ausgabelisten, Vormerkungen, Offen je Empfänger und Bewegungen stehen im
 * Menü unter einem Punkt und werden hier umgeschaltet.
 */
import { NavLink } from 'react-router';
import { Icon, type IconName } from './Icons';

const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/ausgaben', label: 'Ausgabelisten', icon: 'list' },
  { to: '/vormerkungen', label: 'Vormerkungen', icon: 'bookmark' },
  { to: '/empfaenger', label: 'Offen je Empfänger', icon: 'user' },
  { to: '/bewegungen', label: 'Bewegungen', icon: 'history' },
];

/** Pfade, bei denen der Menüpunkt „Übersichten“ markiert ist (auch Einzelansichten darunter). */
export const OVERVIEW_PATHS = TABS.map((t) => t.to);

export function OverviewTabs() {
  return (
    <nav className="page-tabs" aria-label="Übersichten">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} end className={({ isActive }) => `page-tab${isActive ? ' active' : ''}`}>
          <Icon name={t.icon} size={16} />
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
