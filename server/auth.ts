import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Client } from '@libsql/client';
import type { Context, Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Role } from '../shared/model.js';
import { getDb } from './db.js';
import { findUser, hasRole } from './users.js';

const COOKIE = 'ns_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export interface SessionUser {
  id: number;
  username: string;
  name: string;
  role: Role;
}

let secretCache: string | undefined;

/** SESSION_SECRET if set; otherwise a random secret generated once and kept in the database. */
async function secret(db: Client): Promise<string> {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (secretCache) return secretCache;
  await db.execute({
    sql: `INSERT OR IGNORE INTO meta (key, value) VALUES ('session_secret', ?)`,
    args: [randomBytes(32).toString('base64url')],
  });
  const rs = await db.execute(`SELECT value FROM meta WHERE key = 'session_secret'`);
  return (secretCache = String(rs.rows[0]!.value));
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (data: string, key: string) => createHmac('sha256', key).update(data).digest('base64url');

/** A signed session token. The web app keeps it in an httpOnly cookie; the Android app sends it as a Bearer token. */
export async function issueToken(user: SessionUser): Promise<string> {
  const db = await getDb();
  const payload = b64(JSON.stringify({ uid: user.id, u: user.username, exp: Math.floor(Date.now() / 1000) + MAX_AGE }));
  return `${payload}.${sign(payload, await secret(db))}`;
}

/** Vercel always serves over HTTPS, whatever address the function itself sees. */
export const isHttps = (c: Context) => !!process.env.VERCEL || new URL(c.req.url).protocol === 'https:';

export async function startSession(c: Context, user: SessionUser) {
  setCookie(c, COOKIE, await issueToken(user), {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: MAX_AGE,
  });
}

export function endSession(c: Context) {
  deleteCookie(c, COOKIE, { path: '/' });
}

export async function readSession(c: Context): Promise<SessionUser | null> {
  const bearer = c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const raw = bearer ?? getCookie(c, COOKIE);
  if (!raw) return null;
  const [payload, mac] = raw.split('.');
  if (!payload || !mac) return null;
  const db = await getDb();
  const expected = Buffer.from(sign(payload, await secret(db)));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null;
    // Looked up on every request, so a ban or role change applies immediately to sessions already open.
    const user = await findUser(db, Number(data.uid));
    return user && !user.banned ? { id: user.id, username: user.username, name: user.name, role: user.role } : null;
  } catch {
    return null;
  }
}

/** Middleware: signed in, not banned, and at least this role. */
export const requireRole = (min: Role) => async (c: Context, next: Next) => {
  const user = await readSession(c);
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  if (!hasRole(user.role, min)) {
    const error = user.role === 'pending' ? 'Your account is waiting for an admin to approve it' : "You don't have permission to do that";
    return c.json({ error }, 403);
  }
  c.set('user', user);
  await next();
};

/** Password sign-up creates the owner's account and then closes for good, unless ALLOW_SIGNUP=true. */
export async function signupOpen(db: Client): Promise<boolean> {
  if (process.env.ALLOW_SIGNUP === 'true') return true;
  const rs = await db.execute(`SELECT EXISTS (SELECT 1 FROM users WHERE password_hash <> '') AS taken`);
  return Number(rs.rows[0]!.taken) === 0;
}

// Slow down password guessing: per-username failure counter, in memory (per server instance).
const failures = new Map<string, { n: number; until: number }>();
export function loginBlockedFor(username: string): number {
  const f = failures.get(username.toLowerCase());
  return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}
export function recordLoginFailure(username: string) {
  const k = username.toLowerCase();
  const f = failures.get(k) ?? { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) f.until = Date.now() + Math.min(2 ** (f.n - 5), 300) * 1000;
  failures.set(k, f);
}
export function clearLoginFailures(username: string) {
  failures.delete(username.toLowerCase());
}
