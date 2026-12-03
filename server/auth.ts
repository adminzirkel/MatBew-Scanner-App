/**
 * Benutzer, Passwörter und Sitzungen.
 *
 * - Passwörter: scrypt (N=2^15, r=8, p=1) mit zufälligem Salz; nie im Klartext gespeichert.
 * - Nach 5 Fehlversuchen wird das Konto für einige Minuten gesperrt (steigend).
 * - Sitzungen: zufälliges Token (256 Bit); in der Datenbank liegt nur dessen SHA-256-Hash.
 *   Ohne Aktivität läuft eine Sitzung nach 12 Stunden ab.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Role, User } from '../shared/types';
import { nowIso, transaction, type DB } from './db';
import { ApiError, badRequest, conflict, notFound } from './validate';

const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64, maxmem: 128 * 1024 * 1024 };
export const MIN_PASSWORD_LENGTH = 8;
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED = 5;

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

function scryptAsync(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, SCRYPT.keylen, { N, r, p, maxmem: SCRYPT.maxmem }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64!, 'base64');
  const key = await scryptAsync(password, Buffer.from(saltB64!, 'base64'), Number(n), Number(r), Number(p));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function validatePassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw badRequest(`Das Passwort muss mindestens ${MIN_PASSWORD_LENGTH} Zeichen lang sein.`);
  }
  if (password.length > 200) throw badRequest('Das Passwort ist zu lang.');
  return password;
}

export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  active: number;
  must_change_password: number;
  failed_logins: number;
  locked_until: string | null;
  created_at: string;
  last_login_at: string | null;
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function userCount(db: DB): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export function listUsers(db: DB): User[] {
  return (db.prepare('SELECT * FROM users ORDER BY active DESC, display_name COLLATE NOCASE').all() as unknown as UserRow[]).map(toUser);
}

function getUserRow(db: DB, id: number): UserRow {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!row) throw notFound('Benutzer nicht gefunden.');
  return row;
}

export function validateUsername(value: unknown): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9._\-äöüÄÖÜß]{2,40}$/.test(s)) {
    throw badRequest('Benutzername: 2–40 Zeichen, nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich.');
  }
  return s;
}

export async function createUser(
  db: DB,
  input: { username: string; displayName: string; role: Role; password: string; mustChangePassword?: boolean },
): Promise<User> {
  const hash = await hashPassword(validatePassword(input.password));
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ?').get(input.username);
  if (exists) throw conflict('Diesen Benutzernamen gibt es bereits.');
  const result = db
    .prepare(
      `INSERT INTO users (username, display_name, role, password_hash, must_change_password, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(input.username, input.displayName, input.role, hash, input.mustChangePassword ? 1 : 0, nowIso());
  return toUser(getUserRow(db, Number(result.lastInsertRowid)));
}

function activeAdminCount(db: DB, exceptId?: number): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?`).get(exceptId ?? 0) as { n: number }
  ).n;
}

export function updateUser(db: DB, id: number, patch: { displayName?: string; role?: Role; active?: boolean }): User {
  const row = getUserRow(db, id);
  const role = patch.role ?? row.role;
  const active = patch.active ?? row.active === 1;
  if (row.role === 'admin' && row.active === 1 && (role !== 'admin' || !active) && activeAdminCount(db, id) === 0) {
    throw conflict('Es muss mindestens ein aktiver Administrator bleiben.');
  }
  transaction(db, () => {
    db.prepare('UPDATE users SET display_name = ?, role = ?, active = ? WHERE id = ?').run(
      patch.displayName ?? row.display_name,
      role,
      active ? 1 : 0,
      id,
    );
    if (!active || role !== row.role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  });
  return toUser(getUserRow(db, id));
}

export async function setPassword(db: DB, id: number, password: string, mustChange: boolean): Promise<void> {
  getUserRow(db, id);
  const hash = await hashPassword(validatePassword(password));
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').run(
    hash,
    mustChange ? 1 : 0,
    id,
  );
}

/** Alle Sitzungen eines Benutzers beenden (außer optional der aktuellen). */
export function endSessions(db: DB, userId: number, exceptToken?: string): void {
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, tokenHash(exceptToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export async function login(
  db: DB,
  username: string,
  password: string,
  client: string,
  now = new Date(),
): Promise<{ token: string; user: User }> {
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  const fail = () => new ApiError(401, 'Benutzername oder Passwort falsch.');
  if (!row) {
    // gleich lange Rechenzeit wie eine echte Prüfung – verrät nicht, ob es den Namen gibt
    await scryptAsync(password, randomBytes(16), SCRYPT.N, SCRYPT.r, SCRYPT.p);
    throw fail();
  }
  if (row.locked_until && Date.parse(row.locked_until) > now.getTime()) {
    const until = new Date(row.locked_until).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    throw new ApiError(429, `Zu viele Fehlversuche. Anmeldung ab ${until} Uhr wieder möglich.`);
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    const failed = row.failed_logins + 1;
    // ab dem 5. Fehlversuch: 5, 10, 20 … Minuten (höchstens 1 Stunde)
    const lockMinutes = failed >= MAX_FAILED ? Math.min(60, 5 * 2 ** (failed - MAX_FAILED)) : 0;
    db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(
      failed,
      lockMinutes ? new Date(now.getTime() + lockMinutes * 60_000).toISOString() : null,
      row.id,
    );
    throw fail();
  }
  if (row.active !== 1) throw new ApiError(403, 'Dieses Benutzerkonto ist deaktiviert.');
  const token = randomBytes(32).toString('base64url');
  const at = now.toISOString();
  transaction(db, () => {
    db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(at, row.id);
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, client) VALUES (?, ?, ?, ?, ?)').run(
      tokenHash(token),
      row.id,
      at,
      at,
      client.slice(0, 100),
    );
    // abgelaufene Sitzungen aufräumen
    db.prepare('DELETE FROM sessions WHERE last_seen_at < ?').run(new Date(now.getTime() - SESSION_IDLE_MS).toISOString());
  });
  return { token, user: toUser({ ...row, last_login_at: at, failed_logins: 0, locked_until: null }) };
}

/** Sitzung zu einem Token prüfen (und „zuletzt aktiv“ aktualisieren). */
export function authenticate(db: DB, token: string | undefined, now = new Date()): (SessionUser & { mustChangePassword: boolean }) | null {
  if (!token || token.length > 200) return null;
  const hash = tokenHash(token);
  const row = db
    .prepare(
      `SELECT s.last_seen_at, u.id, u.username, u.display_name, u.role, u.active, u.must_change_password
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .get(hash) as
    | { last_seen_at: string; id: number; username: string; display_name: string; role: Role; active: number; must_change_password: number }
    | undefined;
  if (!row || row.active !== 1) return null;
  if (now.getTime() - Date.parse(row.last_seen_at) > SESSION_IDLE_MS) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  // höchstens einmal pro Minute schreiben
  if (now.getTime() - Date.parse(row.last_seen_at) > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now.toISOString(), hash);
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    mustChangePassword: row.must_change_password === 1,
  };
}

export function logout(db: DB, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

export async function changeOwnPassword(db: DB, userId: number, oldPassword: string, newPassword: string, token: string): Promise<void> {
  const row = getUserRow(db, userId);
  if (!(await verifyPassword(oldPassword, row.password_hash))) throw new ApiError(403, 'Das bisherige Passwort ist falsch.');
  if (oldPassword === newPassword) throw badRequest('Das neue Passwort muss sich vom bisherigen unterscheiden.');
  await setPassword(db, userId, newPassword, false);
  endSessions(db, userId, token);
}
