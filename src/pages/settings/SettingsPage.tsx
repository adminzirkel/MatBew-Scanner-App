import { NavLink, Navigate, Route, Routes } from 'react-router';
import { Icon, type IconName } from '../../components/Icons';
import { PageHeader } from '../../components/Layout';
import type { DesktopState } from '../../lib/desktop';
import { useCan } from '../../lib/session';
import { AccountSettings } from './AccountSettings';
import { AuditLog } from './AuditLog';
import { BackupSettings } from './BackupSettings';
import { ConnectionSettings } from './ConnectionSettings';
import { GeneralSettings } from './GeneralSettings';
import { IssueSheetSettingsPage } from './IssueSheetSettings';
import { MasterDataSettings } from './MasterDataSettings';
import { ScannerSettings } from './ScannerSettings';
import { UsersSettings } from './UsersSettings';

interface Tab {
  path: string;
  label: string;
  icon: IconName;
  admin?: boolean;
}

const TABS: Tab[] = [
  { path: 'allgemein', label: 'Allgemein', icon: 'settings', admin: true },
  { path: 'stammdaten', label: 'Kategorien & Felder', icon: 'list', admin: true },
  { path: 'ausgabeliste', label: 'Ausgabeliste', icon: 'file', admin: true },
  { path: 'scanner', label: 'Scanner', icon: 'scan' },
  { path: 'benutzer', label: 'Benutzer', icon: 'users', admin: true },
  { path: 'sicherung', label: 'Datensicherung', icon: 'database', admin: true },
  { path: 'verbindung', label: 'Server & Netzwerk', icon: 'wifi' },
  { path: 'protokoll', label: 'Protokoll', icon: 'history', admin: true },
  { path: 'konto', label: 'Mein Konto', icon: 'user' },
];

export function SettingsPage({ desktop }: { desktop: DesktopState | null }) {
  const admin = useCan('admin');
  const tabs = TABS.filter((t) => admin || !t.admin);
  return (
    <div className="page">
      <PageHeader title="Einstellungen" subtitle={admin ? 'Organisation, Stammdaten, Benutzer, Datensicherung und Geräte.' : 'Scanner, Verbindung und eigenes Konto.'} />
      <div className="settings">
        <nav className="settings-nav">
          {tabs.map((t) => (
            <NavLink key={t.path} to={`/einstellungen/${t.path}`} className={({ isActive }) => `settings-link ${isActive ? 'active' : ''}`}>
              <Icon name={t.icon} size={17} />
              {t.label}
            </NavLink>
          ))}
        </nav>
        <div className="settings-body">
          <Routes>
            <Route index element={<Navigate to={admin ? 'allgemein' : 'scanner'} replace />} />
            {admin && <Route path="allgemein" element={<GeneralSettings desktop={desktop} />} />}
            {admin && <Route path="stammdaten" element={<MasterDataSettings />} />}
            {admin && <Route path="ausgabeliste" element={<IssueSheetSettingsPage />} />}
            <Route path="scanner" element={<ScannerSettings />} />
            {admin && <Route path="benutzer" element={<UsersSettings />} />}
            {admin && <Route path="sicherung" element={<BackupSettings desktop={desktop} />} />}
            <Route path="verbindung" element={<ConnectionSettings desktop={desktop} />} />
            {admin && <Route path="protokoll" element={<AuditLog />} />}
            <Route path="konto" element={<AccountSettings />} />
            <Route path="*" element={<Navigate to="/einstellungen" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
