/** Helles/dunkles Layout (Standard: nach Systemeinstellung), je Rechner gespeichert. */
import { useSyncExternalStore } from 'react';

const KEY = 'matbew-layout';
const listeners = new Set<() => void>();

function stored(): 'light' | 'dark' | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function currentTheme(): 'light' | 'dark' {
  return stored() ?? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

export function applyTheme(): void {
  const s = stored();
  if (s) document.documentElement.dataset.theme = s;
  else delete document.documentElement.dataset.theme;
}

export function toggleTheme(): void {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // ignorieren
  }
  applyTheme();
  listeners.forEach((l) => l());
}

export function useTheme(): 'light' | 'dark' {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    currentTheme,
  );
}
