# mappainter-api

The Cloud Run API behind MC Map Painter: workspaces, the image library, per-user profiles and live
session tokens. It is a package of its own so that the root `npm ci` needs no private registry.
Nothing is deployed yet (#53, #57).

```sh
export NODE_AUTH_TOKEN=$(gh auth token)   # needs read:packages, for @fairground-co/*
npm ci
npx tsc --noEmit
npm test        # needs a local PostgreSQL 18 where you are a superuser; see below
npm run build   # dist/main.js and dist/migrate.js
```

The tests use `DATABASE_URL`, or the socket in `/var/run/postgresql` without it. They fail, not
skip, when there is no server. Each run makes a scratch database and roles, and drops them.

## Endpoints

| | |
|---|---|
| `GET /api/health`, `GET /api/version` | Health is 503 unless the database is open at this build's schema release. |
| `GET, POST /api/workspaces` | A client may choose the `id`, a lowercase UUID. |
| `GET, PUT, DELETE /api/workspaces/:id` | `PUT` replaces every project setting. It must name the revision it was based on, in `If-Match: "3"` or as `revision`: 428 without one, 409 with the current workspace if it is stale. `DELETE` is for the owner or an admin, and checks `If-Match` if it is sent. |
| `GET, POST /api/images` | `POST` takes the raw file, at most 10 MiB, and `?filename=`. |
| `GET /api/images/:id/blob` | |
| `GET, PUT, PATCH /api/profile` | Always the caller's own. `PUT` replaces all of it; `PATCH` changes only the fields and `bookmarks`/`views` entries it names (null removes an entry). `GET` also says `isAdmin` (whether the caller is in `ADMIN_UIDS`) and `exists` (whether a profile has ever been written). |
| `POST /api/live/workspace/:id/session` | A token for `@fairground-co/live/presence`. |

Errors are `{ "error": "<code>", "message": "…" }`.

**Who may do what.** Send a Firebase ID token as `Authorization: Bearer …`. People signed in with
Google or GitHub can write. Everyone else, with or without a token, can only read workspaces and
images; a live session needs a token, and a guest's is read-only. A token that is not valid gets 401.

**Same origin only.** The API sends no CORS headers, and the app loads images with
`crossOrigin="anonymous"` to read their pixels. So serve `/api/**` from the page's own origin and set
`baseUrl: ''` in `window.__MCMP_API__`: a Firebase Hosting rewrite in production, or a Vite dev proxy
(`server.proxy`) locally.

## Schema

`src/db/schema.ts`; run `npm run db:generate` after a change and add the migration to a new release
in `src/db/release.ts`. `workspaces` holds shared project settings and nothing about how one person
looks at them; that is `user_profiles`, where row-level security limits the API to the caller's row.

`node dist/migrate.js upgrade` leaves the database closed to the API until `node dist/migrate.js
reopen`. Both take `DATABASE_URL` with the migrator's login. After the first install, db-kit
refuses to upgrade without a `backup` hook, which the next release has to add.
