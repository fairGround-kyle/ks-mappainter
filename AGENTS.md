# AGENTS.md — operating rules for ALL developer-agents in this repo

Both **Claude Code** and **Antigravity** MUST read this before any action. Tool-native
files (`CLAUDE.md`, `GEMINI.md`) only point here — this is the canonical source *for this
repo*. See `PROJECT_BRIEF.md` for what the app is and `SESSION_HANDOFF.md` for current
state.

## The org rules are not in this file

**`fairGround-co/ops` → `AGENTS.md` is canonical for the whole org** — branching,
coordination, the GitHub PM substrate, versioning, the reuse gate, the `Never` list. Read
it before acting. It is a **private** repo; if you cannot read it, say so rather than
guessing at the rules.

This file deliberately does **not** restate those rules. A copy in every repo is a fork
that drifts, and OPS-32 exists because propagating a change to N copies is exactly what
does not happen. What follows is only what is specific to `ks-mappainter`.

Design-system rules live in **`fairGround-co/design-system` → `docs/consuming.md`**.

## What this repo is

A single-page Minecraft map-art build guide: load an image, dither it against the
Minecraft map palette, and get a per-block build guide plus survival-mode navigation
tools. It is hosted on Firebase Hosting, site `fg-labs-mappainter` in the `fairground-labs`
project: https://fg-labs-mappainter.web.app/. The rules for that shared project are in
`fairGround-co/ops` → `docs/labs-hosting.md`.

It is **Kyle's personal utility** (the `ks-` prefix), not a fairGround product or client
work. That matters for one live decision: it consumes the design system's **neutral
reference tier only** — no `data-brand`, no theme package (`KS-3`).

## Decisions are `KS-n`

This repo's log is `DECISIONS.md`, prefix **`KS`**, registered per OPS-29 (`fairGround-co/ops#42`).

- Cite decisions **with their prefix** — `KS-3`, `OPS-28`, `DS-19`. Never a bare `#n`,
  which in prose means an *issue*. Never `D-n`, which is retired and resolves to two
  different logs.
- Take your number from **`origin/main` and `gh pr list`**, not from your worktree.
  Checking `main` alone is measurably insufficient (OPS-31).
- **Insert in numeric position; never append.** Append-only governs content, not file
  position.
- Before citing an entry, **grep the file for its number** — an entry reading
  authoritatively is not evidence it is live.
- Read `fairGround-co/ops` → `docs/decisions-migration-playbook.md` before doing anything
  structural to this file. Ten traps, every one measured.

## Cross-repo references need the owner and repo name

`fairGround-co/design-system#38`, `fairGround-co/ops#42`, `fairGround-kyle/ks-mappainter#40`. **Never a bare
`#38`.** Without the owner, GitHub makes no link.

This is not stylistic. This repo and `design-system` both have issues in the 37–45 range,
and a bare number silently resolves to whichever repo you are reading it in. It has
already produced wrong links in this repo's own issue bodies once.

## ⚠️ This repo is PUBLIC and cannot consume the shared CI actions

A workflow in a **public** repo cannot resolve an action stored in a **private** repo, and
`ops` is private with `access_level: user` already maximal. So the OPS-28 pattern —
"consuming repos keep thin `@main` callers" — **does not currently work here**.

- Tracked as **#46**; it blocks #9, #10 and #12.
- **Do not vendor the actions to work around it.** That is the fork OPS-28 forbids, and a
  silently diverged guard is worse than no guard.
- Full analysis: `ops` → `docs/decisions-migration-playbook.md` §0.

Until #46 is decided, this repo has **no automated review gates**. Branch protection
requires a PR but requires zero approvals and zero status checks, and `enforce_admins` is
false. Act accordingly: the discipline is manual, so it is on you.

## Repo layout

