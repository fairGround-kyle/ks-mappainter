# mappainter-api

The Cloud Run API behind MC Map Painter: workspaces, the image library, per-user profiles and live
session tokens. Nothing is deployed yet (#57).

```sh
export NODE_AUTH_TOKEN=$(gh auth token)   # needs read:packages, for @fairground-co/*
npm ci
npx tsc --noEmit
npm test        # needs a local PostgreSQL 18 where you are a superuser; see below
npm run build   # dist/main.js, dist/migrate.js and dist/migrate-mcmappainter.js
```

The tests use `DATABASE_URL`, or the socket in `/var/run/postgresql` without it. They fail, not
skip, when there is no server. They also need `pg_dump` 18 on PATH. Each run makes a scratch database and roles, and drops them.

## Endpoints

| | |
|---|---|
| `GET /api/health`, `GET /api/version` | Health is 503 unless the database is open at this build's schema release. |
| `GET, POST /api/workspaces` | A client may choose the `id`, a lowercase UUID. |
| `GET, PUT, DELETE /api/workspaces/:id` | `PUT` replaces every project setting. It must name the revision it was based on, in `If-Match: "3"` or as `revision`: 428 without one, 409 with the current workspace if it is stale. `DELETE` is for the owner or an admin, and checks `If-Match` if it is sent. |
| `GET /api/me` | `{ signedIn, isGuest, canWrite, isAdmin, role }` for the caller, with or without a token. `role` is `editor`, `admin` or null. Someone signed in, not a guest, who cannot write also gets a `reason`: `unverified_email` (no verified address to look up, which is usual with GitHub) or `not_listed`. |
| `GET /api/editors`, `PUT, DELETE /api/editors/:principal` | The allowlist, for admins only. A principal is an email address or `github:<numeric user id>`. `PUT` takes `{ "role": "editor" \| "admin", "note"?: "…" }`; leaving out `note` keeps it. `DELETE` also ends the person's live sessions, and says in `liveSessions` whether that is `ended`, `none` (they never used the API) or `until_expiry` (up to an hour). An admin cannot remove or demote themselves, nor the last admin on the list: 409. |
| `GET, POST /api/images` | `POST` takes the raw file, at most 10 MiB, and `?filename=`. |
| `GET /api/images/:id/blob` | |
| `GET, PUT, PATCH /api/profile` | Always the caller's own. `PUT` replaces all of it; `PATCH` changes only the fields and `bookmarks`/`views` entries it names (null removes an entry). `GET` also says `isAdmin` and `exists` (whether a profile has ever been written). |
| `POST /api/live/workspace/:id/session` | A token for `@fairground-co/live/presence`: read-write for editors, read-only for guests. 404 if there is no such workspace; 403 `access_removed` for anyone else signed in. |

Errors are `{ "error": "<code>", "message": "…" }`.

**Who may do what.** Send a Firebase ID token as `Authorization: Bearer …`. To write, or to
have a profile, a person must sign in with Google or GitHub **and** be on the allowlist, the
`allowed_editors` table, which is read again on every such request. Everyone else can only read
workspaces and images. The refusals are 401 `sign_in_required`, 403 `read_only` for a guest and 403
`not_allowed` for anyone else signed in. A token that is not valid gets 401.

An entry on the allowlist is one of two things:

- **An email address.** It is matched only when the token says `email_verified`. Firebase does not treat
  GitHub's addresses as verified, so in practice this is for people who sign in with Google.
- **`github:<id>`, a GitHub user id.** It is matched only when the person signed in with GitHub, against
  the id in the verified token. It is the number, never the login: a login can be renamed, and then
  taken by someone else.

**To add someone who signs in with GitHub**, before or after their first visit, look up their id and
add it as an admin:

```sh
gh api users/<login> --jq .id          # 583231
curl -X PUT "$API/api/editors/github:583231" -H "Authorization: Bearer $ID_TOKEN" -d '{"role":"editor","note":"octocat"}'
```

Put the login in `note`, because the list cannot show it. A person may have both kinds of entry and gets
the higher role. To shut them out, remove both.

**The first admin.** Name them when the database is created (see below), or put a Firebase uid in
`ADMIN_UIDS`: such a user is an admin whatever the list says, and can add others through
`PUT /api/editors/:principal`. Remove the uid again once the list has an admin. With neither, nobody can
write.

**Ending live sessions** when an editor is removed needs `LIVE_DATABASE_URL`, the URL of this app's
own Realtime Database instance. Without it, or if the write fails, the removal still stands and a
session that is already open lasts until its token expires.

**Telling open tabs about changes** uses the same database. After a `POST` or `PUT` commits, the API
raises `workspaceRev/{id}`: always higher than it was, and at least the workspace's revision, so a
client fetches again whenever it moves and does not read it as the revision. A `DELETE` removes it. A
live session for the workspace may read it, and no client may write it. One instance writes for one
workspace at a time. Each write, like the one that ends live sessions, is waited for at most
3 seconds, and a failure is only logged: the change stands, and a tab catches up at the next one.

The rules are in `../firebase/fg-labs-mappainter.database.rules.json`, and `../firebase.json` names
the instance and the Hosting site (`fairGround-co/ops` → `docs/labs-hosting.md`). `../firebase/database.rules.json` is
the old `mcmappainter` project's. Neither is deployed by CI.

**Same origin only.** The API sends no CORS headers, and the app loads images with
`crossOrigin="anonymous"` to read their pixels. So serve `/api/**` from the page's own origin: through the
Firebase Hosting rewrite in production, and the Vite dev proxy locally (to port 8080).

## Schema

`src/db/schema.ts`; run `npm run db:generate` after a change and add the migration to a new release
in `src/db/release.ts`. `workspaces` holds shared project settings and nothing about how one person
looks at them; that is `user_profiles`, where row-level security limits the API to the caller's row.

`node dist/migrate.js upgrade` leaves the database closed to the API until `node dist/migrate.js
reopen`. Both take `DATABASE_URL` with the migrator's login.

To name the first admins, give the upgrade that creates the allowlist (`2026-12-31.2`)
`--choices=choices.json`, holding `{ "initialAdmins": ["name@example.com"] }`. Later upgrades ignore it.
The upgrade to `2026-12-31.3` likewise takes `"initialGithubAdmins": ["github:583231"]`. A new database
runs both, so one file may hold both lists.

**Upgrading a database already in use needs a backup**, taken after the database closes. Set one of
these; with neither, the upgrade is refused and nothing changes:

- `BACKUP_DIR`: writes a `pg_dump` there and checks that it can be read. `pg_dump` 18 must be on PATH.
  The API image does not have it, so run this from an operator's machine, and keep the file.
- `BACKUP_COMMAND`: a shell command that starts a new backup, waits for it, and prints its id as the
  last line. For the shared instance, the org's backup job (`fairGround-co/ops` → `docs/db-backups.md`):

  ```sh
  BACKUP_COMMAND="gcloud run jobs execute fg-db-backup --project=fairground-db --region=us-west1 --wait --format='value(metadata.name)'"
  ```

  This has not been run against AlloyDB yet; check that the job's log shows a new dump of `mappainter`.

If a backup fails, the database stays closed: run `upgrade` again, or `reopen` to let the old API resume.

## Copying the old data

`scripts/migrate-mcmappainter.ts` copies the workspaces and images of the old `mcmappainter` project,
once, for #57. Export its Realtime Database as JSON (all of it, or `/workspaces`), then from `server/`:

```sh
npm run build
node dist/migrate-mcmappainter.js --backup export.json --dry-run   # checks everything, writes nothing
DATABASE_URL=… ASSETS_BUCKET=fg-labs-mappainter-assets node dist/migrate-mcmappainter.js --backup export.json
```

`DATABASE_URL` needs the same rights as the API's login, and the schema must be open (`migrate reopen`).
Images come from `../images`, or `--images-dir`. Keep the export out of git.

- **If any record is invalid or its image is missing, it lists them all and writes nothing.**
- **It can be run again.** New ids are derived from the old ones, so what is already there stays as it
  is, edits included. A workspace deleted since would come back.
- **It prints** the old and new id of each workspace, the counts, and how many workspaces are linked to
  their image. It exits with 1 if a link differs.
- **Migrated workspaces have no owner**, so only an admin can delete them. The old owner's GitHub login
  is shown in the printed list and not stored.
