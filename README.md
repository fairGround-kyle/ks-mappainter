# MC Map Painter

A browser tool that turns any image into a build guide for **Minecraft map art** — the
"staircase" style where each block's shade depends on its height relative to its northern
neighbour (▲ raised / ■ flat / ▼ lowered).

Drop in an image and the app dithers it to the real Minecraft map palette, then gives you a
zoomable, pannable block grid with per-block material info, a chunk-by-chunk column build
list, a materials shopping list, and PNG export.

**Live app:** https://fg-labs-mappainter.web.app/, also reached from
https://labs.fairground.consulting/mappainter/

## Features

- **Load any image** — drag & drop a file, or start a workspace from an upload or the shared image
  library. Automatic Floyd–Steinberg / ordered dithering to the Minecraft palette (no external
  pre-processing).
- **Adjustable map size** — set how many maps wide × tall (1 map = 128×128 blocks) with
  contain / cover / stretch fit.
- **Modern palette** — all 61 paintable map colours of current Minecraft (Java 1.21.x),
  including cherry, bamboo, mangrove, resin, tuff/copper variants, mud, froglights, pale
  moss and the deepslate family.
- **Block preferences** — for every map colour, rank the blocks you'd use in preference
  order (preferred + backups) and exclude any you don't have. A fully-excluded colour is
  dropped from matching. Choices are saved with the workspace. The guide, tooltips and shopping
  list all follow your picks; the block inspector tooltip shows the alternatives.
- **Fast viewport rendering** — renders only what's visible, so it stays smooth at any zoom
  even on multi-map builds (the original redrew every pixel every frame).
- **Block inspector** — hover any block for its material, placement, alternatives, and
  in-game / chunk coordinates (set your upper-left world X,Z).
- **Column build list** — click a block to see the 16-block chunk column; step through
  neighbouring columns with the on-screen buttons or the arrow keys (← → ↑ ↓).
- **Painting progress** — click maps on the minimap to cycle **done (green ✓) → skip (red ✗)
  → clear**. Done/skip are shown on the canvas and minimap with a progress count; skipped
  maps are excluded from the shopping list.
- **Materials shopping list** — total blocks per material, stack count, across painted maps.
- **Shared workspaces** — settings, block preferences and done/skip progress are saved as you
  go. When someone else saves, your copy updates within moments and your own zoom, position and
  selected column stay where they were.
- **Live presence** — everyone in a workspace sees the others' highlighted columns in their own
  colours, and a list of who is online. It **goes idle after 15 min** without touching the map, and
  an optional **"I'm in Minecraft" toggle** says that you are actually in-game.
- **Your settings follow you** — name, colour, bookmarks and the view of each workspace are kept
  with your account.
- **Export** — the dithered result at 1× (1 px per block) or the current view as PNG.

## Who can do what

| | Open workspaces, see others live | Create, edit, upload images |
|---|---|---|
| **Editor**: signed in with Google or GitHub, and on the editor list | yes | yes |
| **Guest**: "Continue as guest" | yes | no |
| **Signed in, but not on the list** | view only, without live updates | no |

Only the person who created a workspace, or an admin, can delete it. An admin adds people to the
editor list by email address (for Google) or GitHub user id; see
[`server/README.md`](server/README.md). Signing in with GitHub shares who you are and nothing else:
the app asks for no access to your repositories.

## How it is built

- **The page** is a static Vite + TypeScript build on Firebase Hosting.
- **`mappainter-api`** ([`server/`](server/README.md)) is a Cloud Run service at `/api` on the same
  address. It keeps workspaces, profiles and the editor list in PostgreSQL, and images in a private
  Cloud Storage bucket. Every write is checked there.
- **Live presence** uses `@fairground-co/live/presence` over the app's own Firebase Realtime
  Database, which also tells open tabs when a workspace has been saved. It holds no workspace data.

If the cloud cannot be reached, the app falls back to workspaces in the browser's own storage and
says so in the badge at the top right.

## Development

You need [Node.js](https://nodejs.org/) 24.12 or newer, and a GitHub token with the `read:packages`
scope, because the `@fairground-co/*` packages are private:

```bash
export NODE_AUTH_TOKEN=$(gh auth token)   # gh auth refresh -s read:packages, if it lacks the scope
npm ci
npm run dev      # local dev server; open the URL it prints
npm test         # unit tests
npm run build    # production build in dist/
```

npm reads the token only if your own `~/.npmrc` has this line. Never put a token in the
repo's `.npmrc`.

```ini
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

The dev server passes `/api` on to `http://127.0.0.1:8080`, so run `mappainter-api` there
([`server/README.md`](server/README.md)). To work without a backend, put
`<script>window.__MCMP_API__ = null</script>` in `index.html` above the other scripts: workspaces then
stay in your browser. Opening `index.html` directly does not work.

## How it works

`palette.json` lists each Minecraft base map colour as `{id, name, rgb, blocks}`, where `rgb`
is the brightest (×255) shade and `blocks` is the default preference-ordered list of blocks
that produce that colour. The app derives the three staircase shades (×180 ▼ / ×220 ■ / ×255
▲) at load. The build bundles the palette into the app, so it is never fetched separately. Images are matched to the nearest enabled colour in CIELAB space with
optional error-diffusion dithering. Colour/block RGB data is sourced from the Minecraft Wiki
"Map item format" page (Java 1.21.x).

## Repo layout

| Path | Purpose |
|------|---------|
| `index.html` | Page markup; loads `src/main.ts`. |
| `src/` | The app: dithering engine, state, storage, canvas viewport and UI. |
| `tests/` | Unit tests (Vitest). |
| `server/` | `mappainter-api`, and the one-time copy of the old data. |
| `palette.json` | Source palette (`{id, name, rgb, blocks}` per colour), bundled at build time. |
| `examples/` | Sample image, the original prototype, and the legacy 1.18 palette for reference. |
| `images/` | The old version's image library, kept until that version is retired. The app does not use it. |
| `firebase/`, `firebase.json` | Realtime Database security rules, and the Hosting site. |

To change the palette, edit `palette.json` and rebuild.

### Working on this repo

| Path | Purpose |
|------|---------|
| `AGENTS.md` | **Start here.** Canonical operating rules for this repo; points at the org-wide rules. |
| `CLAUDE.md`, `GEMINI.md` | Tool-native pointers to `AGENTS.md`. No rules of their own. |
| `PROJECT_BRIEF.md` | What the app is, who it is for, and where it is going. |
| `DECISIONS.md` | The `KS-n` decision log. |
| `SESSION_HANDOFF.md` | Current state and what to pick up next. |
| `CHANGELOG.md` | Release history. |

The next step is a React rewrite on the shared design system. Work is tracked on
[Project #7](https://github.com/users/fairGround-co/projects/7); read `AGENTS.md` and
`SESSION_HANDOFF.md` before starting anything.

## License

MIT — see [LICENSE](LICENSE).
