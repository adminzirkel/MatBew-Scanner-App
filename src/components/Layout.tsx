import { materialIdent } from '../../shared/materialInfo';
import { useState, type FormEvent, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { ROLE_LABELS, type ScanLookup } from '../../shared/types';
import { apiGet, errorText } from '../lib/api';
import { useCan, useSession } from '../lib/session';
import { beep, useScanHandler, useScanner } from '../hooks/useScanner';
import { CameraPanel } from './CameraPanel';
import { Icon, type IconName } from './Icons';
import { Modal } from './Modal';
import { CalendarPill, DuePill, ReservationPill, StatusPill, useStatusIssues } from './StatusIssues';
import { useToast } from './Toast';
import { toggleTheme, useTheme } from '../lib/theme';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  staff?: boolean;
  end?: boolean;
}

const NAV: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: '/', label: 'Übersicht', icon: 'dashboard', end: true },
      { to: '/kalender', label: 'Kalender', icon: 'calendar' },
    ],
  },
  {
    title: 'Ausgabe',
    items: [
      { to: '/ausgabe', label: 'Material ausgeben', icon: 'issue', staff: true },
      { to: '/leihe', label: 'Material verleihen', icon: 'loan', staff: true },
      { to: '/vormerkungen', label: 'Vormerkungen', icon: 'bookmark' },
      { to: '/ruecknahme', label: 'Rücknahme', icon: 'return', staff: true },
      { to: '/ausgaben', label: 'Ausgabelisten', icon: 'list' },
      { to: '/empfaenger', label: 'Offen je Empfänger', icon: 'user' },
      { to: '/bewegungen', label: 'Bewegungen', icon: 'history' },
    ],
  },
  {
    title: 'Bestand',
    items: [
      { to: '/material', label: 'Material', icon: 'box' },
      { to: '/pruefungen', label: 'Prüfungen', icon: 'inspect' },
      { to: '/werkstatt', label: 'Werkstatt', icon: 'wrench' },
      { to: '/etiketten', label: 'Etiketten', icon: 'tag' },
      { to: '/inventur', label: 'Inventur', icon: 'clipboard' },
    ],
  },
  { items: [{ to: '/einstellungen', label: 'Einstellungen', icon: 'settings' }] },
];

