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

/** Looked up on every request, so sign-out, a ban or a role change applies immediately. */
export async function readSession(c: Context): Promise<SessionUser | null> {
  const token = sentToken(c);
  if (!token) return null;
  const rs = await (await getDb()).execute({
    sql: `SELECT u.id, u.username, u.display_name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.expires_at > ? AND u.banned_at IS NULL`,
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

/** Password sign-up creates the owner's account and then closes for good, unless ALLOW_SIGNUP=true. */
export async function signupOpen(db: Client): Promise<boolean> {
  if (process.env.ALLOW_SIGNUP === 'true') return true;
  const rs = await db.execute(`SELECT EXISTS (SELECT 1 FROM users WHERE password_hash <> '') AS taken`);
  return Number(rs.rows[0]!.taken) === 0;
}

// ---------- password guessing ----------
// Every attempt is counted before its password is checked, in the database, so neither sending many at once
// nor reaching another server instance gets extra guesses. The tight limits belong to the guesser's own
// address; the one per account is loose, because anyone can use it up and that keeps its owner out too.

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

const pairKey = (c: Context, username: string) => `pair:${clientNetwork(c)}:${username.toLowerCase()}`;
const accountKey = (username: string) => `account:${username.toLowerCase()}`;

/** Call before checking a password. Returns 0, or the seconds this visitor has to wait. */
export async function loginWait(c: Context, username: string): Promise<number> {
  const db = await getDb();
  await db.execute({ sql: `DELETE FROM login_attempts WHERE resets_at <= ?`, args: [now()] });
  // In this order and stopping at the first refusal: a visitor who is already blocked can't use up the account's limit.
  return (
    (await countAttempt(db, `address:${clientNetwork(c)}`, 30, 15 * MINUTES)) ||
    (await countAttempt(db, pairKey(c, username), 5, 5 * MINUTES)) ||
    (await countAttempt(db, accountKey(username), 100, 60 * MINUTES))
  );
}

/** For the Hack Club callback, where each request makes us call their server. */
export async function callbackWait(c: Context): Promise<number> {
  return countAttempt(await getDb(), `callback:${clientNetwork(c)}`, 20, 10 * MINUTES);
}

/** After a correct password. The address count stays, or an attacker could reset it with an account of their own. */
export async function clearLoginAttempts(c: Context, username: string) {
  const db = await getDb();
  await db.execute({ sql: `DELETE FROM login_attempts WHERE key IN (?, ?)`, args: [pairKey(c, username), accountKey(username)] });
}
