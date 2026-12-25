import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { bookInputSchema, importSchema, ROLES, type ImportResult } from '../shared/types.js';
import {
  APP_CHALLENGE, endSession, isHttps, issueAppCode, issueToken, readSession, redeemAppCode, requireRole, signInWait,
  startSession, type SessionUser,
} from './auth.js';
import { bookKey, deleteBookStatements, loadBooks, updateBookStatements, upsertBookStatements } from './books.js';
import { DatabaseNotConfigured, getDb } from './db.js';
import { authorizeUrl, exchangeCode, hackclubConfig, newFlow, sameSecret } from './hackclub.js';
import { search } from './search.js';
import { changeUser, findUser, listUsers, upsertHackClubUser } from './users.js';

type Env = { Variables: { user: SessionUser } };

export const app = new Hono<Env>().basePath('/api');

app.use(secureHeaders());
// Answers depend on who is asking: nothing in between may keep a copy.
app.use(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});
app.use(bodyLimit({ maxSize: 5 * 1024 * 1024, onError: (c) => c.json({ error: 'Request too large (max 5 MB)' }, 413) }));

// Writes must be JSON. Cross-site HTML forms can't send that content type, and the session cookie is
// SameSite=Lax, so another site can't make the browser write on the user's behalf.
app.use(async (c, next) => {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !c.req.path.endsWith('/auth/logout');
  if (write && !c.req.header('content-type')?.startsWith('application/json')) {
    return c.json({ error: 'Content-Type must be application/json' }, 415);
  }
  await next();
});

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  if (err instanceof z.ZodError) return c.json({ error: formatZod(err) }, 400);
  if (err instanceof DatabaseNotConfigured) return c.json({ error: err.message }, 503);
  console.error(err);
  return c.json({ error: 'Server error' }, 500);
});

function formatZod(err: z.ZodError): string {
  return err.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

async function body(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'Body must be valid JSON' });
  }
}

// ---------- auth ----------

app.get('/auth/me', async (c) => {
  return c.json({
    user: await readSession(c),
    hackclub: hackclubConfig() !== null,
  });
});

