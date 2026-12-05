import { useCallback, useEffect, useRef, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import type { Meta, User } from '../shared/types';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { ScannerProvider } from './hooks/useScanner';
import { apiGet, apiPost, getToken, RevisionContext, setApiListeners, setToken } from './lib/api';
import { getDesktop, type DesktopState } from './lib/desktop';
import { SessionContext, type SessionValue } from './lib/session';
import { CalendarPage } from './pages/CalendarPage';
import { DashboardPage } from './pages/DashboardPage';
import { IssueDetailPage } from './pages/IssueDetailPage';
import { IssuePage } from './pages/IssuePage';
import { ReservationDetailPage, ReservationsPage } from './pages/ReservationsPage';
import { IssuesPage } from './pages/IssuesPage';
import { ImportPage } from './pages/ImportPage';
import { InspectionsPage } from './pages/InspectionsPage';
import { LabelEditorPage } from './pages/LabelEditorPage';
import { LabelPrintPage } from './pages/LabelPrintPage';
import { LoginPage, ChangePasswordPage } from './pages/LoginPage';
import { MaterialDetailPage } from './pages/MaterialDetailPage';
import { MaterialFormPage } from './pages/MaterialFormPage';
import { MaterialsPage } from './pages/MaterialsPage';
import { MovementsPage } from './pages/MovementsPage';
import { RecipientsPage } from './pages/RecipientsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { StocktakePage } from './pages/StocktakePage';
import { StocktakesPage } from './pages/StocktakesPage';
import { WorkshopOrderPage, WorkshopPage } from './pages/WorkshopPage';
import { WorkshopScanPage } from './pages/WorkshopScanPages';

interface Hello {
  app: string;
  version: string;
  needsSetup: boolean;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'setup' }
  | { kind: 'login' }
  | { kind: 'password'; user: User }
  | { kind: 'ready'; user: User; meta: Meta };

/** Frühere Adressen (z. B. „#/ruecknahme?suche=…“) auf die neue Seite umleiten, Parameter bleiben. */
function RedirectKeepingQuery({ to, add, rename }: { to: string; add?: string; rename?: [from: string, to: string] }) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (rename && params.has(rename[0])) {
    params.set(rename[1], params.get(rename[0]) ?? '');
    params.delete(rename[0]);
  }
  if (add) for (const [k, v] of new URLSearchParams(add)) params.set(k, v);
  const query = params.toString();
  return <Navigate to={`${to}${query ? `?${query}` : ''}`} replace />;
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [desktop, setDesktop] = useState<DesktopState | null>(null);
  const [hello, setHello] = useState<Hello | null>(null);
  const [revision, setRevision] = useState(0);
  const [offline, setOffline] = useState<string | null>(null);

  const boot = useCallback(async () => {
    const d = getDesktop();
    try {
      if (d) {
        const state = await d.state();
        setDesktop(state);
        if (state.error) return setPhase({ kind: 'error', message: `Die Datenbank in ${state.dataDir} konnte nicht geöffnet werden: ${state.error}` });
      }
      const h = await apiGet<Hello>('/hello');
      setHello(h);
      if (h.needsSetup) return setPhase({ kind: 'setup' });
      if (!getToken()) return setPhase({ kind: 'login' });
      const { user } = await apiGet<{ user: User }>('/auth/me');
      if (user.mustChangePassword) return setPhase({ kind: 'password', user });
      const meta = await apiGet<Meta>('/meta');
      setPhase({ kind: 'ready', user, meta });
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401) {
        setToken(null);
        return setPhase({ kind: 'login' });
      }
      setPhase({ kind: 'error', message: (err as Error).message });
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  const logout = useCallback(() => {
    void apiPost('/auth/logout').catch(() => undefined);
    setToken(null);
    setPhase({ kind: 'login' });
  }, []);

  useEffect(() => {
    setApiListeners({
      unauthorized: () => {
        setToken(null);
        setPhase({ kind: 'login' });
      },
      connection: (ok, message) => setOffline(ok ? null : message),
      // Nach jeder Änderung Listen und Stammdaten neu laden
      changed: () => setRevision((n) => n + 1),
    });
  }, []);

  const ready = phase.kind === 'ready';

  const reloadMeta = useCallback(async () => {
    const meta = await apiGet<Meta>('/meta');
    setPhase((p) => (p.kind === 'ready' ? { ...p, meta } : p));
  }, []);

  // Stammdaten mit dem Änderungsstand aktuell halten
  useEffect(() => {
    if (ready && revision > 0) void reloadMeta().catch(() => undefined);
  }, [ready, revision, reloadMeta]);

  // Automatisch abmelden nach Inaktivität
  const autoLogout = phase.kind === 'ready' ? phase.meta.settings.autoLogoutMinutes : 0;
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (!ready || !autoLogout) return;
    const mark = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'keydown', 'wheel', 'matbew-activity'];
    events.forEach((e) => window.addEventListener(e, mark, true));
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current > autoLogout * 60_000) logout();
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark, true));
      clearInterval(timer);
    };
  }, [ready, autoLogout, logout]);

  if (phase.kind === 'loading') return <div className="boot">MatBew wird gestartet …</div>;
  if (phase.kind === 'setup') return <SetupPage desktop={desktop} onDone={() => void boot()} />;
  if (phase.kind === 'error') {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1>MatBew kann nicht starten</h1>
          <p className="error-box">{phase.message}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => void boot()}>
              Erneut versuchen
            </button>
            {desktop && (
              <button type="button" className="btn" onClick={() => void getDesktop()?.openDataFolder()}>
                Datenordner öffnen
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (phase.kind === 'login') return <LoginPage version={hello?.version ?? ''} onLoggedIn={() => void boot()} />;
  if (phase.kind === 'password') return <ChangePasswordPage user={phase.user} onDone={() => void boot()} onCancel={logout} />;

  const session: SessionValue = { user: phase.user, meta: phase.meta, reloadMeta, logout };

  return (
    <SessionContext.Provider value={session}>
      <RevisionContext.Provider value={revision}>
        <HashRouter>
          <Layout offline={offline}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/kalender" element={<CalendarPage />} />
              <Route path="/ausgabe" element={<IssuePage />} />
              <Route path="/leihe" element={<RedirectKeepingQuery to="/ausgabe" add="leihe=1" />} />
              <Route path="/vormerkungen" element={<ReservationsPage />} />
              <Route path="/vormerkungen/:id" element={<ReservationDetailPage />} />
              <Route path="/ruecknahme" element={<RedirectKeepingQuery to="/ausgabe" />} />
              <Route path="/ausgaben" element={<IssuesPage />} />
              <Route path="/ausgaben/:id" element={<IssueDetailPage />} />
              <Route path="/empfaenger" element={<RecipientsPage />} />
              <Route path="/bewegungen" element={<MovementsPage />} />
              <Route path="/material" element={<MaterialsPage />} />
              <Route path="/material/neu" element={<MaterialFormPage />} />
              <Route path="/material/import" element={<ImportPage kind="materials" />} />
              <Route path="/material/:id" element={<MaterialDetailPage />} />
              <Route path="/material/:id/bearbeiten" element={<MaterialFormPage />} />
              <Route path="/pruefungen" element={<InspectionsPage />} />
              <Route path="/werkstatt" element={<WorkshopPage />} />
              <Route path="/werkstatt/erfassen" element={<WorkshopScanPage />} />
              <Route path="/werkstatt/abgabe" element={<RedirectKeepingQuery to="/werkstatt/erfassen" />} />
              <Route path="/werkstatt/rueckkehr" element={<RedirectKeepingQuery to="/werkstatt/erfassen" rename={['auftrag', 'rueckkehr']} />} />
              <Route path="/werkstatt/:id" element={<WorkshopOrderPage />} />
              <Route path="/inventur" element={<StocktakesPage />} />
              <Route path="/inventur/:id" element={<StocktakePage />} />
              <Route path="/etiketten" element={<Navigate to="/einstellungen/etiketten" replace />} />
              <Route path="/etiketten/drucken" element={<LabelPrintPage />} />
              <Route path="/etiketten/layout/:id" element={<LabelEditorPage />} />
              <Route path="/einstellungen/*" element={<SettingsPage desktop={desktop} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
        </HashRouter>
      </RevisionContext.Provider>
    </SessionContext.Provider>
  );
}

export function Root() {
  return (
    <ToastProvider>
      <ScannerProvider>
        <App />
      </ScannerProvider>
    </ToastProvider>
  );
}