/** Gescannten oder eingegebenen Text nachschlagen und passend weiterleiten. */
export function useScanLookup() {
  const navigate = useNavigate();
  const toast = useToast();
  const { settings } = useScanner();
  return async (raw: string, opts: { fallbackSearch?: boolean } = {}) => {
    try {
      const result = await apiGet<ScanLookup>(`/scan?code=${encodeURIComponent(raw)}`);
      if (result.kind === 'material') {
        if (settings.beep) beep('ok');
        if (result.via === 'old-code') toast(`Alter QR-Code – das Etikett von ${materialIdent(result.material)} wurde ersetzt.`, 'warn');
        navigate(`/material/${result.material.id}`);
      } else if (opts.fallbackSearch) {
        navigate(`/material?suche=${encodeURIComponent(raw)}`);
      } else {
        if (settings.beep) beep('error');
        toast(`Unbekannter Code: ${raw}`, 'error');
      }
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
}

function ScannerIndicator() {
  const { settings, serialState, lastScan } = useScanner();
  const recent = lastScan && Date.now() - lastScan.at < 4000;
  let text = 'Scanner bereit';
  let tone = 'ok';
  if (!settings.keyboard && !settings.serial) {
    text = 'Scanner aus';
    tone = 'muted';
  } else if (settings.serial && serialState !== 'connected') {
    text = serialState === 'connecting' ? 'Scanner verbindet …' : 'Scanner (COM) getrennt';
    tone = 'warn';
  }
  return (
    <NavLink to="/einstellungen/scanner" className={`scanner-pill tone-${recent ? 'flash' : tone}`} title="Scanner-Einstellungen">
      <Icon name="scan" size={16} />
      <span>{recent ? 'Gescannt' : text}</span>
    </NavLink>
  );
}

export function Layout({ children, offline }: { children: ReactNode; offline: string | null }) {
  const { user, meta, logout } = useSession();
  const staff = useCan('staff');
  const lookup = useScanLookup();
  const [search, setSearch] = useState('');
  const { portChoice, choosePort, cameraOpen, setCameraOpen } = useScanner();
  const theme = useTheme();
  const { due, calendar, reservations } = useStatusIssues();
  const dueTotal = due.soon + due.overdue;
  const reservationsNow = reservations.overdue.length + reservations.today.length;

  useScanHandler((scan) => void lookup(scan.raw));

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = search.trim();
    if (!q) return;
    setSearch('');
    void lookup(q, { fallbackSearch: true });
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Icon name="box" size={22} />
          </div>
          <div className="brand-text">
            <strong>MatBew</strong>
            <span>{meta.settings.orgName || 'Materialverwaltung'}</span>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((group, i) => {
            const items = group.items.filter((it) => !it.staff || staff);
            if (!items.length) return null;
            return (
              <div key={i} className="nav-group">
                {group.title && <div className="nav-title">{group.title}</div>}
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} end={it.end} className="nav-link">
                    <Icon name={it.icon} />
                    <span>{it.label}</span>
                    {it.to === '/kalender' && calendar.today.length > 0 && (
                      <span className="nav-badge info" title="Termine heute">
                        {calendar.today.length}
                      </span>
                    )}
                    {it.to === '/vormerkungen' && reservationsNow > 0 && (
                      <span className={`nav-badge ${reservations.overdue.length ? 'warn' : 'info'}`} title="Vormerkungen heute auszugeben">
                        {reservationsNow}
                      </span>
                    )}
                    {it.to === '/ausgaben' && dueTotal > 0 && (
                      <span className={`nav-badge ${due.overdue ? 'danger' : ''}`} title="Fristen laufen ab">
                        {dueTotal}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <div className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</div>
            <div className="user-text">
              <strong>{user.displayName}</strong>
              <span>{ROLE_LABELS[user.role].split(' (')[0]}</span>
            </div>
          </div>
          <div className="sidebar-actions">
            <button type="button" className="icon-btn" onClick={toggleTheme} title={theme === 'dark' ? 'Helles Layout' : 'Dunkles Layout'}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
            <button type="button" className="icon-btn" onClick={logout} title="Abmelden">
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-col">
        <header className="topbar">
          <form className="global-search" onSubmit={onSearch}>
            <Icon name="search" />
            <input
              type="search"
              placeholder="Material suchen oder Code scannen / eingeben …"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-scan="global"
              aria-label="Suchen"
            />
          </form>
          <div className="topbar-right">
            <ReservationPill reservations={reservations} />
            <CalendarPill calendar={calendar} />
            <DuePill due={due} />
            <StatusPill />
            <ScannerIndicator />
            <button
              type="button"
              className={`icon-btn camera-btn ${cameraOpen ? 'active' : ''}`}
              onClick={() => setCameraOpen(!cameraOpen)}
              title={cameraOpen ? 'Kamera schließen' : 'Mit der Webcam scannen'}
              aria-label={cameraOpen ? 'Kamera schließen' : 'Mit Kamera scannen'}
              aria-pressed={cameraOpen}
            >
              <Icon name="camera" />
            </button>
          </div>
        </header>
        {offline && <div className="offline-banner">{offline}</div>}
        <main className="content">{children}</main>
      </div>
      {cameraOpen && <CameraPanel />}
      {portChoice && (
        <Modal title="Seriellen Scanner auswählen" onClose={() => choosePort(null)}>
          {portChoice.length === 0 ? (
            <p>Keine seriellen Anschlüsse gefunden. Ist der Scanner eingeschaltet bzw. per Bluetooth gekoppelt?</p>
          ) : (
            <div className="choice-list">
              {portChoice.map((p) => (
                <button key={p.portId} type="button" className="choice" onClick={() => choosePort(p.portId)}>
                  <Icon name="scan" />
                  <span>
                    <strong>{p.displayName || p.portName}</strong>
                    <small>{p.portName}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        {back}
        <h1>{title}</h1>
        {subtitle && <p className="subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
