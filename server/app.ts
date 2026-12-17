import bcrypt from 'bcryptjs';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { bookInputSchema, EXAMS, importSchema, type ImportResult } from '../shared/types.js';
import {
  clearLoginFailures, endSession, issueToken, loginBlockedFor, readSession, recordLoginFailure,
  requireAuth, signupOpen, startSession, type SessionUser,
} from './auth.js';
import { bookKey, deleteBookStatements, loadBooks, updateBookStatements, upsertBookStatements } from './books.js';
import { databaseConfig, getDb } from './db.js';
import { search } from './search.js';

type Env = { Variables: { user: SessionUser } };

export const app = new Hono<Env>().basePath('/api');

app.use(secureHeaders());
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

/** `client: "app"` (the Android app) gets the session token in the response body instead of a cookie. */
async function signIn(c: Parameters<typeof startSession>[0], user: SessionUser, client?: string) {
  if (client === 'app') return c.json({ user, token: await issueToken(user) });
  await startSession(c, user);
  return c.json({ user });
}

const credentials = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may use letters, digits, _ . -'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  client: z.string().optional(),
});

app.get('/auth/me', async (c) => {
  const db = await getDb();
  return c.json({
    user: await readSession(c),
    signupOpen: await signupOpen(db),
    persistent: databaseConfig().persistent,
  });
});

app.post('/auth/register', async (c) => {
  const { username, password, client } = credentials.parse(await body(c));
  const db = await getDb();
  const hash = await bcrypt.hash(password, 10);
  const open = process.env.ALLOW_SIGNUP === 'true';
  // Insert only if signup is open — checked in the same statement, so two first sign-ups can't both win.
  const rs = await db.execute({
    sql: open
      ? `INSERT OR IGNORE INTO users (username, password_hash) VALUES (?, ?) RETURNING id, username`
      : `INSERT INTO users (username, password_hash) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)
         RETURNING id, username`,
    args: [username, hash],
  });
  const row = rs.rows[0];
  if (!row) {
    return c.json({ error: open ? 'That username is taken' : 'Sign-up is closed: an account already exists' }, 403);
  }
  return signIn(c, { id: Number(row.id), username: String(row.username) }, client);
});

app.post('/auth/login', async (c) => {
  const { username, password, client } = z
    .object({ username: z.string(), password: z.string(), client: z.string().optional() })
    .parse(await body(c));
  const wait = loginBlockedFor(username);
  if (wait) return c.json({ error: `Too many attempts. Try again in ${wait}s.` }, 429);
  const db = await getDb();
  const rs = await db.execute({ sql: `SELECT id, username, password_hash FROM users WHERE username = ?`, args: [username] });
  const row = rs.rows[0];
  if (!row || !(await bcrypt.compare(password, String(row.password_hash)))) {
    recordLoginFailure(username);
    return c.json({ error: 'Wrong username or password' }, 401);
  }
  clearLoginFailures(username);
  return signIn(c, { id: Number(row.id), username: String(row.username) }, client);
});

app.post('/auth/logout', (c) => {
  endSession(c);
  return c.json({ ok: true });
});

// ---------- everything below needs an account ----------

app.use('/books/*', requireAuth);
app.use('/books', requireAuth);
app.use('/search', requireAuth);
app.use('/import', requireAuth);
app.use('/export', requireAuth);
app.use('/sync', requireAuth);

const idParam = (raw: string) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Bad book id' });
  return id;
};

app.get('/books', async (c) => {
  const db = await getDb();
  return c.json({ books: await loadBooks(db), exams: EXAMS });
});

app.get('/books/:id', async (c) => {
  const [book] = await loadBooks(await getDb(), [idParam(c.req.param('id'))]);
  return book ? c.json({ book }) : c.json({ error: 'Book not found' }, 404);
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
      { sql: `SELECT id FROM deleted_books WHERE rev > ? AND rev <= ?`, args: [since, rev] },
    ],
    'read',
  );
  const books = await loadBooks(db, changed!.rows.map((r) => Number(r.id)));
  return c.json({ rev, full, books, deleted: full ? [] : deleted!.rows.map((r) => Number(r.id)) });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));
