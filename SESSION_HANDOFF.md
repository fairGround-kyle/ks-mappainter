# Session handoff — current state

*Updated 2026-12-31. This file points at the issue list; it never carries a parallel
backlog (ops `AGENTS.md` coordination rule 1). If it disagrees with the board, the board
is right.*

Board: **[MC Map Painter, Project #7](https://github.com/users/fairGround-co/projects/7)**.

## Direction: epic #51

Kyle's decisions of 2026-12-31 are recorded in #51. In short:

- **The repo stays at `fairGround-kyle/ks-mappainter`.** The transfer to `fairGround-co` (#52)
  was closed as not planned.
- **Phase 1** keeps the canvas engine and vanilla UI and replaces the backend: Postgres
  behind a `mappainter-api` service, a storage bucket for images, and
  `@fairground-co/live/presence`, all in the `fairground-labs` sandbox.
- **Phase 2** is the React + `@fairground-co/core` rewrite (#4–#6).
- The earlier Firestore + Firebase Storage plan (#37–#45) and PR #50 are closed.

## Where the repo stands

- **#54 is done in PR #58:** Vite + TypeScript + Vitest, with `index.html` split into modules
  under `src/`. Behaviour is unchanged. The layout and commands are in `AGENTS.md`.
- **#55 adds `server/` (`mappainter-api`) and `src/storage/api-adapter.ts`.** Nothing is
  deployed. The app uses the API only when the page sets `window.__MCMP_API__`
  (`src/config.ts`), which GitHub Pages does not. Commands and endpoints: `server/README.md`.
- `server/` is its own package because it needs the private registry. Keep `@fairground-co/*`
  out of the root `package.json` until #57: the Pages deploy has no token for it.
- **#59 adds Google sign-in and profile sync** for the API mode. `src/state/profile-sync.ts` holds the
  save rules (debounced; `PATCH /api/profile` with only what changed; unsent changes per tab); `src/workspace/profile-sync.ts` connects them to
  the UI. Not tried against a real Firebase project. The Google, GitHub, LP Microsoft Entra and
  Anonymous providers are already enabled on `fairground-labs`; the Hosting site's authorized domain
  and #53/#57 remain.
- **#62 adds the editor allowlist** (`allowed_editors`): who may write in the API mode, checked on every
  request. A signed-in person who is not on it has the session role `viewer`. #53 has to name the first
  admin; how, and how to back up before an upgrade, is in `server/README.md`. The backup through the
  org's Cloud Run job and the revocation against a real Realtime Database are untried.
- **#63 lets the allowlist hold GitHub user ids** (`github:<number>`) beside email addresses, for editors
  who sign in only with GitHub. Before the cutover (#57), look up each one's id and add it
  (`server/README.md`). Not tried against a real Firebase GitHub sign-in yet: check on
  `fairground-labs` that the token has `firebase.identities["github.com"]`.
- **#56 part 1 is the server side:** the API publishes `workspaceRev/{id}`, and
  `firebase/fg-labs-mappainter.database.rules.json` and `firebase.json` exist. Nothing is deployed.
- The live backend is still the `mcmappainter` Firebase project, and images are still committed to
  `images/`.
- Still deployed at https://fairground-kyle.github.io/ks-mappainter/. Pages now publishes the
  built `dist/`.
- **No automated review gates.** `deploy.yml` runs the tests on pushes to `main`, but nothing
  runs on PRs.

## What comes next

- **#53** — provision the `fairground-labs` sandbox. No longer waits on #52.
- **#56 part 2** — live presence in the app. Implement `LivePresence` from `src/storage/types.ts`;
  the API adapter's is empty. Pass `baseUrl: `${config.baseUrl}/api`` to `createLiveApi`. Listen to
  `workspaceRev/{id}` and call the adapter's `store.refresh(id)` whenever it moves (it is not the
  revision number; null means deleted).
  Until then an open tab sees a collaborator's change only after its own save is refused. The
  Firebase adapter also leaves the old presence listener running after "Make a copy…"; replacing it
  fixes that. It needs `@fairground-co/live` in the root package, so it waits for #57. Set
  `LIVE_DATABASE_URL` on the API when the instance exists (#53).
- **#57** — migrate the data and images, cut over, retire the old project. Old `ws_…` ids need new
  UUIDs, and a migrated workspace with no `owner_uid` can be deleted only by an admin.
- **#48** — the README still describes a token flow the app does not have.

`src/workspace/cloud.ts` is the one place that picks a backend. Shared settings
(`src/state/project-settings.ts`) are saved with the workspace; per-user settings
(`src/state/ui-settings.ts`) must never be.

**Do not start #11** (release-please) before #34. The app's own image commits are in the
history release-please would read.

## Still blocked

**#46 — this repo cannot consume the private `fairGround-co/ops` CI actions.** It blocks **#9**,
**#10** and **#12**. Transferring the repo was the planned fix; with #52 closed, making the repo
private would not be enough on its own, because it stays in a different account from `ops`.
Vendoring the actions is not an option (OPS-28).

The repo must stay public until images leave git: `rawUrl` (`src/workspace/images.ts`) loads
the image library unauthenticated from `raw.githubusercontent.com`.

## Org conventions this repo is current on

- **OPS-29** — `KS` prefix minted and used; registration in ops is `ops#42` (open).
- **OPS-31** — numeric-position insertion, numbers taken from `main` *and* open PRs.
- **OPS-32** — propagation issues filed in ops rather than edits to it: `ops#42`, `ops#45`.
- **OPS-28** — no shared mechanism forked or vendored here. Consuming them is blocked
  (#46) rather than worked around.
- **OPS-35** — the inventory row refresh is `ops#42`.

Not yet current on: conventional-commit enforcement (#9, blocked), release-please (#11),
the supersession gate (#10, blocked).

## References

- Rules: `AGENTS.md` → `fairGround-co/ops` → `AGENTS.md`
- Design system: `fairGround-co/design-system` → `docs/consuming.md`
- Decisions migration traps: `fairGround-co/ops` → `docs/decisions-migration-playbook.md`
- Graduation candidates from this app's UI: `design-system#37`–`#43`
