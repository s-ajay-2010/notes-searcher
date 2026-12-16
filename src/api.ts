import type { Book, BookInput, ImportResult, SearchResponse } from '../shared/model';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.json !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth')) window.dispatchEvent(new Event('ns:signed-out'));
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export interface Me {
  user: { id: number; username: string } | null;
  signupOpen: boolean;
  persistent: boolean;
}

export const api = {
  me: () => call<Me>('/auth/me'),
  login: (username: string, password: string) =>
    call<{ user: Me['user'] }>('/auth/login', { method: 'POST', json: { username, password } }),
  register: (username: string, password: string) =>
    call<{ user: Me['user'] }>('/auth/register', { method: 'POST', json: { username, password } }),
  logout: () => call('/auth/logout', { method: 'POST' }),
  books: () => call<{ books: Book[] }>('/books'),
  createBook: (b: BookInput) => call<{ book: Book }>('/books', { method: 'POST', json: b }),
  updateBook: (id: number, b: BookInput) => call<{ book: Book }>(`/books/${id}`, { method: 'PUT', json: b }),
  deleteBook: (id: number) => call(`/books/${id}`, { method: 'DELETE', json: {} }),
  search: (q: string, f: { exam?: string; subject?: string }, signal?: AbortSignal) =>
    call<SearchResponse>(`/search?${new URLSearchParams({ q, ...(f.exam && { exam: f.exam }), ...(f.subject && { subject: f.subject }) })}`, { signal }),
  import: (payload: unknown) => call<ImportResult>('/import', { method: 'POST', json: payload }),
};
