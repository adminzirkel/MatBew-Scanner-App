/**
 * Angemeldeter Benutzer und Stammdaten (Kategorien, Lagerorte, Felder, Einstellungen, Etiketten).
 */
import { createContext, useContext } from 'react';
import { roleAllows, type Meta, type Role, type User } from '../../shared/types';

export interface SessionValue {
  user: User;
  meta: Meta;
  reloadMeta: () => Promise<void>;
  logout: () => void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const s = useContext(SessionContext);
  if (!s) throw new Error('Keine Sitzung');
  return s;
}

export function useCan(role: Role): boolean {
  return roleAllows(useSession().user.role, role);
}