app.post('/auth/logout', async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

// ---------- Sign in with Hack Club ----------

const FLOW_COOKIE = 'ns_hackclub';
const FLOW_PATH = '/api/auth/hackclub';

/** The address registered with Hack Club. APP_URL is needed wherever the server can't tell its public address. */
function callbackUrl(requestUrl: string): string {
  const production = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base = process.env.APP_URL || (production ? `https://${production}` : new URL(requestUrl).origin);
  return new URL(`${FLOW_PATH}/callback`, base).href;
}

/** `?app=<challenge>` when the Android app opened the browser. */
app.get('/auth/hackclub', (c) => {
  const cfg = hackclubConfig();
  if (!cfg) return c.redirect('/?auth_error=unavailable');
  const challenge = c.req.query('app') ?? '';
  if (challenge && !APP_CHALLENGE.test(challenge)) return c.redirect('/?auth_error=failed');
  const flow = newFlow();
  setCookie(c, FLOW_COOKIE, `${flow.state}.${flow.nonce}.${challenge}`, {
    httpOnly: true, secure: isHttps(c), sameSite: 'Lax', path: FLOW_PATH, maxAge: 600,
  });
  return c.redirect(authorizeUrl(cfg, callbackUrl(c.req.url), flow));
});

/** Problems end on our own page; `auth_error` is one of a few fixed codes the UI explains. */
app.get('/auth/hackclub/callback', async (c) => {
  const cfg = hackclubConfig();
  if (!cfg) return c.redirect('/?auth_error=unavailable');
  const [state, nonce, challenge] = (getCookie(c, FLOW_COOKIE) ?? '').split('.');
  deleteCookie(c, FLOW_COOKIE, { path: FLOW_PATH });
  if (!state || !nonce || !sameSecret(c.req.query('state') ?? '', state)) return c.redirect('/?auth_error=expired');
  const code = c.req.query('code');
  if (!code) return c.redirect('/?auth_error=denied');
  if (await signInWait(c)) return c.redirect('/?auth_error=busy');

  let identity;
  try {
    identity = await exchangeCode(cfg, callbackUrl(c.req.url), code, nonce);
  } catch (err) {
    console.error('[hackclub] sign-in failed:', err instanceof Error ? err.message : err);
    return c.redirect('/?auth_error=failed');
  }
  const user = await upsertHackClubUser(await getDb(), identity);
  if (user.banned) return c.redirect('/?auth_error=banned');
  if (challenge && APP_CHALLENGE.test(challenge)) return c.html(backToApp(await issueAppCode(user.id, challenge)));
  await startSession(c, user);
  return c.redirect('/');
});

/** Browsers may refuse to open an app without a tap, so there is a button as well. `code` is only [A-Za-z0-9_-]. */
const backToApp = (code: string) => {
  const url = `notessearcher://signin?code=${code}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark"><meta http-equiv="refresh" content="0;url=${url}"><title>Notes Searcher</title></head>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;text-align:center">
<div><h1>You're signed in</h1><p><a href="${url}">Open the Notes Searcher app</a></p></div></body></html>`;
};

/** The Android app trades its one-time code for a session. */
app.post('/auth/app', async (c) => {
  const { code, verifier } = z.object({ code: z.string().max(100), verifier: z.string().max(200) }).parse(await body(c));
  if (await signInWait(c)) return c.json({ error: 'Too many sign-in attempts. Please wait a few minutes.' }, 429);
  const id = await redeemAppCode(code, verifier);
  const user = id === null ? null : await findUser(await getDb(), id);
  if (!user || user.banned) return c.json({ error: 'That sign-in expired. Please try again.' }, 401);
  return c.json({ user: { id: user.id, username: user.username, name: user.name, role: user.role }, token: await issueToken(user) });
});

// ---------- permissions: everything below needs an account with the right role ----------

for (const path of ['/books', '/books/*', '/search', '/export', '/sync']) app.on('GET', path, requireRole('viewer'));
for (const path of ['/books', '/books/*', '/import']) app.on(['POST', 'PUT', 'DELETE'], path, requireRole('editor'));
app.use('/admin/*', requireRole('admin'));

app.get('/admin/users', async (c) => c.json({ users: await listUsers(await getDb()) }));

app.patch('/admin/users/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const change = z
    .strictObject({ role: z.enum(ROLES).optional(), banned: z.boolean().optional() })
    .refine((v) => v.role !== undefined || v.banned !== undefined, 'Nothing to change')
    .parse(await body(c));
  const actor = c.get('user');
  if (id === actor.id) return c.json({ error: "You can't change your own access. Ask another admin." }, 400);
  const db = await getDb();
  if (!(await changeUser(db, actor.id, id, change))) return c.json({ error: 'User not found' }, 404);
  console.log(`[admin] user ${actor.id} changed user ${id}: ${JSON.stringify(change)}`);
  return c.json({ user: await findUser(db, id) });
});

const idParam = (raw: string) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Bad id' });
  return id;
};

app.get('/books', async (c) => {
  const db = await getDb();
  return c.json({ books: await loadBooks(db) });
});

async function keyTaken(key: string, exceptId?: number) {
  const db = await getDb();
  const rs = await db.execute({ sql: `SELECT id FROM books WHERE key = ?`, args: [key] });
  const id = rs.rows[0] ? Number(rs.rows[0].id) : undefined;
  return id !== undefined && id !== exceptId ? id : undefined;
}

app.post('/books', async (c) => {
  const data = bookInputSchema.parse(await body(c));
  if (await keyTaken(bookKey(data))) return c.json({ error: 'That book already exists' }, 409);
  const db = await getDb();
  await db.batch(upsertBookStatements(data), 'write');
  const rs = await db.execute({ sql: `SELECT id FROM books WHERE key = ?`, args: [bookKey(data)] });
  const [book] = await loadBooks(db, [Number(rs.rows[0]!.id)]);
  return c.json({ book }, 201);
});