```
index.html    page markup + the /*BUILD*/ marker; loads src/main.ts
src/          the app, as TypeScript ES modules
  engine/     palette, CIELAB matching, dithering — no DOM
  state/      project-settings (shared), ui-settings (per user), session (this tab)
  storage/    store/presence/auth interfaces; the API adapter, live presence, the local fallback
  viewport/   canvas, minimap, pan/zoom
  ui/         sidebar, panels, menus
  workspace/  open/save/autosave, image library, cloud connection
tests/        Vitest unit tests
server/       mappainter-api (Cloud Run + PostgreSQL), its own npm package — see server/README.md
  scripts/    migrate-mcmappainter.ts, the one-time copy of the old data
palette.json  the Minecraft map-colour palette — DATA, not code
firebase/     RTDB rules: fg-labs-mappainter.database.rules.json (deployed through firebase.json)
              and database.rules.json (the old mcmappainter project)
examples/     regression fixtures + a legacy palette
images/       the old site's image library — see hazard 1
```

The toolchain is Vite + TypeScript + Vitest. There is no React UI yet; `react` is installed only
because `@fairground-co/live` needs it.

```
export NODE_AUTH_TOKEN=$(gh auth token)   # needs read:packages, for @fairground-co/*
npm ci
npm run dev         dev server; sends /api to a mappainter-api on 127.0.0.1:8080
npx tsc --noEmit    type check
npm test            unit tests, one of which builds the app
npm run build       writes dist/
```

`server/` has its own copy of the same commands and needs a local PostgreSQL 18. There are no
GitHub workflows: nothing tests or deploys on push, so run both sets yourself. Keep the token out of
`.npmrc`, which is tracked.

## Repo-specific hazards

1. **The old GitHub Pages site is still up as the fallback**, at
   https://fairground-kyle.github.io/ks-mappainter/. It loads `images/*.png` from `main` and uses the
   `mcmappainter` Firebase project. Keep `images/` and `firebase/database.rules.json` until Kyle
   approves retiring it (#57). Nothing in the app reads or writes either.

2. **Import only `/presence` and `/protocol` from `@fairground-co/live`** in the app. `/doc` brings in
   Yjs and Firestore. The build fails if either reaches the bundle (`vite.config.ts`).

3. **The Realtime Database is `fg-labs-mappainter`.** `fairground-labs-default-rtdb` is reserved for
   other apps: never read it, write it or deploy rules to it.

4. **`workspaceRev/{id}` is a change counter, not the workspace's revision.** Fetch the workspace
   again when it moves; null means deleted (`src/storage/live-presence.ts`).

5. **Anything another person sent is text, never markup**: use `escapeHtml` (`src/ui/status.ts`)
   before putting it in `innerHTML`.

6. **Conventional commits are manual discipline** (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`,
   `!` for breaking). The enforcing hook is #9, which is blocked by #46, and release-please (#11)
   needs a history it can parse.

## Versioning today

`npm run build` stamps `v1.0.<git rev-list --count HEAD>` into the `/*BUILD*/` marker of
`dist/index.html`. That is a **build number, not a version**: it moves on docs commits, it cannot
express a breaking change, and it is recorded nowhere. It needs a full clone. Replacing it with
release-please is #11.

## Before you finish

Follow ops' `AGENTS.md` "Before you finish", and specifically for this repo:

- Update `CHANGELOG.md`; refresh `SESSION_HANDOFF.md`.
- Add a `KS-n` entry if you settled an architecture question — numbered per the rules above.
- Open a PR referencing the issue (`Closes #N`). **Never merge your own** — Kyle reviews.
- Sweep for un-logged deferrals and file them as issues **in the same turn**.

## Current state

This repo is **mid-migration** onto the platform: `ops` governance, `@fairground-co/core`,
and a full React rewrite. 45 issues across seven epics on
[Project #7](https://github.com/users/fairGround-co/projects/7). Read
`SESSION_HANDOFF.md` for where it actually stands, and take work from the board — not from
this file, which will not be updated per-task.
