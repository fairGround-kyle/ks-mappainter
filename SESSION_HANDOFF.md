# Session handoff — current state

*Updated 2027-01-02. This file points at the issue list; it never carries a parallel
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

- **The code for Phase 1 is complete** with #56 part 2 and the #57 changes: the app uses
  `mappainter-api` and `@fairground-co/live/presence` by default, and nothing in it writes to GitHub.
- **The sandbox exists** (#53): Hosting site, database (10 connections), Realtime Database with its
  rules, bucket and service accounts.
- **Nothing is deployed there yet, and no data is copied.** The old site,
  https://fairground-kyle.github.io/ks-mappainter/, still serves its last build from the
  `mcmappainter` Firebase project and `images/` on `main`. https://labs.fairground.consulting/mappainter/
  still redirects to it.
- **Not tried against real Firebase:** sign-in (popup and redirect), a live session between two
  browsers, the refresh ping, and ending the session of a removed editor.
- **No automated review gates, and no workflows at all.** Run the checks in `AGENTS.md` yourself.

## What comes next: finishing #57

1. Create the schema and seed the editor list. The first admins and the backup are in
   `server/README.md`; who they are is on #53.
2. Export the old database. It needs an account with access to the `mcmappainter` project; on #53 one
   was refused.
3. Copy the data: `server/README.md`, "Copying the old data". Use `--dry-run` first: the script has
   not met the real export.
4. Deploy the API (`server/deploy/cloud-run-api.yaml`), then the page
   (`firebase deploy --only hosting:fg-labs-mappainter --project fairground-labs`).
5. Kyle smoke-tests the new site. Point the Labs redirect at it.
6. Only after Kyle approves: take down GitHub Pages and the `mcmappainter` project, and remove
   `images/` and `firebase/database.rules.json`. Kyle still has to decide about the six images in
   `images/` and whether to purge them from git history, and record it as a `KS-n` (#34).

Known limits of the live layer: someone signed in but not on the editor list gets no live updates
(the API gives them no session), and the workspace menu cannot show who is in other workspaces.

`src/workspace/cloud.ts` is the one place that connects a backend. Shared settings
(`src/state/project-settings.ts`) are saved with the workspace; per-user settings
(`src/state/ui-settings.ts`) must never be.

After that, Phase 2 is the React rewrite (#4–#6). #11 (release-please) no longer waits for the app's
own image commits to stop, but they are still in the history it would read.

## Still blocked

**#46 — this repo cannot consume the private `fairGround-co/ops` CI actions.** It blocks **#9**,
**#10** and **#12**. Transferring the repo was the planned fix; with #52 closed, making the repo
private would not be enough on its own, because it stays in a different account from `ops`.
Vendoring the actions is not an option (OPS-28).

The repo must stay public while the old site is up: that site loads its images unauthenticated from
`raw.githubusercontent.com`.

## Org conventions this repo is current on

- **OPS-29** — `KS` prefix minted and used; registration in ops is `fairGround-co/ops#42` (open).
- **OPS-31** — numeric-position insertion, numbers taken from `main` *and* open PRs.
- **OPS-32** — propagation issues filed in ops rather than edits to it: `fairGround-co/ops#42`,
  `fairGround-co/ops#45`.
- **OPS-28** — no shared mechanism forked or vendored here. Consuming them is blocked
  (#46) rather than worked around.
- **OPS-35** — the inventory row refresh is `fairGround-co/ops#42`.

Not yet current on: conventional-commit enforcement (#9, blocked), release-please (#11),
the supersession gate (#10, blocked).

## References

- Rules: `AGENTS.md` → `fairGround-co/ops` → `AGENTS.md`
- Design system: `fairGround-co/design-system` → `docs/consuming.md`
- Decisions migration traps: `fairGround-co/ops` → `docs/decisions-migration-playbook.md`
- Graduation candidates from this app's UI: `fairGround-co/design-system#37`–`#43`
