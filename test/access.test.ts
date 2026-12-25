import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { createClient } from '@libsql/client';

// ---------- a stand-in for auth.hackclub.com ----------
let claims: Record<string, unknown> = {};
let lastTokenRequest = new URLSearchParams();
const hackclub = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    lastTokenRequest = new URLSearchParams(body);
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ access_token: 'x', token_type: 'Bearer', id_token: `${part({ alg: 'RS256' })}.${part(claims)}.sig` }));
  });
});

const dir = mkdtempSync(join(tmpdir(), 'notes-test-'));
const dbUrl = `file:${join(dir, 'notes.db')}`;
for (const k of Object.keys(process.env)) if (/TURSO|LIBSQL|HACKCLUB|^VERCEL|ADMIN_EMAIL|APP_URL/.test(k)) delete process.env[k];
process.env.LIBSQL_URL = dbUrl;
const db = createClient({ url: dbUrl });
let app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
let issuer = '';

before(async () => {
  await new Promise<void>((r) => hackclub.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(hackclub.address() as AddressInfo).port}`;
  Object.assign(process.env, { HACKCLUB_CLIENT_ID: 'client', HACKCLUB_CLIENT_SECRET: 'shh', HACKCLUB_ISSUER: issuer, ADMIN_EMAIL: 'Owner@example.com' });
  // A database from when the site had passwords, with that owner's account in it.
  await db.execute(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await db.execute(`INSERT INTO users (username, password_hash) VALUES ('old-owner', '$2b$10$abcdefghijklmnopqrstuv')`);
  app = (await import('../server/app.js')).app;
  await (await import('../server/db.js')).getDb(); // upgrades it
});
beforeEach(async () => void (await db.execute(`DELETE FROM login_attempts`)));
after(() => (hackclub.close(), db.close(), rmSync(dir, { recursive: true, force: true })));

// ---------- helpers ----------
const cookieOf = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
const send = (method: string, path: string, auth?: string, body?: unknown) =>
  app.request(`http://localhost${path}`, {
    method,
    headers: { ...(auth && { cookie: auth }), ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
/** The site's admin, or anyone else by id. */
const login = async (sub = 'owner') => (await hcSignIn(sub)).session;
const me = async (auth: string) => (await (await send('GET', '/api/auth/me', auth)).json()).user;

/** Runs a whole Hack Club sign-in; `tamper` changes what Hack Club claims. */
async function hcSignIn(sub: string, tamper: Record<string, unknown> = {}, query = '') {
  const start = await send('GET', `/api/auth/hackclub${query}`);
  const to = new URL(start.headers.get('location')!);
  claims = {
    iss: issuer, aud: 'client', exp: Date.now() / 1000 + 600, nonce: to.searchParams.get('nonce'),
    sub, name: `Name ${sub}`, email: `${sub}@example.com`, email_verified: true, ...tamper,
  };
  const res = await send('GET', `/api/auth/hackclub/callback?code=c0de&state=${to.searchParams.get('state')}`, cookieOf(start, 'ns_hackclub'));
  return { to, res, location: res.headers.get('location'), session: cookieOf(res, 'ns_session') };
}
const book = (title: string) => ({ exam: 'CBSE', subject: 'Physics', title, chapters: ['One'] });

// ---------- tests ----------
test('only the ADMIN_EMAIL account becomes the first admin, and only with a verified address', async () => {
  const roleOf = async (sub: string, claims = {}) => (await me((await hcSignIn(sub, claims)).session)).role;
  assert.equal(await roleOf('someone'), 'pending');
  assert.equal(await roleOf('faker', { email: 'owner@example.com', email_verified: false }), 'pending');
  assert.equal(await roleOf('owner'), 'admin'); // although the old password account is an admin too
  assert.equal(await roleOf('second-claim', { email: 'owner@example.com' }), 'pending');
});

test('password accounts and endpoints are gone', async () => {
  for (const path of ['login', 'register']) {
    assert.equal((await send('POST', `/api/auth/${path}`, undefined, { username: 'old-owner', password: 'password-1' })).status, 404);
  }
  const { users } = await (await send('GET', '/api/admin/users', await login())).json();
  assert.ok(!users.some((u: { username: string }) => u.username === 'old-owner'));
  const oldId = Number((await db.execute(`SELECT id FROM users WHERE username = 'old-owner'`)).rows[0]!.id);
  assert.equal((await send('PATCH', `/api/admin/users/${oldId}`, await login(), { role: 'viewer' })).status, 404);
});

test('Hack Club sign-in creates a pending account and is matched by id afterwards', async () => {
  const first = await hcSignIn('ident!new');
  assert.equal(first.to.origin, issuer);
  assert.equal(first.to.searchParams.get('redirect_uri'), 'http://localhost/api/auth/hackclub/callback');
  assert.equal(lastTokenRequest.get('client_secret'), 'shh');
  assert.equal(first.location, '/');
  const user = await me(first.session);
  assert.equal(user.role, 'pending');
  const again = await hcSignIn('ident!new', { name: 'Renamed', email: 'other@example.com' });
  assert.deepEqual({ id: (await me(again.session)).id, name: (await me(again.session)).name }, { id: user.id, name: 'Renamed' });
});

test('Hack Club sign-in refuses forged or mismatched responses', async () => {
  for (const [why, tamper] of Object.entries({
    nonce: { nonce: 'other' }, audience: { aud: 'another-app' }, 'extra audience': { aud: ['client', 'x'] },
    issuer: { iss: 'https://evil.example' }, expiry: { exp: Date.now() / 1000 - 600 }, 'missing nonce': { nonce: undefined },
  })) {
    const r = await hcSignIn('ident!forged', tamper);
    assert.equal(r.location, '/?auth_error=failed', why);
    assert.equal(r.session, '', why);
  }
  const start = await send('GET', '/api/auth/hackclub');
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const noCookie = await send('GET', `/api/auth/hackclub/callback?code=c&state=${state}`);
  assert.equal(noCookie.headers.get('location'), '/?auth_error=expired');
  const wrongState = await send('GET', '/api/auth/hackclub/callback?code=c&state=nope', cookieOf(start, 'ns_hackclub'));
  assert.equal(wrongState.headers.get('location'), '/?auth_error=expired');
});

test('every endpoint enforces its role', async () => {
  const admin = await login();
  const { session } = await hcSignIn('ident!roles');
  const { id } = await me(session);
  const made = await (await send('POST', '/api/books', admin, book('Target'))).json();
  const endpoints: [string, string, number, unknown?][] = [
    ['GET', '/api/books', 1], ['GET', '/api/search?q=thermo', 1], ['GET', '/api/export', 1], ['GET', '/api/sync', 1], ['HEAD', '/api/books', 1],
    ['POST', '/api/books', 2, book('By role')], ['PUT', `/api/books/${made.book.id}`, 2, book('Target')],
    ['POST', '/api/import', 2, [book('Imported')]], ['DELETE', '/api/books/9999', 2, {}],
    ['GET', '/api/admin/users', 3], ['PATCH', '/api/admin/users/9999', 3, { role: 'viewer' }],
  ];
  for (const [level, role] of ['pending', 'viewer', 'editor', 'admin'].entries()) {
    assert.equal((await send('PATCH', `/api/admin/users/${id}`, admin, { role })).status, 200);
    for (const [method, path, min, body] of endpoints) {
      const { status } = await send(method, path, session, body);
      assert.equal(status === 403, level < min, `${role} ${method} ${path} -> ${status}`);
      assert.notEqual(status, 500);
      assert.equal((await send(method, path, undefined, body)).status, 401, `signed out ${method} ${path}`);
    }
  }
});

test('a ban cuts off open sessions at once, blocks sign-in, and can be undone', async () => {
  const admin = await login();
  const { session } = await hcSignIn('ident!banme');
  const { id } = await me(session);
  await send('PATCH', `/api/admin/users/${id}`, admin, { role: 'admin' });
  await send('PATCH', `/api/admin/users/${id}`, admin, { banned: true });
  assert.equal(await me(session), null);
  assert.equal((await send('GET', '/api/admin/users', session)).status, 401);
  const retry = await hcSignIn('ident!banme');
  assert.deepEqual([retry.location, retry.session], ['/?auth_error=banned', '']);
  await send('PATCH', `/api/admin/users/${id}`, admin, { banned: false, role: 'viewer' });
  assert.equal(await me(session), null, 'lifting a ban must not revive old sessions');
  assert.equal((await me((await hcSignIn('ident!banme')).session)).role, 'viewer');

});

test('admins cannot change themselves, and two admins demoting each other leave one', async () => {
  const a = await login();
  const { session: b } = await hcSignIn('ident!second');
  const [aId, bId] = [(await me(a)).id, (await me(b)).id];
  assert.equal((await send('PATCH', `/api/admin/users/${aId}`, a, { role: 'viewer' })).status, 400);
  await send('PATCH', `/api/admin/users/${bId}`, a, { role: 'admin' });
  const { changeUser } = await import('../server/users.js');
  const { getDb } = await import('../server/db.js');
  const conn = await getDb();
  const done = [await changeUser(conn, aId, bId, { role: 'viewer' }), await changeUser(conn, bId, aId, { role: 'viewer' })];
  assert.deepEqual(done, [true, false]);
});

test('admin input is validated and writes need a JSON content type', async () => {
  const admin = await login();
  for (const bad of [{}, { role: 'root' }, { banned: 'yes' }, { role: 'viewer', password_hash: 'x' }]) {
    assert.equal((await send('PATCH', '/api/admin/users/3', admin, bad)).status, 400, JSON.stringify(bad));
  }
  const form = await app.request('http://localhost/api/admin/users/3', { method: 'PATCH', headers: { cookie: admin }, body: 'role=admin' });
  assert.equal(form.status, 415);
});

test('signing out ends that session on the server, and only that one', async () => {
  const [a, b] = [await login(), await login()];
  const token = a.split('=')[1]!;
  await send('POST', '/api/auth/logout', a);
  assert.equal(await me(a), null);
  const bearer = await app.request('http://localhost/api/books', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(bearer.status, 401);
  assert.equal((await me(b)).role, 'admin');
  // the Android app signs out with its Bearer token
  await app.request('http://localhost/api/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${b.split('=')[1]}` } });
  assert.equal(await me(b), null);
  const stored = (await db.execute(`SELECT token_hash FROM sessions`)).rows.map((r) => String(r.token_hash));
  assert.ok(!stored.includes(token), 'tokens are stored hashed');
});

async function onVercel(run: () => Promise<void>) {
  await db.execute(`DELETE FROM login_attempts`);
  process.env.VERCEL = '1';
  try { await run(); } finally { delete process.env.VERCEL; await db.execute(`DELETE FROM login_attempts`); }
}

/** What the Android app does: a secret, its challenge, and the code the browser hands back. */
async function appSignIn(sub: string) {
  const verifier = randomBytes(32).toString('base64url');
  const { res } = await hcSignIn(sub, {}, `?app=${createHash('sha256').update(verifier).digest('base64url')}`);
  assert.equal(cookieOf(res, 'ns_session'), '', 'the browser itself is not signed in');
  return { verifier, code: /notessearcher:\/\/signin\?code=([\w-]{43})"/.exec(await res.text())![1]! };
}
const redeem = (code: string, verifier: string) => send('POST', '/api/auth/app', undefined, { code, verifier });

test('the Android app signs in with a code that works once and only with its own secret', async () => {
  const good = await appSignIn('owner');
  const res = await redeem(good.code, good.verifier);
  const { token, user } = await res.json();
  assert.equal(user.role, 'admin');
  assert.equal((await app.request('http://localhost/api/books', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  assert.equal((await redeem(good.code, good.verifier)).status, 401, 'used twice');

  const stolen = await appSignIn('owner');
  assert.equal((await redeem(stolen.code, 'guess')).status, 401, 'wrong secret');
  assert.equal((await redeem(stolen.code, stolen.verifier)).status, 401, 'a wrong try uses the code up');

  const late = await appSignIn('owner');
  await db.execute(`UPDATE app_codes SET expires_at = 1`);
  assert.equal((await redeem(late.code, late.verifier)).status, 401, 'expired');
  await db.execute(`DELETE FROM login_attempts`);
  assert.equal((await send('GET', '/api/auth/hackclub?app=%22%3E%3Cscript%3E')).headers.get('location'), '/?auth_error=failed');
});

test('forged callbacks cannot make us call Hack Club without limit', () => onVercel(async () => {
  const forge = () => app.request('http://localhost/api/auth/hackclub/callback?code=c&state=s', { headers: { cookie: 'ns_hackclub=s.n', 'x-real-ip': '203.0.113.9' } });
  const all = await Promise.all(Array.from({ length: 25 }, forge));
  assert.equal(all.filter((r) => r.headers.get('location') === '/?auth_error=busy').length, 5);
}));

test("a new book that reuses a deleted book's id is not reported as deleted", async () => {
  const admin = await login();
  const add = async (t: string) => (await (await send('POST', '/api/books', admin, book(t))).json()).book.id;
  const { rev } = await (await send('GET', '/api/sync', admin)).json();
  const first = await add('Short-lived');
  await send('DELETE', `/api/books/${first}`, admin, {});
  assert.equal(await add('Successor'), first);
  const delta = await (await send('GET', `/api/sync?since=${rev}`, admin)).json();
  assert.deepEqual([delta.deleted.includes(first), delta.books.some((b: { id: number }) => b.id === first)], [false, true]);
});

test('production refuses any database but its pinned one', async () => {
  const { databaseConfig } = await import('../server/db.js');
  const saved = { ...process.env };
  try {
    delete process.env.LIBSQL_URL;
    Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'production', STORAGE_TURSO_DATABASE_URL: 'libsql://new.example', STORAGE_TURSO_AUTH_TOKEN: 't' });
    assert.throws(databaseConfig, /Production needs/);
    Object.assign(process.env, { TURSO_DATABASE_URL: 'libsql://main.example', TURSO_AUTH_TOKEN: 't' });
    assert.equal(databaseConfig().url, 'libsql://main.example');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});
