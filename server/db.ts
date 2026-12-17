import type { Client, InStatement } from '@libsql/client';
import { SEED_BOOKS } from '../shared/seed-data.js';
import { bookInputSchema } from '../shared/types.js';
import { upsertBookStatements } from './books.js';

/**
 * Database: libSQL (SQLite). Locally a file in .data/, in production a Turso database.
 * The Vercel Turso integration may add a prefix to its env vars, so any *_DATABASE_URL works.
 */
function findEnv(names: string[], suffix: string): string | undefined {
  for (const n of names) if (process.env[n]) return process.env[n];
  const key = Object.keys(process.env).find((k) => k.endsWith(suffix) && process.env[k]);
  return key ? process.env[key] : undefined;
}

export function databaseConfig() {
  const url = findEnv(['TURSO_DATABASE_URL', 'LIBSQL_URL', 'DATABASE_URL'], '_DATABASE_URL');
  const authToken = findEnv(['TURSO_AUTH_TOKEN', 'LIBSQL_AUTH_TOKEN', 'DATABASE_AUTH_TOKEN'], '_AUTH_TOKEN');
  if (url) return { url, authToken, persistent: true };
  // No database configured. On Vercel the only writable place is /tmp, which does not survive cold starts.
  if (process.env.VERCEL) return { url: 'file:/tmp/notes.db', authToken: undefined, persistent: false };
  return { url: 'file:.data/notes.db', authToken: undefined, persistent: true };
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
  const { url, authToken } = databaseConfig();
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
}

let ready: Promise<Client> | undefined;

export function getDb(): Promise<Client> {
  ready ??= init().catch((err) => {
    ready = undefined; // let the next request retry
    throw err;
  });
  return ready;
}
