# Avi's front page

My personal website, live at [aviyadava.com](https://aviyadava.com/) (halcyn.dev redirects there).

It's laid out like the front page of a newspaper where every article is a picture. Spin the globe and bend its projection (bend it past halfway and the whole page turns to paper, and stays that way next visit), open the watch to take my smartwatch's board apart one chapter at a time, do the same with the Tiny Music Player I'm building now and the drone we teach with at BYM, the drone education company I co-founded, or open Fractals to walk through live ports of the code I wrote in high school, from the Mandelbrot set to chaotic attractors. Clicking an article carries its picture to full screen at its own address as the page fades away, and Esc takes it back. Every article opens from the keyboard too, and motion respects reduced-motion settings.

## Development

Requires Node.js 20.9 or newer.

```sh
npm ci
npm run dev
```

Open http://localhost:3000/. Run `npm run lint` and `npx tsc --noEmit` before pushing; there's no test suite.

The site is a Next.js app exported as plain static files (`output: "export"`, built to `out/`). The routes' pages are empty: the stage in the shared layout draws the articles in the browser and moves between them. The only server code is the Worker (`worker/`): the redirects below, the log's pages and its editor API. `public/` holds the globe's baked elevation texture and the watch's parts, and `scripts/` has the Python pipelines that produce those and the generated tables in `src/lib`.

## Publishing

Cloudflare deploys `main` automatically after a push: Workers Builds runs `npm clean-install`, `npm run build` and `npx wrangler deploy`, and `wrangler.jsonc` serves `out/` as static assets with `404.html` for missing pages. aviyadava.com, www.aviyadava.com, halcyn.dev and www.halcyn.dev are custom domains on the `avi-site` Worker; `worker/index.ts` runs first and sends everything but aviyadava.com there with a 301. Other branches don't build, so a push to `main` is a release. Mail to avi@halcyn.dev is forwarded by Cloudflare Email Routing.

## The log

A blog beside the front page, at `/log`, reached by typing "blog" on the front page (no button; a phone has no keyboard, so there it's the address): one column of posts, `/log/archive`, an RSS feed at `/log/feed.xml` and `/log/posts.json`. None of its words are in this repository. Posts, drafts, saved versions and sign-ins live in a Cloudflare D1 database (`avi-site-log`, binding `DB`, schema in `migrations/`) and pictures in the KV namespace `LOG`; the Worker (`worker/site/`) sets them into three shells that `next build` makes (`/log`, `/log/archive` and `/log-shell/post`, filled at placeholders, `scripts/check-log-shell.mjs` checks them after each build), so a post is on the site the moment it's published. Drafts, hidden posts and their pictures are never served.

They're written in the editor at `/log/write`, which keeps drafts on the device as you type and, once signed in, saves them to the database through the Worker's API (`worker/log/`). The Worker needs these secrets (`wrangler secret put`): `LOG_PASSPHRASE` to sign in, `LOG_SECRET` to sign the session cookie (changing it signs out every device), and `LOG_BACKUP_TOKEN_SHA256`, the hash of the read-only token a nightly backup uses. Without the first two the API answers 503 and the editor still works on the device. For local work, put the same names in `.dev.vars`, apply the schema with `wrangler d1 migrations apply avi-site-log --local` and run `wrangler dev`.

## Adding a project

A project is a tile on the front page and an article at its own route. DESIGN.md says how it should look; read it first.

1. `src/lib/stage/articles.ts`: add its `ArticleId` and entry (route, aspect, kicker, controls, title, and `scales: true` if its art is drawn on a canvas).
2. `src/components/Newspaper.tsx`: add its full name to `TITLES` and an `<Article>` tile with one line of copy.
3. `src/components/Stage.tsx`: add its slot and layer refs and a `<Layer>` with its art; `src/lib/sound/sfx.ts`: its hover note.
4. `src/app/(site)/<id>/page.tsx` and `opengraph-image.tsx` (an `articleCard`).
5. For a KiCad board, make it a teardown: bake it with `scripts/glb-to-parts.py` (see `scripts/player-board.sh`), then write a `Device` with its chapters like `src/lib/player/chapters.ts`, and render it with `<TeardownArticle id=… device=…>`.

The code is formatted by hand (there's no Prettier config), so match what's around it.

## Main files

- `src/components/Newspaper.tsx`: the front page — masthead, articles, contact and footer.
- `src/components/Stage.tsx`, `StageChrome.tsx` and `src/lib/stage/`: opening and closing articles — the article registry and routes, the GSAP transitions, click-to-open, and the one-scroll-one-chapter gesture.
- `src/lib/globe/` and `public/globe/`: the globe, in raw WebGL2 — the engraved relief, the cell towers and the network of cities, its perspective-to-flat camera, and its data.
- `src/components/Backdrop.tsx`: the faint ASCII field behind the open globe.
- `src/components/TeardownArticle.tsx` and `src/lib/teardown/`: a board taken apart in chapters — the engine, the parts decoder and the device type the watch and the player share.
- `src/lib/watch/`: the watch's five chapters, and a re-creation of the watch face my firmware draws.
- `src/lib/drone/`: the drone BYM teaches with, in seven chapters, drawn from a model of its MicoAir MVD30 frame and parts (`scripts/drone-model.py`, built from MicoAir's dimension drawings, since there's no CAD of the kit), with a photo of a built one as its cover.
- `src/lib/player/`: the Tiny Music Player's six chapters, and its last one working: a playlist from Spotify (`playlist.json`, written by `scripts/spotify-playlist.py` from a public playlist's link) with each album cover on the 64 × 64 OLED and the 30-second previews played through a small "tiny player into earbuds" filter. The board lies sideways there, and an island under it rewinds, plays or pauses, and skips (Space plays too).
- `src/components/FractalArticle.tsx` and `src/lib/fractals/`: the fractals and chaotic attractors, two articles from one component and one WebGL shader porting my Python: the Mandelbrot cover and the Julia presets, then the Lorenz and other chaotic systems.
- `src/lib/ascii/`: the animated ASCII fields on the page.
- `src/app/(log)/`, `src/components/log/` and `src/lib/log/`: the log's pages, its editor (CodeMirror 6) and the post format and Markdown renderer they share; `worker/log/`: the editor's API; `worker/site/`: the log's public pages, from the database.
- `scripts/`: offline pipelines for the globe texture, the watch and player parts (`player-board.sh` exports the player's board from KiCad and adds the parts KiCad has no model for), the firmware's glyphs and the fractal palettes.

The watch's and the player's boards come from my KiCad projects and its face from my ESP32 firmware. The fractal colours are matplotlib's and CMasher's colormaps, the ones my original code used. Fonts are Instrument Serif and Newsreader for the words (OFL, loaded with `next/font`) and Sovereign Pressura Mono for the labels (MIT, `src/fonts/pressura/`), with IBM Plex Mono (OFL) drawing the few characters Pressura doesn't have.
