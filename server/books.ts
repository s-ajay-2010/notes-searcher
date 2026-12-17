import type { Client, InStatement, Row } from '@libsql/client';
import { defaultTitle, type Book, type BookData, type Chapter, type Exam } from '../shared/types.js';

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function finalTitle(b: BookData): string {
  return b.title?.trim() || defaultTitle(b);
}

/** Identity of a book: importing the same book twice updates it instead of duplicating it. */
export function bookKey(b: BookData): string {
  return [b.exam, b.subject, b.grade, b.volume, b.publisher, finalTitle(b)].map(norm).join('|');
}

type BookRef = { sql: string; args: (string | number)[] };

/**
 * Change tracking for app sync: every write bumps a global revision counter and stamps the rows it
 * touches (deleted books leave a tombstone), so a client holding revision N can fetch only what
 * changed after N.
 */
export const BUMP_REV: InStatement = `UPDATE counters SET value = value + 1 WHERE name = 'rev'`;
const CUR_REV = `(SELECT value FROM counters WHERE name = 'rev')`;

/**
 * Replaces a book's chapters and its search-index rows. `book` is an SQL expression yielding the
 * book id; in every statement below it is the first placeholder, so its args go first.
 */
function chapterStatements(b: BookData, book: BookRef): InStatement[] {
  const s = (sql: string, ...rest: (string | number)[]): InStatement => ({
    sql: sql.replace('$BOOK', `(${book.sql})`),
    args: [...book.args, ...rest],
  });
  return [
    s(`DELETE FROM chapter_fts WHERE book_id = $BOOK`),
    s(`DELETE FROM chapters WHERE book_id = $BOOK`),
    ...b.chapters.map((title, i) => s(`INSERT INTO chapters (book_id, position, title) VALUES ($BOOK, ?, ?)`, i + 1, title)),
    s(`INSERT INTO chapter_fts (chapter_title, book_title, subject, exam, publisher, chapter_id, book_id)
       SELECT c.title, b.title, b.subject, b.exam, b.publisher, c.id, b.id
       FROM chapters c JOIN books b ON b.id = c.book_id WHERE b.id = $BOOK`),
  ];
}

/** Insert-or-update by identity key; used by seeding and JSON import. */
export function upsertBookStatements(b: BookData): InStatement[] {
  const key = bookKey(b);
  return [
    BUMP_REV,
    {
      sql: `INSERT INTO books (key, exam, subject, grade, volume, title, publisher, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ${CUR_REV})
            ON CONFLICT(key) DO UPDATE SET
              exam = excluded.exam, subject = excluded.subject, grade = excluded.grade,
              volume = excluded.volume, title = excluded.title, publisher = excluded.publisher,
              rev = excluded.rev, updated_at = CURRENT_TIMESTAMP`,
      args: [key, b.exam, b.subject, b.grade, b.volume, finalTitle(b), b.publisher],
    },
    ...chapterStatements(b, { sql: `SELECT id FROM books WHERE key = ?`, args: [key] }),
  ];
}

/** Update a specific book by id (the edit form). */
export function updateBookStatements(id: number, b: BookData): InStatement[] {
  return [
    BUMP_REV,
    {
      sql: `UPDATE books SET key = ?, exam = ?, subject = ?, grade = ?, volume = ?, title = ?, publisher = ?,
              rev = ${CUR_REV}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      args: [bookKey(b), b.exam, b.subject, b.grade, b.volume, finalTitle(b), b.publisher, id],
    },
    ...chapterStatements(b, { sql: `SELECT ?`, args: [id] }),
  ];
}

export function deleteBookStatements(id: number): InStatement[] {
  return [
    BUMP_REV,
    { sql: `INSERT OR REPLACE INTO deleted_books (id, rev) VALUES (?, ${CUR_REV})`, args: [id] },
    { sql: `DELETE FROM chapter_fts WHERE book_id = ?`, args: [id] },
    { sql: `DELETE FROM chapters WHERE book_id = ?`, args: [id] },
    { sql: `DELETE FROM books WHERE id = ?`, args: [id] },
  ];
}

function rowToBook(r: Row): Book {
  return {
    id: Number(r.id),
    exam: r.exam as Exam,
    subject: String(r.subject),
    grade: String(r.grade),
    volume: String(r.volume),
    title: String(r.title),
    publisher: String(r.publisher),
    updatedAt: String(r.updated_at),
    chapters: [],
  };
}

/** Volumes sort as roman or arabic numerals, so Vol II comes before Vol X. */
export function volumeOrder(v: string): number {
  const s = v.trim().toUpperCase();
  if (/^\d+$/.test(s)) return Number(s);
  const map: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  if (!/^[IVXLC]+$/.test(s)) return 1e6;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]!]!, next = map[s[i + 1]!] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total;
}

export function compareBooks(a: Book, b: Book): number {
  return (
    a.exam.localeCompare(b.exam) ||
    a.subject.localeCompare(b.subject) ||
    a.grade.localeCompare(b.grade, undefined, { numeric: true }) ||
    volumeOrder(a.volume) - volumeOrder(b.volume) ||
    a.title.localeCompare(b.title)
  );
}

export async function loadBooks(db: Client, ids?: number[]): Promise<Book[]> {
  if (ids && ids.length === 0) return [];
  const where = ids ? `WHERE id IN (${ids.map(() => '?').join(',')})` : '';
  const chWhere = ids ? `WHERE book_id IN (${ids.map(() => '?').join(',')})` : '';
  const [books, chapters] = await db.batch(
    [
      { sql: `SELECT * FROM books ${where}`, args: ids ?? [] },
      { sql: `SELECT id, book_id, position, title FROM chapters ${chWhere} ORDER BY book_id, position`, args: ids ?? [] },
    ],
    'read',
  );
  const byId = new Map<number, Book>();
  for (const r of books!.rows) byId.set(Number(r.id), rowToBook(r));
  for (const r of chapters!.rows) {
    const ch: Chapter = { id: Number(r.id), position: Number(r.position), title: String(r.title) };
    byId.get(Number(r.book_id))?.chapters.push(ch);
  }
  return [...byId.values()].sort(compareBooks);
}
