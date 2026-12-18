# Notes Searcher

Find which book has the chapter you need. Books are grouped **CBSE** / **JEE (Main, Advanced, PYQs)** → subject → book,
each listing its chapters in order. Seeded with the 13 Narayana JEE Advanced Class XI volumes (Chemistry I–V,
Physics I–IV, Mathematics I–IV).

- **Search** – full-text across chapter titles, book titles and subjects (FTS5, stemming, prefix matching, so
  `thermo physics` finds *Thermodynamics* in Physics Vol IV), with a typo-tolerant fallback (`elipse` → *Ellipse*).
- **Add / edit / delete** books in the UI, or **import** any number of JSON files (drag and drop), or paste JSON.
- **Account-gated** – every page and API call needs a sign-in. The first account to sign up becomes the only one;
  sign-up then closes (set `ALLOW_SIGNUP=true` to allow more).

## Android app

[`android/`](android/) is a native Kotlin + Jetpack Compose app. Download the latest APK from
[Releases](https://github.com/s-ajay-2010/notes-searcher/releases/latest); GitHub Actions builds it on every push
that touches `android/` (no local Android SDK needed).

- **Works from a local copy.** All books live in an SQLite database on the phone; browsing and search never wait
  for the network.
- **Changes sync immediately.** Adding, editing or deleting a book updates the phone at once, queues the change,
  and starts a sync: queued changes are sent, then only books changed since the last sync are fetched
  (`GET /api/sync?since=<revision>` — an up-to-date check is a ~50-byte response).
- **Offline-safe.** With no connection the changes wait in the queue (shown as "N changes waiting to upload") and a
  background job sends them when the network returns, even if the app is closed.
- Signs in with the same account as the website (token auth); JSON import works too.

## Stack

- **Backend:** TypeScript, [Hono](https://hono.dev) — runs as a Vercel function (`api/index.ts`) or a local Node server (`server/dev.ts`).
- **Database:** libSQL / SQLite — a local file in development, [Turso](https://turso.tech) in production.
- **Frontend:** React + Vite.

## Run locally

```bash
npm install
npm run dev        # UI on http://localhost:5173, API on :8787, database in .data/notes.db
```

## JSON import format

```json
{
  "books": [
    {
      "exam": "JEE Advanced",
      "subject": "Physics",
      "grade": "XI",
      "volume": "II",
      "publisher": "Narayana Educational Institutions",
      "chapters": ["Friction", "Circular Motion", "Work Power Energy"]
    }
  ]
}
```

`exam` (`CBSE`, `JEE Main`, `JEE Advanced`, `JEE PYQs` — loose spellings like `jee adv`, `mains` or `pyq` work) and `subject` are
required; the rest are optional. A bare array of books or a single book object is accepted too. Re-importing a
book with the same exam/subject/grade/volume/publisher/title replaces its chapters instead of duplicating it.
See [`seed/narayana-jee-advanced-xi.json`](seed/narayana-jee-advanced-xi.json) for a full example.

## Deploy (Vercel)

Connect a Turso database to the project (Vercel → Storage → Turso). **Then pin it:** the integration's
`STORAGE_TURSO_DATABASE_URL` / `STORAGE_TURSO_AUTH_TOKEN` give every deployment its own new, empty database (so
accounts and books would vanish on each redeploy). For production set both:

- `TURSO_DATABASE_URL` — the main database's `libsql://…` address
- `TURSO_AUTH_TOKEN` — a token for that database (Turso dashboard → the database → Create token; mark it Sensitive)

These take precedence over the integration's pair. Tables and seed data are created on the first request, and the
runtime log line `[db] <host> (url from …, token from …)` shows which database is in use. Without a database the
API answers 503 rather than keeping accounts or books anywhere temporary.

## API

All under `/api`; everything except `/auth/*` needs the session cookie.

| Method | Path | |
| --- | --- | --- |
| GET | `/auth/me` | current user, whether sign-up is open |
| POST | `/auth/register`, `/auth/login`, `/auth/logout` | `{ username, password }` |
| GET | `/books` | all books with chapters |
| POST / PUT / DELETE | `/books`, `/books/:id` | create / update / delete a book |
| GET | `/search?q=&exam=&subject=` | results grouped by book |
| POST | `/import` | `{ books: [...] }` → `{ created, updated, errors }` |
| GET | `/export` | everything, in import format |
