import { useCallback, useEffect, useRef, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router';
import type { Meta, User } from '../shared/types';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { ScannerProvider } from './hooks/useScanner';
import { apiGet, apiPost, getToken, RevisionContext, setApiListeners, setToken } from './lib/api';
import { getDesktop, type DesktopState } from './lib/desktop';
import { SessionContext, type SessionValue } from './lib/session';
import { DashboardPage } from './pages/DashboardPage';
import { IssueDetailPage } from './pages/IssueDetailPage';
import { IssuePage } from './pages/IssuePage';
import { IssuesPage } from './pages/IssuesPage';
import { LabelEditorPage } from './pages/LabelEditorPage';
import { LabelPrintPage } from './pages/LabelPrintPage';
import { LabelsPage } from './pages/LabelsPage';
import { LoginPage, ChangePasswordPage } from './pages/LoginPage';
import { MaterialDetailPage } from './pages/MaterialDetailPage';
import { MaterialFormPage } from './pages/MaterialFormPage';
import { MaterialsPage } from './pages/MaterialsPage';
import { MovementsPage } from './pages/MovementsPage';
import { PersonDetailPage, PersonsPage } from './pages/PersonsPage';
import { ReturnPage } from './pages/ReturnPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { SetupPage } from './pages/SetupPage';

interface Hello {
  app: string;
  version: string;
  serverName: string;
  needsSetup: boolean;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'mode' }
  | { kind: 'error'; message: string }
  | { kind: 'setup' }
  | { kind: 'login' }
  | { kind: 'password'; user: User }
  | { kind: 'ready'; user: User; meta: Meta };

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
        if (!state.mode) return setPhase({ kind: 'mode' });
        if (state.mode === 'server' && state.serverError) return setPhase({ kind: 'error', message: state.serverError });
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
    });
  }, []);

  // Änderungen auf dem Server erkennen (andere Arbeitsplätze) → Listen neu laden
  const ready = phase.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    let last = -1;
    let stopped = false;
    const tick = async () => {
      try {
        const { revision: r } = await apiGet<{ revision: number }>('/revision');
        if (!stopped && r !== last) {
          if (last !== -1) setRevision((n) => n + 1);
          last = r;
        }
      } catch {
        // Verbindungsfehler zeigt das Banner
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [ready]);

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
  if (phase.kind === 'mode' || phase.kind === 'setup') {
    return <SetupPage desktop={desktop} step={phase.kind === 'mode' ? 'mode' : 'admin'} onDone={() => void boot()} />;
  }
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
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void getDesktop()
                    ?.resetMode()
                    .then(() => boot())
                }
              >
                Verbindung neu einrichten
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (phase.kind === 'login') return <LoginPage hello={hello} desktop={desktop} onLoggedIn={() => void boot()} />;
  if (phase.kind === 'password') return <ChangePasswordPage user={phase.user} onDone={() => void boot()} onCancel={logout} />;

  const session: SessionValue = { user: phase.user, meta: phase.meta, reloadMeta, logout };
  const serverName = desktop?.mode === 'client' ? desktop.client?.serverName ?? null : null;

  return (
    <SessionContext.Provider value={session}>
      <RevisionContext.Provider value={revision}>
        <HashRouter>
          <Layout connection={{ serverName, offline }}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/ausgabe" element={<IssuePage />} />
              <Route path="/ruecknahme" element={<ReturnPage />} />
              <Route path="/ausgaben" element={<IssuesPage />} />
              <Route path="/ausgaben/:id" element={<IssueDetailPage />} />
              <Route path="/bewegungen" element={<MovementsPage />} />
              <Route path="/material" element={<MaterialsPage />} />
              <Route path="/material/neu" element={<MaterialFormPage />} />
              <Route path="/material/:id" element={<MaterialDetailPage />} />
              <Route path="/material/:id/bearbeiten" element={<MaterialFormPage />} />
              <Route path="/personen" element={<PersonsPage />} />
              <Route path="/personen/:id" element={<PersonDetailPage />} />
              <Route path="/etiketten" element={<LabelsPage />} />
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
