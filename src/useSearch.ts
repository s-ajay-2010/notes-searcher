import { useEffect, useState } from 'react';
import type { Book, SearchResponse } from '../shared/model';
import { api } from './api';
import type { Filter } from './components/Sidebar';

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading'; data?: SearchResponse }
  | { status: 'done'; data: SearchResponse }
  | { status: 'error'; error: string };

/** Debounced server search; re-runs when the filter or the book list changes. */
export function useSearch(query: string, filter: Filter, books: Book[] | null): SearchState {
  const [state, setState] = useState<SearchState>({ status: 'idle' });

  useEffect(() => {
    const q = query.trim();
    if (!q) return setState({ status: 'idle' });
    setState((s) => ({ status: 'loading', data: 'data' in s ? s.data : undefined }));
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api.search(q, filter, ctrl.signal).then(
        (data) => setState({ status: 'done', data }),
        (e) => e.name !== 'AbortError' && setState({ status: 'error', error: e.message }),
      );
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, filter, books]);

  return state;
}