app.put('/books/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const data = bookInputSchema.parse(await body(c));
  const db = await getDb();
  const [existing] = await loadBooks(db, [id]);
  if (!existing) return c.json({ error: 'Book not found' }, 404);
  if (await keyTaken(bookKey(data), id)) return c.json({ error: 'Another book with these details already exists' }, 409);
  await db.batch(updateBookStatements(id, data), 'write');
  const [book] = await loadBooks(db, [id]);
  return c.json({ book });
});

app.delete('/books/:id', async (c) => {
  const id = idParam(c.req.param('id'));
  const db = await getDb();
  await db.batch(deleteBookStatements(id), 'write');
  return c.json({ ok: true });
});

app.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').slice(0, 200);
  const exam = c.req.query('exam') || undefined;
  const subject = c.req.query('subject') || undefined;
  return c.json(await search(await getDb(), q, { exam, subject }));
});

/** Body: `{ "books": [...] }`, a bare array, or one book. Valid books are saved; bad ones are reported. */
app.post('/import', async (c) => {
  const parsed = importSchema.safeParse(await body(c));
  if (!parsed.success) {
    return c.json({ error: 'Expected { "books": [...] }, an array of books, or a single book object' }, 400);
  }
  const items = parsed.data;
  if (items.length > 2000) return c.json({ error: 'At most 2000 books per import' }, 400);

  const db = await getDb();
  const result: ImportResult = { created: 0, updated: 0, errors: [] };
  const existing = new Set((await db.execute(`SELECT key FROM books`)).rows.map((r) => String(r.key)));
  const statements = [];
  for (const [index, raw] of items.entries()) {
    const r = bookInputSchema.safeParse(raw);
    if (!r.success) {
      result.errors.push({ index, message: formatZod(r.error) });
      continue;
    }
    const key = bookKey(r.data);
    if (existing.has(key)) result.updated++;
    else (result.created++, existing.add(key));
    statements.push(...upsertBookStatements(r.data));
  }
  if (statements.length) await db.batch(statements, 'write');
  return c.json(result);
});

app.get('/export', async (c) => {
  const books = await loadBooks(await getDb());
  const out = books.map(({ exam, subject, grade, volume, title, publisher, chapters }) => ({
    exam, subject, grade, volume, title, publisher, chapters: chapters.map((ch) => ch.title),
  }));
  c.header('Content-Disposition', 'attachment; filename="notes-searcher-books.json"');
  return c.json({ books: out });
});

/**
 * Delta sync for the Android app. `since` is the revision the client last saw; the response holds the
 * books changed after it, the ids deleted after it, and the new revision. No `since` (or one from a
 * different database) returns everything with `full: true`.
 */
app.get('/sync', async (c) => {
  const db = await getDb();
  const sinceRaw = c.req.query('since');
  const [revRs] = await db.batch([`SELECT value FROM counters WHERE name = 'rev'`], 'read');
  const rev = Number(revRs!.rows[0]!.value);
  let since = sinceRaw === undefined ? NaN : Number(sinceRaw);
  const full = !Number.isInteger(since) || since < 0 || since > rev;
  if (full) since = -1;
  const [changed, deleted] = await db.batch(
    [
      { sql: `SELECT id FROM books WHERE rev > ? AND rev <= ?`, args: [since, rev] },
      // SQLite can give a deleted book's id to a new one; such an id is not deleted any more.
      { sql: `SELECT id FROM deleted_books WHERE rev > ? AND rev <= ? AND id NOT IN (SELECT id FROM books)`, args: [since, rev] },
    ],
    'read',
  );
  const books = await loadBooks(db, changed!.rows.map((r) => Number(r.id)));
  return c.json({ rev, full, books, deleted: full ? [] : deleted!.rows.map((r) => Number(r.id)) });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
