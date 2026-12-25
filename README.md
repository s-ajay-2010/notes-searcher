# Notes Searcher

Find which book has the chapter you need. Books are grouped **CBSE** / **JEE (Main, Advanced, PYQs)** → subject → book,
each listing its chapters in order. Seeded with the 13 Narayana JEE Advanced Class XI volumes (Chemistry I–V,
Physics I–IV, Mathematics I–IV).

- **Search** – full-text across chapter titles, book titles and subjects (FTS5, stemming, prefix matching, so
  `thermo physics` finds *Thermodynamics* in Physics Vol IV), with a typo-tolerant fallback (`elipse` → *Ellipse*).
- **Add / edit / delete** books in the UI, or **import** any number of JSON files (drag and drop), or paste JSON.
- **Accounts and roles** – every page and API call needs a sign-in with **Hack Club**. New accounts have no access until
  an admin approves them (see below).

## Who can do what

Admins open **Users** in the top bar to change these or to ban someone. Changes apply immediately, also to people who
are already signed in. Admins can't change their own access, so there is always at least one.

| Role | Can |
| --- | --- |
| No access (`pending`) | sign in, but see nothing |
| Viewer | see, search and export books |
| Editor | also add, edit, delete and import books |
| Admin | also manage users |
| *Banned* | nothing; all their sessions end and they can't sign in |

### Sign in with Hack Club

Create an app at [auth.hackclub.com](https://auth.hackclub.com) with the scopes `openid profile email` and the redirect
URI `https://<your site>/api/auth/hackclub/callback`. Set `HACKCLUB_CLIENT_ID`, `HACKCLUB_CLIENT_SECRET`, `APP_URL`
(`https://<your site>`, no slash at the end) and `ADMIN_EMAIL` (your own Hack Club account's email), then redeploy.

While the site has no admin, whoever signs in with `ADMIN_EMAIL` becomes the admin. After that it does nothing. The Android
app signs in the same way, through the browser.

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
- Signs in with Hack Club, like the website; JSON import works too.

### Signing the Android app

Android only installs an update signed with the same key as the installed app. Releases are published only when signed
with a private key held in the repo's secrets; the debug key in this repo is public, so anyone could sign with it. To set
one up (keep `release.jks` and its password somewhere safe: without them you can't update the app):

```bash
keytool -genkeypair -keystore release.jks -alias notes -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Notes Searcher"
```

```bash
base64 -w0 release.jks | gh secret set SIGNING_KEYSTORE_B64
```

Then run `gh secret set` for `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_PASSWORD` (the same password) and
`SIGNING_KEY_ALIAS` (`notes`). Without these, CI still builds the APK, but only as a debug-signed download on the workflow
run. Switching from the debug key needs one uninstall and reinstall; sync first, because uninstalling deletes unsent changes.

## Stack

- **Backend:** TypeScript, [Hono](https://hono.dev) — runs as a Vercel function (`api/index.ts`) or a local Node server (`server/dev.ts`).
- **Database:** libSQL / SQLite — a local file in development, [Turso](https://turso.tech) in production.
- **Frontend:** React + Vite.

## Run locally

```bash
npm install
npm test           # access control, sign-in and sync tests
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
`STORAGE_TURSO_DATABASE_URL` / `STORAGE_TURSO_AUTH_TOKEN` give every deployment its own separate database, empty
or copied from the main one (so later changes would vanish on each redeploy). For production set both:

- `TURSO_DATABASE_URL` — the main database's `libsql://…` address
- `TURSO_AUTH_TOKEN` — a token for that database (Turso dashboard → the database → Create token; mark it Sensitive)

These take precedence over the integration's pair. Tables and seed data are created on the first request, and the
runtime log line `[db] <host> (url from …, token from …)` shows which database is in use. Production refuses to
start on anything but that pair, and without a database the API answers 503 rather than keeping accounts or books anywhere temporary.

## API

All under `/api`; everything except `/auth/*` needs the session (cookie, or `Authorization: Bearer`) and the role shown above.

| Method | Path | |
| --- | --- | --- |
| GET | `/auth/me` | current user, whether sign-in is set up |
| POST | `/auth/logout` | ends this session |
| POST | `/auth/app` | Android: `{ code, verifier }` → session token |
| GET | `/auth/hackclub` | starts Hack Club sign-in |
| GET / PATCH | `/admin/users`, `/admin/users/:id` | list users / `{ role?, banned? }` |
| GET | `/books` | all books with chapters |
| POST / PUT / DELETE | `/books`, `/books/:id` | create / update / delete a book |
| GET | `/search?q=&exam=&subject=` | results grouped by book |
| POST | `/import` | `{ books: [...] }` → `{ created, updated, errors }` |
| GET | `/export` | everything, in import format |
