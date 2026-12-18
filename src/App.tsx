import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Book } from '../shared/model';
import { api, type Me } from './api';
import { AuthScreen } from './components/AuthScreen';
import { BookForm } from './components/BookForm';
import { ImportDialog } from './components/ImportDialog';
import { Library } from './components/Library';
import { SearchResults } from './components/SearchResults';
import { Sidebar, type Filter } from './components/Sidebar';
import { useSearch } from './useSearch';

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  const refreshMe = useCallback(() => {
    // Retry briefly: in local dev the API can still be starting when the page loads.
    const attempt = (n: number) =>
      api.me().then(
        (m) => (setMe(m), setError('')),
        (e) => (n > 0 ? setTimeout(() => attempt(n - 1), 1000) : setError(e.message)),
      );
    attempt(4);
  }, []);

  useEffect(() => {
    refreshMe();
    window.addEventListener('ns:signed-out', refreshMe);
    return () => window.removeEventListener('ns:signed-out', refreshMe);
  }, [refreshMe]);

  if (error) return <div className="center-msg">Couldn't reach the server: {error}</div>;
  if (!me) return <div className="center-msg muted">Loading…</div>;
  if (!me.user) return <AuthScreen signupOpen={me.signupOpen} onDone={refreshMe} />;
  return <Main me={me} onSignOut={() => api.logout().finally(refreshMe)} />;
}

type Dialog = { kind: 'add' } | { kind: 'edit'; book: Book } | { kind: 'import' } | null;

function Main({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<Filter>({});
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState('');

  const reload = useCallback(() => {
    api.books().then((r) => setBooks(r.books), (e) => setLoadError(e.message));
  }, []);
  useEffect(reload, [reload]);

  const search = useSearch(query, filter, books);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // "/" focuses search, like most search-first apps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
        e.preventDefault();
        document.getElementById('search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const visibleBooks = useMemo(
    () =>
      (books ?? []).filter(
        (b) => (!filter.exam || b.exam === filter.exam) && (!filter.subject || b.subject === filter.subject),
      ),
    [books, filter],
  );

  async function remove(book: Book) {
    if (!confirm(`Delete “${book.title}” and its ${book.chapters.length} chapters? This can't be undone.`)) return;
    try {
      await api.deleteBook(book.id);
      setToast(`Deleted “${book.title}”`);
      reload();
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden />
          Notes Searcher
        </div>
        <div className="searchbox">
          <SearchIcon />
          <input
            id="search"
            type="search"
            placeholder="Search chapters, books, subjects…  ( / )"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            autoFocus
          />
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setDialog({ kind: 'import' })}>Import JSON</button>
          <button className="btn primary" onClick={() => setDialog({ kind: 'add' })}>+ Add book</button>
          <div className="user">
            <span title="Signed in">{me.user!.username}</span>
            <button className="link" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </header>

      {!me.persistent && (
        <div className="banner warn">
          No database is connected, so changes are stored temporarily and will reset. Connect a Turso database to
          keep them.
        </div>
      )}

      <div className="layout">
        <Sidebar books={books ?? []} filter={filter} onChange={setFilter} />
        <main className="content">
          {loadError && <div className="banner error">{loadError}</div>}
          {books === null && !loadError && <p className="muted">Loading books…</p>}
          {books !== null &&
            (query.trim() ? (
              <SearchResults state={search} query={query} filter={filter} onClearFilter={() => setFilter({})} />
            ) : (
              <Library
                books={visibleBooks}
                filter={filter}
                onEdit={(book) => setDialog({ kind: 'edit', book })}
                onDelete={remove}
                onAdd={() => setDialog({ kind: 'add' })}
                onImport={() => setDialog({ kind: 'import' })}
              />
            ))}
        </main>
      </div>

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <BookForm
          book={dialog.kind === 'edit' ? dialog.book : undefined}
          defaults={filter}
          subjects={[...new Set((books ?? []).map((b) => b.subject))].sort()}
          onClose={() => setDialog(null)}
          onSaved={(b, created) => {
            setDialog(null);
            setToast(created ? `Added “${b.title}”` : `Saved “${b.title}”`);
            reload();
          }}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          bookCount={books?.length ?? 0}
          onClose={() => setDialog(null)}
          onImported={reload}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
