# Changelog

Conventional commits from 2026-08-22 onward. Automated versioning (release-please) is #11,
which depends on that history being parseable — so entries before it are hand-written.

Note that the version string the deployed app shows today (`v1.0.<N>` in the header badge)
is a **build number**, not a release: `npm run build` computes it from `git rev-list --count
HEAD`. It moves on docs commits and cannot express a breaking change.
Replacing it is #11.

## 2027-01-02 — The app moves to `mappainter-api`, with live presence (#56, #57)

The code for the move. The new site, https://fg-labs-mappainter.web.app/, is deployed and the old data
copied separately. Until then the old site stays up as it is.

- **The app uses `mappainter-api` by default**, in the `fairground-labs` project. Editing needs a place
  on the editor list; anyone can look around as a guest.
- **A change someone else saves now appears at once**, without losing your zoom, position or selected
  column. If someone deletes the workspace, the app says so and keeps what is on screen.
- **Cursors and the online list use `@fairground-co/live/presence`.** Two tabs of one account count as
  two. People who sign in with Google are shown with their picture.
- **Losing edit access shows at once**: the app turns view-only and says why.
- **The app no longer writes to GitHub** (#34). Images go to a storage bucket. Sign-in asks GitHub for
  no repository access, so it may ask you to approve the app again, and the old token is deleted from the
  browser.
- **Names and pictures from other people are escaped** before they are put into the page.
- **The workspace menu no longer shows who is in the other workspaces.** The database lets people read
  only the workspace they have open.
- **Removed the GitHub Pages deploy workflow** and the old Firebase adapter. `npm run build` now stamps
  the build number, and fails if Yjs or Firestore reaches the bundle.
- **Added a script that copies the old workspaces and images**, and can be run again safely.
- **Rewrote the README** for the new sign-in, hosting and development setup (#48).

## 2026-12-31 — Editors by GitHub user id (#63)

Applies only where the app uses `mappainter-api`; the live site is unchanged.

- **An admin can add someone by GitHub user id**, as `github:<number>`, so people who sign in only with
  GitHub can be editors. Email entries still work, and only for verified addresses.
- **`/api/editors` entries have a `principal`** in place of `email`, and a path that is neither kind is
  refused as `invalid_principal`.
- **A view-only person is told why as soon as they sign in**, with advice for how they signed in, and the
  header badge says "view-only". `GET /api/me` now gives the `reason`.
- **Schema release `2026-12-31.3`** keeps existing entries, renames the column and accepts only plain ASCII.

## 2026-12-31 — Workspace revision ping and sandbox database rules (#56, part 1)

Server and configuration only; nothing is deployed and the live site is unchanged.

- **Creating or saving a workspace raises `workspaceRev/{id}`** in the Realtime Database, and
  deleting it removes the entry. The app does not listen yet.
- **Removing an editor no longer waits on an unreachable Realtime Database** for more than 3 seconds.
- **Added rules for the `fg-labs-mappainter` database** (presence and the revision ping only) and a
  `firebase.json` that names it and the Hosting site.
- **A failed `pg_dump` backup no longer leaves a partial `.dump` file behind.**

## 2026-12-31 — Editor allowlist (#62)

Applies only where the app uses `mappainter-api`; the live site is unchanged.

- **Only people on an allowlist can write.** It is a PostgreSQL table, checked on every write and
  profile request. Before, anyone with a Google or GitHub account could write.
- **Admins manage the list** through `/api/editors`. Removing someone also ends their live sessions.
- **A signed-in person who is not on the list sees a view-only app**, and the account panel says why.
  The app learns this from the new `GET /api/me`.
- **A live session answers 403 when access was removed**, and 404 only when the workspace is gone.
- **Schema release `2026-12-31.2`.** `migrate upgrade` now takes a backup first, set by `BACKUP_DIR`
  or `BACKUP_COMMAND`.

## 2026-12-31 — Google sign-in and profile sync (#59)

Applies only where the app uses `mappainter-api`; the live site is unchanged.

- **Added "Sign in with Google".** A Google user is shown by their Google name and never takes on a
  GitHub login left in the browser.
- **Your settings follow you:** display name, cursor colour, teleport height, bookmarks (now kept per
  workspace) and each workspace's view are loaded at sign-in and saved a moment after they change.
  Signing in as someone else does not carry the last account's settings over.
- **Admins (`ADMIN_UIDS`) can use the Delete button.** `GET /api/profile` now returns `isAdmin`.

## 2026-12-31 — `mappainter-api` (#55)

The new backend, not deployed yet. The live site still uses Firebase and behaves the same.

- **Added `server/`, a Cloud Run API** on PostgreSQL: workspaces, the image library, per-user
  profiles and live session tokens. See `server/README.md`.
- **A stale save is refused** (`409`) instead of overwriting a collaborator's change.
- **UI settings have their own table**, `user_profiles`, where row-level security keeps each
  person to their own row.
- **Images go to a storage bucket**, not to git. Sign-in asks GitHub for no scope and stores no
  token; connecting to the API also deletes the old `mcmp_gh_token`.
- **The app can use the API** when the page sets `window.__MCMP_API__`. GitHub Pages does not.

## 2026-12-31 — Vite build and ES modules (#54)

First step of the #51 migration. The app looks and behaves the same.

- **Added Vite, TypeScript and Vitest.** `npm run dev`, `npm test` and `npm run build`. Opening
  `index.html` directly no longer works.
- **Split the 2,055-line `index.html` into modules under `src/`.** The dithering engine is
  unchanged; tests compare it with output captured from the old page.
- **Separated shared project settings from per-user UI settings**, so a collaborator's save
  cannot overwrite your zoom, selection, name or colour.
- **Put Firebase behind storage, presence and auth interfaces** (`src/storage/types.ts`) for
  #55 and #56 to implement. The live backend has not changed.
- **GitHub Pages now publishes the built `dist/`**, after running the tests. `palette.json`,
  `examples/` and `images/` are no longer served from the site.

## 2026-08-22 — The repo becomes governable (#8)

The first change of the platform migration. No application code was touched.

- **Added the standard agent doc set.** `AGENTS.md` is canonical for this repo, with
  `CLAUDE.md` and `GEMINI.md` as thin pointers carrying no rules of their own.
  `PROJECT_BRIEF.md` states what the app is and where it is going;
  `SESSION_HANDOFF.md` carries current state.
- **`AGENTS.md` deliberately does not copy the org rules.** It points at
  `fairGround-co/ops` → `AGENTS.md` instead. A copy per repo is a fork that drifts, and
  OPS-32 exists because propagating a change to N copies is what does not happen
  (`KS-1`).
- **Opened `DECISIONS.md` with the `KS` prefix**, recording the four decisions that shape
  the migration: the governance adoption (`KS-1`), the full React rewrite (`KS-2`),
  core's neutral tier with no `ks-theme` (`KS-3`), and the graduation-candidate route for
  this app's novel UI (`KS-4`). Prefix registration in ops is `fairGround-co/ops#42`.
- **Documented the repo's hazards where an agent will actually find them** — the app
  committing user images to its own `main`, the `public_repo` OAuth token in
  `localStorage`, the repo's public visibility being load-bearing for the image library,
  and Firestore being misprovisioned in Datastore mode.

### Known gap this change does not close

This repo is **public** and `ops` is **private**, so it cannot resolve the shared CI
actions — `access_level: user` is already maximal and still does not reach a public
consumer. The governance substrate is therefore adopted as **rules** before it can be
adopted as **mechanism**, and this repo currently has no automated review gates at all.
Tracked as #46, blocking #9, #10 and #12. Vendoring the actions would be the fork OPS-28
forbids and is explicitly not the answer.
