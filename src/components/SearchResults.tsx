import type { ReactNode } from 'react';
import { bookMeta } from '../group';
import type { SearchState } from '../useSearch';
import type { Filter } from './Sidebar';

/** Bold every part of `text` that starts one of the query words (prefix match, like the server). */
function highlight(text: string, query: string): ReactNode {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})`, 'giu');
  const parts = text.split(re);
  return parts.map((p, i) => (i % 2 === 1 ? <mark key={i}>{p}</mark> : p));
}

export function SearchResults({ state, query, filter, onClearFilter }: {
  state: SearchState; query: string; filter: Filter; onClearFilter: () => void;
}) {
  if (state.status === 'error') return <div className="banner error">{state.error}</div>;
  const data = 'data' in state ? state.data : undefined;
  if (!data) return <p className="muted">Searching…</p>;
  const scope = filter.exam ? ` in ${[filter.exam, filter.subject].filter(Boolean).join(' › ')}` : '';

  if (data.results.length === 0) {
    return (
      <div className="empty">
        <h2>Nothing found for “{query.trim()}”{scope}</h2>
        {filter.exam && <button className="btn" onClick={onClearFilter}>Search all books</button>}
      </div>
    );
  }
  const chapterHits = data.results.reduce((n, r) => n + r.matches.length, 0);
  return (
    <div className={state.status === 'loading' ? 'stale' : ''}>
      <p className="summary muted">
        {data.fuzzy && <span className="pill">Closest matches</span>}
        {chapterHits > 0
          ? `${chapterHits} chapter${chapterHits === 1 ? '' : 's'} in ${data.results.filter((r) => !r.bookOnly).length} book(s)`
          : `${data.results.length} book(s)`}
        {scope}
      </p>
      <div className="results">
        {data.results.map(({ book, matches, bookOnly }) => (
          <article key={book.id} className="card result">
            <div className="result-head">
              <span className={`tag exam-${book.exam.replace(/\s/g, '').toLowerCase()}`}>{book.exam}</span>
              <span className="tag subject">{book.subject}</span>
            </div>
            <h4>{highlight(book.title, query)}</h4>
            <div className="muted small">{bookMeta(book)}</div>
            {bookOnly ? (
              <p className="muted small">
                Whole book matches · {book.chapters.length} chapters: {book.chapters.map((c) => c.title).join(', ')}
              </p>
            ) : (
              <ul className="hits">
                {matches.map((c) => (
                  <li key={c.id}>
                    <span className="ch-num">Ch {c.position}</span> {highlight(c.title, query)}
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
