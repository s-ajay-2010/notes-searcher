import type { Client, InStatement } from '@libsql/client';
import { SEED_BOOKS } from '../shared/seed-data.js';
import { bookInputSchema } from '../shared/types.js';
import { upsertBookStatements } from './books.js';

/**
 * Database: libSQL (SQLite). Locally a file in .data/, in production a Turso database.
 * TURSO_DATABASE_URL + TURSO_AUTH_TOKEN win when set. The Vercel Turso integration's STORAGE_TURSO_* pair
 * points every deployment at its own database, empty or a copy, (and its token only opens that one), so
 * production pins its permanent database with its own pair; accounts and books then survive redeploys.
 */
function findEnv(names: string[], suffix: string): { key: string; value: string } | undefined {
  const key =
    names.find((n) => process.env[n]) ?? Object.keys(process.env).sort().find((k) => k.endsWith(suffix) && process.env[k]);
  return key ? { key, value: process.env[key]! } : undefined;
}

export class DatabaseNotConfigured extends Error {}

export function databaseConfig() {
  const url = findEnv(['TURSO_DATABASE_URL', 'LIBSQL_URL', 'STORAGE_TURSO_DATABASE_URL'], '_TURSO_DATABASE_URL');
  const token = findEnv(['TURSO_AUTH_TOKEN', 'LIBSQL_AUTH_TOKEN', 'STORAGE_TURSO_AUTH_TOKEN'], '_TURSO_AUTH_TOKEN');
  // A pinned address with the integration's per-deployment token is always rejected by Turso.
  if (url?.key === 'TURSO_DATABASE_URL' && token?.key !== 'TURSO_AUTH_TOKEN') {
    throw new DatabaseNotConfigured('TURSO_DATABASE_URL is set without TURSO_AUTH_TOKEN. Add a token for that database.');
  }
  // Falling back to a per-deployment database would lose changes, and an empty one would reopen sign-up and
  // hand the first visitor the admin account.
  if (process.env.VERCEL_ENV === 'production' && url?.key !== 'TURSO_DATABASE_URL') {
    throw new DatabaseNotConfigured('Production needs TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for its permanent database.');
  }
  if (url) return { url: url.value, urlKey: url.key, authToken: token?.value, tokenKey: token?.key };
  // On Vercel there is nowhere durable to fall back to: never keep accounts or books in throwaway storage.
  if (process.env.VERCEL) {
    throw new DatabaseNotConfigured('No database is connected. Connect a Turso database to this Vercel project.');
  }
  return { url: 'file:.data/notes.db', urlKey: 'local file', authToken: undefined, tokenKey: undefined };
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,              -- unused: always '' since sign-in is through Hack Club only
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     role TEXT NOT NULL DEFAULT 'pending',
     banned_at TEXT,
     display_name TEXT NOT NULL DEFAULT '',
     email TEXT NOT NULL DEFAULT '',
     hackclub_id TEXT,
     last_login_at TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS books (
     id INTEGER PRIMARY KEY,
     key TEXT NOT NULL UNIQUE,
     exam TEXT NOT NULL,
     subject TEXT NOT NULL,
     grade TEXT NOT NULL DEFAULT '',
     volume TEXT NOT NULL DEFAULT '',
     title TEXT NOT NULL,
     publisher TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
     rev INTEGER NOT NULL DEFAULT 0
   )`,
  // See auth.ts. Times are Unix seconds.
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS app_codes (code_hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, n INTEGER NOT NULL, resets_at INTEGER NOT NULL)`,
  // Sync support (see BUMP_REV in books.ts).
  `CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
  `INSERT OR IGNORE INTO counters (name, value) VALUES ('rev', 0)`,
  `CREATE TABLE IF NOT EXISTS deleted_books (id INTEGER PRIMARY KEY, rev INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS chapters (
     id INTEGER PRIMARY KEY,
     book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     title TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS chapters_book ON chapters(book_id, position)`,
  // Full-text index over every chapter, carrying its book's fields so "thermo physics" finds
  // Thermodynamics in a Physics book. Rebuilt per book whenever that book changes.
  `CREATE VIRTUAL TABLE IF NOT EXISTS chapter_fts USING fts5(
     chapter_title, book_title, subject, exam, publisher,
     chapter_id UNINDEXED, book_id UNINDEXED,
     tokenize = 'porter unicode61'
   )`,
];

async function createClient(url: string, authToken?: string): Promise<Client> {
  if (url.startsWith('file:')) {
    const { mkdirSync } = await import('node:fs');
    const { dirname } = await import('node:path');
    mkdirSync(dirname(url.slice('file:'.length)), { recursive: true });
    const { createClient } = await import('@libsql/client');
    return createClient({ url });
  }
  // Remote databases go over HTTP: no native module needed in the serverless bundle.
  const { createClient } = await import('@libsql/client/web');
  return createClient({ url, authToken });
}

async function init(): Promise<Client> {
  const { url, urlKey, authToken, tokenKey } = databaseConfig();
  // Host only (never the token), so deploy logs show which database is in use.
  console.log(`[db] ${url.startsWith('file:') ? url : new URL(url).host} (url from ${urlKey}, token from ${tokenKey ?? 'none'})`);
  const db = await createClient(url, authToken);
  await db.batch(SCHEMA, 'write');
  await migrate(db);

  // Seed the books from the cover photos exactly once, so deleting them later doesn't bring them back.
  const seeded = await db.execute(`SELECT value FROM meta WHERE key = 'seeded'`);
  if (seeded.rows.length === 0) {
    const stmts: InStatement[] = [];
    for (const raw of SEED_BOOKS) stmts.push(...upsertBookStatements(bookInputSchema.parse(raw)));
    stmts.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')`);
    await db.batch(stmts, 'write');
  }
  return db;
}

/** Changes for databases created before a column existed. */
async function migrate(db: Client) {
  const cols = (await db.execute(`PRAGMA table_info(books)`)).rows.map((r) => String(r.name));
  if (!cols.includes('rev')) await db.execute(`ALTER TABLE books ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`);
  await db.execute(`CREATE INDEX IF NOT EXISTS books_rev ON books(rev)`);

  const userCols = (await db.execute(`PRAGMA table_info(users)`)).rows.map((r) => String(r.name));
  if (!userCols.includes('role')) {
    // One transaction: accounts from before roles existed must never be left without one. The first account
    // is the owner; any others (ALLOW_SIGNUP) keep the full book access they had.
    await db.batch(
      [
        `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'pending'`,
        `ALTER TABLE users ADD COLUMN banned_at TEXT`,
        `ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''`,
        `ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''`,
        `ALTER TABLE users ADD COLUMN hackclub_id TEXT`,
        `ALTER TABLE users ADD COLUMN last_login_at TEXT`,
        `UPDATE users SET role = CASE WHEN id = (SELECT min(id) FROM users) THEN 'admin' ELSE 'editor' END`,
      ],
      'write',
    );
  }
  // Signed the self-contained tokens used before the sessions table; dropping it ends them all.
  await db.execute(`DELETE FROM meta WHERE key = 'session_secret'`);
  await db.execute(`CREATE UNIQUE INDEX IF NOT EXISTS users_hackclub ON users(hackclub_id)`);
}

let ready: Promise<Client> | undefined;

export function getDb(): Promise<Client> {
  ready ??= init().catch((err) => {
    ready = undefined; // let the next request retry
    throw err;
  });
  return ready;
}
