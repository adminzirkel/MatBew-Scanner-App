/**
 * Zugriff auf die Daten: im Programm über die Programm-Brücke (IPC, Daten auf diesem Rechner),
 * im Browser (nur Entwicklung) per fetch auf /api des Entwicklungs-Datenservers.
 */
import { useCallback, useContext, useEffect, useRef, useState, createContext } from 'react';
import { getDesktop } from './desktop';

export interface ApiResponse {
  status: number;
  body: unknown;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'matbew-sitzung';
let token: string | null = readToken();
let onUnauthorized: (() => void) | null = null;
let onConnection: ((ok: boolean, message: string) => void) | null = null;
let onChanged: (() => void) | null = null;

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  return token;
}

export function setToken(next: string | null): void {
  token = next;
  try {
    if (next) sessionStorage.setItem(TOKEN_KEY, next);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignorieren
  }
}

export function setApiListeners(listeners: {
  unauthorized?: () => void;
  connection?: (ok: boolean, message: string) => void;
  /** Nach jeder erfolgreichen Änderung (POST/PUT/DELETE) – Listen laden dann neu. */
  changed?: () => void;
}): void {
  onUnauthorized = listeners.unauthorized ?? null;
  onConnection = listeners.connection ?? null;
  onChanged = listeners.changed ?? null;
}

async function transport(method: string, path: string, body: unknown): Promise<ApiResponse> {
  const desktop = getDesktop();
  if (desktop) return desktop.api(method, path, body ?? undefined, token);
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (err) {
    return { status: 0, body: { error: `Entwicklungs-Datenserver nicht erreichbar: ${(err as Error).message}` } };
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await transport(method, path, body);
  if (res.status === 0) {
    onConnection?.(false, (res.body as { error?: string })?.error ?? 'Daten nicht erreichbar.');
  } else {
    onConnection?.(true, '');
  }
  if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized?.();
  if (res.status !== 200) {
    const message = (res.body as { error?: string } | null)?.error ?? `Fehler ${res.status}`;
    throw new ApiError(res.status, message);
  }
  // Prüfungen (…/check) ändern nichts
  if (method !== 'GET' && !path.startsWith('/auth/') && !/\/check$/.test(path)) onChanged?.();
  return res.body as T;
}

export const apiGet = <T>(path: string) => api<T>('GET', path);
export const apiPost = <T>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});
export const apiPut = <T>(path: string, body?: unknown) => api<T>('PUT', path, body ?? {});
export const apiDelete = <T>(path: string) => api<T>('DELETE', path);

/** Fehlermeldung für die Anzeige. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// Änderungsstand: Listen laden neu, sobald etwas geändert wurde
// ---------------------------------------------------------------------------

export const RevisionContext = createContext(0);

export function useRevision(): number {
  return useContext(RevisionContext);
}

export interface ApiState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Daten laden (und automatisch neu laden, wenn sich der Pfad oder der Änderungsstand ändert). */
export function useApi<T>(path: string | null): ApiState<T> {
  const revision = useRevision();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [manual, setManual] = useState(0);
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!path) {
      setData(undefined);
      setLoading(false);
      return;
    }
    let cancelled = false;
    if (lastPath.current !== path) {
      setLoading(true);
      lastPath.current = path;
    }
    apiGet<T>(path)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, revision, manual]);

  const reload = useCallback(() => setManual((n) => n + 1), []);
  return { data, error, loading, reload };
}
