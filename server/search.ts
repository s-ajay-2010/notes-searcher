import type { Client } from '@libsql/client';
import type { Chapter, SearchHit, SearchResponse } from '../shared/types.js';
import { loadBooks } from './books.js';

export interface SearchFilters {
  exam?: string;
  subject?: string;
}

const tokenize = (q: string) => (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12);

/**
 * 1. Full-text search (FTS5, porter stemming, prefix match on every word, all words required) across
 *    chapter title + book title/subject/exam/publisher, ranked by bm25 with chapter titles weighted most.
 * 2. If nothing matches, a typo-tolerant pass over every chapter (edit distance per word).
 */
export async function search(db: Client, q: string, f: SearchFilters): Promise<SearchResponse> {
  const tokens = tokenize(q);
  if (tokens.length === 0) return { query: q, fuzzy: false, total: 0, results: [] };

  const where: string[] = ['chapter_fts MATCH ?'];
  const args: (string | number)[] = [tokens.map((t) => `"${t}"*`).join(' AND ')];
  if (f.exam) (where.push('b.exam = ?'), args.push(f.exam));
  if (f.subject) (where.push('b.subject = ? COLLATE NOCASE'), args.push(f.subject));

  const [all, inTitle] = await db.batch(
    [
      {
        sql: `SELECT chapter_fts.chapter_id AS cid, chapter_fts.book_id AS bid
              FROM chapter_fts JOIN books b ON b.id = chapter_fts.book_id
              WHERE ${where.join(' AND ')}
              ORDER BY bm25(chapter_fts, 10.0, 3.0, 2.0, 1.0, 0.5)
              LIMIT 500`,
        args,
      },
      // Which chapters matched by their own title (vs. only their book's subject/title)?
      {
        sql: `SELECT chapter_id AS cid FROM chapter_fts WHERE chapter_fts MATCH ?`,
        args: [`chapter_title : (${tokens.map((t) => `"${t}"*`).join(' OR ')})`],
      },
    ],
    'read',
  );
  const titleIds = new Set(inTitle!.rows.map((r) => Number(r.cid)));
  let hits = all!.rows.map((r) => ({ cid: Number(r.cid), bid: Number(r.bid), titleHit: titleIds.has(Number(r.cid)) }));
  let fuzzy = false;
  if (hits.length === 0) {
    hits = await fuzzySearch(db, tokens, f);
    fuzzy = hits.length > 0;
  }
  return { query: q, fuzzy, ...(await group(db, hits)) };
}

async function group(db: Client, hits: { cid: number; bid: number; titleHit: boolean }[]) {
  const order: number[] = [];
  const byBook = new Map<number, { cids: Set<number>; anyTitleHit: boolean }>();
  for (const h of hits) {
    let g = byBook.get(h.bid);
    if (!g) byBook.set(h.bid, (g = { cids: new Set(), anyTitleHit: false })), order.push(h.bid);
    if (h.titleHit) g.cids.add(h.cid), (g.anyTitleHit = true);
  }
  const books = new Map((await loadBooks(db, order)).map((b) => [b.id, b]));
  const results: SearchHit[] = [];
  let total = 0;
  for (const bid of order) {
    const book = books.get(bid)!;
    const g = byBook.get(bid)!;
    // Query matched only book-level fields (e.g. "chemistry"): return the book, not every chapter as a "hit".
    const matches: Chapter[] = g.anyTitleHit ? book.chapters.filter((c) => g.cids.has(c.id)) : [];
    total += matches.length || 1;
    results.push({ book, matches, bookOnly: !g.anyTitleHit });
  }
  // Books with real chapter hits first, keeping relevance order within each kind.
  results.sort((a, b) => Number(a.bookOnly) - Number(b.bookOnly));
  return { total, results };
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

/** Does query word `t` (possibly misspelt) match any word of the text? Also allows misspelt prefixes. */
function fuzzyWordMatch(t: string, words: string[]): number | null {
  const budget = t.length <= 3 ? 0 : t.length <= 6 ? 1 : 2;
  let best: number | null = null;
  for (const w of words) {
    const d = Math.min(editDistance(t, w), w.length > t.length ? editDistance(t, w.slice(0, t.length)) : Infinity);
    if (d <= budget && (best === null || d < best)) best = d;
  }
  return best;
}

async function fuzzySearch(db: Client, tokens: string[], f: SearchFilters) {
  const where: string[] = [];
  const args: string[] = [];
  if (f.exam) (where.push('b.exam = ?'), args.push(f.exam));
  if (f.subject) (where.push('b.subject = ? COLLATE NOCASE'), args.push(f.subject));
  const rs = await db.execute({
    sql: `SELECT c.id AS cid, b.id AS bid, c.title AS ct, b.title || ' ' || b.subject || ' ' || b.exam AS bt
          FROM chapters c JOIN books b ON b.id = c.book_id
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
    args,
  });
  const scored: { cid: number; bid: number; titleHit: boolean; cost: number }[] = [];
  for (const r of rs.rows) {
    const titleWords = tokenize(String(r.ct));
    const allWords = [...titleWords, ...tokenize(String(r.bt))];
    let cost = 0, titleHit = false, ok = true;
    for (const t of tokens) {
      const d = fuzzyWordMatch(t, allWords);
      if (d === null) { ok = false; break; }
      cost += d;
      if (fuzzyWordMatch(t, titleWords) !== null) titleHit = true;
    }
    if (ok) scored.push({ cid: Number(r.cid), bid: Number(r.bid), titleHit, cost });
  }
  return scored.sort((a, b) => a.cost - b.cost || Number(b.titleHit) - Number(a.titleHit)).slice(0, 200);
}
