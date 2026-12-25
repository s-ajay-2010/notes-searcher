import { createHash, randomBytes } from 'node:crypto';
import type { Client } from '@libsql/client';
import type { Context, Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Role } from '../shared/model.js';
import { getDb } from './db.js';
import { hasRole, toRole } from './users.js';

const COOKIE = 'ns_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days
const now = () => Math.floor(Date.now() / 1000);

export interface SessionUser {
  id: number;
  username: string;
  name: string;
  role: Role;
}

// ---------- sessions ----------
// A session is a random token with a row in the database, so signing out or a ban really ends it. Only the
// token's hash is stored: someone who could read the table still couldn't sign in with it.

const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/** Starts a session. The web app keeps the token in an httpOnly cookie; the Android app sends it as a Bearer token. */
export async function issueToken(user: SessionUser): Promise<string> {
  const db = await getDb();
  const token = randomBytes(32).toString('base64url');
  await db.batch(
    [
      { sql: `DELETE FROM sessions WHERE expires_at <= ?`, args: [now()] },
      { sql: `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`, args: [hashToken(token), user.id, now() + MAX_AGE] },
    ],
    'write',
  );
  return token;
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

const sentToken = (c: Context) => c.req.header('authorization')?.match(/^Bearer (.+)$/)?.[1] ?? getCookie(c, COOKIE);

export async function endSession(c: Context) {
  const token = sentToken(c);
  if (token) await (await getDb()).execute({ sql: `DELETE FROM sessions WHERE token_hash = ?`, args: [hashToken(token)] });
  deleteCookie(c, COOKIE, { path: '/' });
}

/**
 * Looked up on every request, so sign-out, a ban or a role change applies immediately. Accounts from when the
 * site had passwords (no Hack Club id) no longer count.
 */
export async function readSession(c: Context): Promise<SessionUser | null> {
  const token = sentToken(c);
  if (!token) return null;
  const rs = await (await getDb()).execute({
    sql: `SELECT u.id, u.username, u.display_name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.expires_at > ? AND u.banned_at IS NULL AND u.hackclub_id IS NOT NULL`,
    args: [hashToken(token), now()],
  });
  const row = rs.rows[0];
  if (!row) return null;
  return { id: Number(row.id), username: String(row.username), name: String(row.display_name || row.username), role: toRole(row.role) };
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

// ---------- request limits ----------

const MINUTES = 60;

/** The visitor's network. Only Vercel's own header is trusted: it overwrites whatever the client sends. */
function clientNetwork(c: Context): string {
  const ip = (process.env.VERCEL && c.req.header('x-real-ip')) || 'local';
  if (!ip.includes(':')) return ip;
  // One IPv6 customer holds a whole /64, so count that as one address.
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail?.split(':').filter(Boolean) ?? [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).join(':');
}

/** Counts one attempt; returns the seconds to wait if the limit was already used up. */
async function countAttempt(db: Client, key: string, limit: number, window: number): Promise<number> {
  const t = now();
  const rs = await db.execute({
    sql: `INSERT INTO login_attempts (key, n, resets_at) VALUES (?, 1, ?)
          ON CONFLICT(key) DO UPDATE SET
            n = CASE WHEN resets_at <= ? THEN 1 ELSE n + 1 END,
            resets_at = CASE WHEN resets_at <= ? THEN excluded.resets_at ELSE resets_at END
          RETURNING n, resets_at`,
    args: [key, t + window, t, t],
  });
  const row = rs.rows[0]!;
  return Number(row.n) > limit ? Math.max(1, Number(row.resets_at) - t) : 0;
}

/**
 * Limits the anonymous requests that finish a sign-in: each one makes us call Hack Club or look up a code.
 * Counted in the database, so sending many at once or reaching another server instance gains nothing.
 */
export async function signInWait(c: Context): Promise<number> {
  const db = await getDb();
  await db.execute({ sql: `DELETE FROM login_attempts WHERE resets_at <= ?`, args: [now()] });
  return countAttempt(db, `signin:${clientNetwork(c)}`, 20, 10 * MINUTES);
}

// ---------- signing in the Android app ----------
// The app opens the browser with a challenge (the SHA-256 of a secret it keeps). After Hack Club, the browser
// hands the app a one-time code, which is only worth a session together with that secret. Another app that
// catches the code can't use it.

export const APP_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export async function issueAppCode(userId: number, challenge: string): Promise<string> {
  const db = await getDb();
  const code = randomBytes(32).toString('base64url');
  await db.batch(
    [
      { sql: `DELETE FROM app_codes WHERE expires_at <= ?`, args: [now()] },
      { sql: `INSERT INTO app_codes (code_hash, challenge, user_id, expires_at) VALUES (?, ?, ?, ?)`, args: [hashToken(code), challenge, userId, now() + 5 * MINUTES] },
    ],
    'write',
  );
  return code;
}

/** Uses up the code whether or not the secret is right; returns the user id when it is. */
export async function redeemAppCode(code: string, verifier: string): Promise<number | null> {
  const rs = await (await getDb()).execute({
    sql: `DELETE FROM app_codes WHERE code_hash = ? RETURNING challenge, user_id, expires_at`,
    args: [hashToken(code)],
  });
  const row = rs.rows[0];
  return row && Number(row.expires_at) > now() && row.challenge === hashToken(verifier) ? Number(row.user_id) : null;
}
