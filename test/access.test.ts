import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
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
for (const k of Object.keys(process.env)) if (/TURSO|LIBSQL|HACKCLUB|^VERCEL|ALLOW_SIGNUP|APP_URL/.test(k)) delete process.env[k];
process.env.LIBSQL_URL = dbUrl;
const db = createClient({ url: dbUrl });
let app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
let issuer = '';

before(async () => {
  await new Promise<void>((r) => hackclub.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(hackclub.address() as AddressInfo).port}`;
  Object.assign(process.env, { HACKCLUB_CLIENT_ID: 'client', HACKCLUB_CLIENT_SECRET: 'shh', HACKCLUB_ISSUER: issuer });
  // A database exactly as the live one is before this change: the owner plus one ALLOW_SIGNUP account.
  const bcrypt = (await import('bcryptjs')).default;
  await db.execute(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  for (const name of ['owner', 'friend']) {
    await db.execute({ sql: `INSERT INTO users (username, password_hash) VALUES (?, ?)`, args: [name, await bcrypt.hash('password-1', 4)] });
  }
  app = (await import('../server/app.js')).app;
});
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
const login = async (username: string) =>
  cookieOf(await send('POST', '/api/auth/login', undefined, { username, password: 'password-1' }), 'ns_session');
const me = async (auth: string) => (await (await send('GET', '/api/auth/me', auth)).json()).user;

/** Runs a whole Hack Club sign-in; `tamper` changes what Hack Club claims. */
async function hcSignIn(sub: string, tamper: Record<string, unknown> = {}) {
  const start = await send('GET', '/api/auth/hackclub');
  const to = new URL(start.headers.get('location')!);
  claims = {
    iss: issuer, aud: 'client', exp: Date.now() / 1000 + 600, nonce: to.searchParams.get('nonce'),
    sub, name: `Name ${sub}`, email: `${sub}@example.com`, ...tamper,
  };
  const res = await send('GET', `/api/auth/hackclub/callback?code=c0de&state=${to.searchParams.get('state')}`, cookieOf(start, 'ns_hackclub'));
  return { to, res, location: res.headers.get('location'), session: cookieOf(res, 'ns_session') };
}
const book = (title: string) => ({ exam: 'CBSE', subject: 'Physics', title, chapters: ['One'] });

// ---------- tests ----------
test('upgrading a live database: first account becomes admin, others keep book access', async () => {
  assert.equal((await me(await login('owner'))).role, 'admin');
  assert.equal((await me(await login('friend'))).role, 'editor');
});

test('password sign-up stays closed once the owner exists', async () => {
  const res = await send('POST', '/api/auth/register', undefined, { username: 'intruder', password: 'password-1' });
  assert.equal(res.status, 403);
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

test('Hack Club accounts cannot be entered with a password', async () => {
  for (const password of ['', ' ', 'password-1']) {
    assert.equal((await send('POST', '/api/auth/login', undefined, { username: 'hc:ident!new', password })).status, 401);
  }
});

test('every endpoint enforces its role', async () => {
  const admin = await login('owner');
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
  const admin = await login('owner');
  const { session } = await hcSignIn('ident!banme');
  const { id } = await me(session);
  await send('PATCH', `/api/admin/users/${id}`, admin, { role: 'admin' });
  await send('PATCH', `/api/admin/users/${id}`, admin, { banned: true });
  assert.equal(await me(session), null);
  assert.equal((await send('GET', '/api/admin/users', session)).status, 401);
  const retry = await hcSignIn('ident!banme');
  assert.deepEqual([retry.location, retry.session], ['/?auth_error=banned', '']);
  await send('PATCH', `/api/admin/users/${id}`, admin, { banned: false, role: 'viewer' });
  assert.equal((await me((await hcSignIn('ident!banme')).session)).role, 'viewer');

  const friend = await login('friend');
  const friendId = (await me(friend)).id;
  await send('PATCH', `/api/admin/users/${friendId}`, admin, { banned: true });
  const res = await send('POST', '/api/auth/login', undefined, { username: 'friend', password: 'password-1' });
  assert.equal(res.status, 403);
  assert.equal(cookieOf(res, 'ns_session'), '');
});

test('admins cannot change themselves, and two admins demoting each other leave one', async () => {
  const a = await login('owner');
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
  const admin = await login('owner');
  for (const bad of [{}, { role: 'root' }, { banned: 'yes' }, { role: 'viewer', password_hash: 'x' }]) {
    assert.equal((await send('PATCH', '/api/admin/users/2', admin, bad)).status, 400, JSON.stringify(bad));
  }
  const form = await app.request('http://localhost/api/admin/users/2', { method: 'PATCH', headers: { cookie: admin }, body: 'role=admin' });
  assert.equal(form.status, 415);
});
