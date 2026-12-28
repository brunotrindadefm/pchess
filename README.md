<p align="center">
  <img src="brand/pchess-wordmark.svg" alt="pchess" width="248" height="64" />
</p>

<h3 align="center">Mobile-first, unlimited chess puzzles — fast, offline-capable, and free to operate</h3>

<p align="center">
  <a href="https://pchess-bt.vercel.app"><img src="https://img.shields.io/badge/Live%20App-pchess--bt.vercel.app-16a34a?style=flat-square" alt="Live App" /></a>
  <a href="https://github.com/brunotrindadefm/pchess/actions/workflows/ci.yml"><img src="https://github.com/brunotrindadefm/pchess/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://database.lichess.org/#puzzles"><img src="https://img.shields.io/badge/Puzzles-150k%20Lichess%20CC0-f59e0b?style=flat-square" alt="150k Lichess CC0 Puzzles" /></a>
</p>

<p align="center">
  An installable Progressive Web App (PWA) powered by <strong>150,000</strong> curated <strong>Lichess CC0</strong> puzzles, in-browser <strong>Stockfish 19 WASM</strong> post-puzzle analysis, and offline-first Mobile &harr; Desktop sync backed by <strong>Vercel Storage (Neon Postgres)</strong>.
</p>

<p align="center">
  <strong>Try it live:</strong> <a href="https://pchess-bt.vercel.app">https://pchess-bt.vercel.app</a>
</p>

> **Language note:** Repository documentation, code, and engineering guides are in **English**. The end-user web UI (copy, navigation, and tactical theme display labels) is localized in **Brazilian Portuguese (`pt-BR`)** for the MVP.

---

## Highlights

- **Ranked Unlimited (Glicko-2):** Continuous adaptive puzzle solving with full Glicko-2 rating updates (`rating`, `RD`, `volatility`), deterministic bijective anti-repetition across sessions and devices, and optional cancellable auto-advance.
- **Puzzle Rush (`3 min` / `5 min` / `Survival`):** Escalating tactical difficulty curve with 3 lives and silent adjacent-bucket prefetching for sub-50 ms puzzle transitions.
- **73 Official Lichess Tactical Themes:** Complete taxonomy of all 73 official Lichess themes grouped into 7 `pt-BR` categories, paired with binary-searched rating range filters.
- **Daily Puzzle:** Unified daily tactical challenge (730 pre-curated daily puzzles) with a 7-day interactive history strip and completion tracking.
- **Spaced Repetition Mistake Review (Leitner SRS):** Automatically queues missed puzzles from **Ranked** mode into a 5-box Leitner spaced-repetition review queue synced across devices so you can drill your recurring blind spots (Rush, Themes, and Daily integration planned for v1.1).
- **In-Browser Stockfish 19 WASM Analysis:** Lazy-loaded single-threaded `stockfish-lite-single` Web Worker (`MultiPV=2`) for post-puzzle exploration—no `SharedArrayBuffer` or COOP/COEP headers required.
- **Simple Auth + Offline-First Mobile &harr; Desktop Sync:** Play immediately in 1-tap **Guest Mode** or create an account in 10 seconds with just a **Nickname + Password/PIN** (no email required) and automatic guest progress migration. Writes land in IndexedDB first and sync incrementally to PostgreSQL.
- **Installable Mobile-First PWA:** Zero-scroll `100dvh` one-handed layout, hybrid drag + tap-to-move, 3 canonical board themes (`clube`, `nogueira`, `ardosia`), synthesized zero-asset Web Audio, and Workbox offline caching.

---

## Tech Stack

| Layer | Technology | Rationale |
|---|---|---|
| **Frontend** | React 19, Vite 8, TypeScript 7, Tailwind CSS v4 | Fast static bundle, strict typing, CSS-first design tokens derived from `brand/brand-preview.html`. |
| **Chess Rules & Board** | `chess.js` (`^1.4`), `react-chessboard` (`^5`) | Official move/checkmate validation (including Lichess mate-in-1 alternative acceptance) and touch-ready board UI. |
| **Post-Puzzle Engine** | `stockfish` (`^19`, `lite-single` WASM) in a Web Worker | ~1.8 MB raw WASM, lazy-loaded only on *Analisar*, zero `SharedArrayBuffer` requirement. |
| **Puzzle Dataset ($0)** | 150,000 curated Lichess CC0 static JSON shards | Served via Vercel Edge Network with automatic Brotli compression (~376 KB initial mobile payload). |
| **Backend API ($0)** | Single catch-all Vercel Function (`api/index.ts`) | Standard Web `Request`/`Response` router (via `/api/(.*)` &rarr; `/api/index?__route=$1` rewrite) for `/api/health`, `/api/auth/*`, and `/api/sync/*`; mounted directly as Vite dev middleware and tested directly in Vitest. |
| **Database & Sync** | IndexedDB + **Vercel Storage (Neon Postgres)** | Production uses standard `pg` + `@vercel/functions` (`attachDatabasePool`) with lazy cold-start schema initialization from `api/_lib/schema.ts`; local dev & tests auto-fallback to embedded `@electric-sql/pglite`. |
| **PWA & Offline** | `vite-plugin-pwa` (Workbox) | Installable on Android/iOS, precached app shell, LRU shard cache (`maxEntries: 20`), and `NetworkOnly` for `/api/*`. |
| **Testing & CI** | Vitest 5 + Playwright + GitHub Actions | 56 deterministic unit & PGlite API tests + 16 Mobile (`390×844`) & Desktop (`1280×800`) E2E tests plus `pnpm audit --prod --audit-level=high`, running on every push/PR with all GitHub Actions pinned to immutable commit SHAs. |

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                        Browser / Installable PWA                        │
│                                                                         │
│  React 19 UI  ──►  Pure Core (Glicko-2, State Machine, SRS, Selector)   │
│      │                                                                  │
│      ├──► IndexedDB (local-first: profiles, seen_puzzles, mistakes)     │
│      ├──► Stockfish WASM Web Worker (lazy-loaded on "Analisar")         │
│      └──► Workbox Service Worker (App Shell + LRU 20 Shards)            │
└──────────────────┬───────────────────────────────────┬──────────────────┘
                   │ Static JSON & WASM (Brotli)       │ Debounced Delta Sync
                   ▼                                   │ (updatedAt > lastSyncedAt)
┌──────────────────────────────────┐                   ▼
│       Vercel Edge Network        │   ┌──────────────────────────────────┐
│  /data/manifest.json & daily.json│   │  Single Catch-All API Function   │
│  /data/buckets/r_400..r_2800.json│   │          api/index.ts            │
│  /data/themes/<73-themes>.json   │   │  /api/auth/{register,login,...}  │
│  /engine/stockfish-lite-single.* │   │  /api/sync/{pull,push}           │
└──────────────────────────────────┘   └────────────────┬─────────────────┘
                                                        │
                     ┌──────────────────────────────────┴──────────────────────────────────┐
                     │ Production (DATABASE_URL / POSTGRES_URL)     Local Dev & Vitest     │
                     ▼                                              ▼                      │
     ┌───────────────────────────────┐              ┌──────────────────────────────────┐   │
     │ Vercel Storage → Neon Postgres│              │   @electric-sql/pglite (devDep)  │   │
     │  pg + attachDatabasePool()    │              │   .local/pchess-pg | memory://   │   │
     │  (100% standard PostgreSQL)   │              │   (excluded from Vercel bundle)  │   │
     └───────────────────────────────┘              └──────────────────────────────────┘   │
```

For full technical specifications—including PostgreSQL DDL, auth security rules, conflict-free sync merging, bijective anti-repetition math, cache headers, and the complete 73-theme taxonomy—see **[`docs/architecture.md`](docs/architecture.md)**.

---

## Repository Structure

```text
pchess/
├── .github/                      # GitHub Actions CI, Dependabot, CODEOWNERS, PR & Issue templates
├── api/
│   ├── index.ts                  # Single catch-all Vercel Function (Web Request/Response router)
│   └── _lib/                     # Private backend modules (db, schema, auth, rate-limit, merge)
├── brand/                        # Canonical visual identity, SVG wordmark/icon, design token preview
├── docs/
│   ├── architecture.md           # Full MVP technical blueprint
│   └── mocks/                    # Static HTML UI prototypes (mock-preview.html, mock-auth.html)
├── public/
│   ├── data/                     # Generated Lichess CC0 shards (manifest, daily, buckets/, themes/)
│   ├── engine/                   # Stockfish WASM assets (gitignored; copied on build/copy:stockfish)
│   ├── icons/                    # PWA & Apple touch icons
│   └── manifest.webmanifest      # Web App Manifest
├── scripts/
│   ├── copy-stockfish.mjs        # Copies stockfish-lite-single.{js,wasm} into public/engine/
│   └── etl/                      # Streaming Node 24 Zstd ETL pipeline & 73-theme catalog
├── src/
│   ├── audio/                    # Synthesized Web Audio feedback with iOS/Android first-touch unlock
│   ├── components/               # Layout shell, AuthModal, PuzzleBoard, EvalBar, AnalysisPanel, ProfileModal
│   ├── core/                     # 100% pure domain logic (Glicko-2, puzzle machine, SRS, Rush, Daily, selector)
│   ├── engine/                   # Stockfish 19 WASM Web Worker client & pure UCI parser
│   ├── features/                 # Ranked, Rush, Themes, Daily, and Mistake Review views
│   ├── hooks/                    # useAuth, useProfile, usePuzzleSession, useStockfishAnalysis, usePwaInstall
│   ├── storage/                  # IndexedDB wrapper, profile store, shard loader, delta sync client
│   ├── styles/                   # Canonical CSS tokens & Tailwind v4 utilities
│   └── types/                    # Shared pure TypeScript contracts (frontend, core, and API)
├── tests/
│   ├── fixtures/                 # Deterministic sample dataset fixtures
│   ├── unit/                     # Vitest unit tests for src/core, src/storage, and src/engine
│   ├── api/                      # Vitest integration tests against api/index.ts + PGlite memory://
│   └── e2e/                      # Playwright mobile (390×844) & desktop (1280×800) suites
├── .env.example                  # Optional DATABASE_URL / POSTGRES_URL template
├── LICENSE                       # MIT License
└── vercel.json                   # API & SPA rewrites, Cache-Control policies, and Function excludeFiles
```

---

## Local Development Quick Start

### Prerequisites

- **Node.js 24+** (uses native `node:zlib.createZstdDecompress()` for the Lichess ETL pipeline)
- **pnpm** (`corepack enable` or `npm i -g pnpm`)

### Setup & Run

**No external database or Docker container is required locally.** When `VERCEL`, `DATABASE_URL`, and `POSTGRES_URL` are unset, the backend automatically runs real PostgreSQL locally via [`@electric-sql/pglite`](https://pglite.dev/)—persisted to `.local/pchess-pg` during development and running in `memory://` during Vitest tests.

```bash
# 1. Install dependencies
pnpm install

# 2. Copy Stockfish WASM assets into public/engine/ (required once before dev/E2E)
pnpm copy:stockfish

# 3. Start Vite dev server (mounts api/index.ts directly as dev middleware)
# Note: the verified 150k puzzle dataset is already included in public/data/.
# Run `pnpm etl:sample` only if you want to overwrite it with a tiny ~500-puzzle dev fixture.
pnpm dev

# 4. Run unit + API integration tests (Vitest + in-memory PGlite)
pnpm test

# 5. Run Playwright E2E tests (Mobile 390×844 + Desktop 1280×800)
pnpm test:e2e

# 6. Type-check and build production bundle + PWA Service Worker
pnpm build
```

> To test against an external PostgreSQL instance locally instead of PGlite, copy `.env.example` to `.env` and set `DATABASE_URL` (or `POSTGRES_URL`).

---

## Lichess CC0 Dataset ETL

`pchess` serves puzzles as compact static JSON shards (`public/data/`) so the app has zero database queries during normal gameplay.

### Fast Sample Dataset (Local Dev & CI)

```bash
pnpm etl:sample
```

Generates a deterministic ~500-puzzle micro-dataset spanning buckets, themes, and daily puzzles with zero external downloads.

### Full Production Build (~150,000 Curated Puzzles)

1. Download the official CC0 puzzle dump (`lichess_db_puzzle.csv.zst`) from [database.lichess.org/#puzzles](https://database.lichess.org/#puzzles).
2. Run the streaming Node 24 ETL pipeline (native Zstd decompression, ≤ 250 MB peak RAM):

```bash
node scripts/etl/build-dataset.mjs \
  --input ./lichess_db_puzzle.csv.zst \
  --out ./public/data \
  --seed 20260401
```

3. Verify shard integrity, exact coverage of all 73 official themes, zero duplicate IDs, and mobile payload budgets:

```bash
node scripts/etl/verify-dataset.mjs --dir ./public/data
```

This produces **100 static JSON files** (~38.8 MB raw / ~13.4 MB Brotli):
- `manifest.json` (~2.6 KB Brotli) + `daily.json` (730 puzzles / 2 years, ~31 KB Brotli)
- `buckets/r_400.json` … `buckets/r_2800.json` (25 rating buckets, 150,000 unique puzzles)
- `themes/<slug>.json` (73 theme views capped at 3,000 puzzles each, sorted by `rating ASC, id ASC`)
- **Initial mobile load to start playing:** ~376 KB transferred (`manifest.json` + 1 rating bucket).

---

## 1-Click Deployment (Vercel + Neon Postgres)

`pchess` is engineered to run comfortably within **$0 free-tier limits** on Vercel Hobby + Vercel Storage (Neon Postgres):

- **Neon Postgres Free Tier:** 1 GB storage, 100 CU-hours/month, 5 GB egress, automatic scale-to-zero after 5 minutes of inactivity with transparent wake-up.
- **Sync Cadence Tuned for Scale-to-Zero:** Authenticated clients batch IndexedDB deltas (`updatedAt > lastSyncedAt`) with a 15–30s debounce (or every ~5 puzzles + `pagehide`/`online`) so idle players never burn compute hours.

### Deploy Steps

1. **Import the repo on Vercel** (Framework Preset: **Vite**; build command `pnpm build`, output directory `dist`).
2. **Provision Vercel Storage &rarr; Neon Postgres:**
   - In your Vercel project dashboard, go to **Storage &rarr; Create Database &rarr; Neon (Serverless Postgres)**.
   - Choose region **`aws-us-east-1`** to co-locate with Vercel's default `iad1` Function region for minimal latency.
   - Connect the store to your project—Vercel automatically injects pooled PgBouncer environment variables (`POSTGRES_URL` and `DATABASE_URL`).
3. **Deploy:**
   - `vercel.json` automatically configures API & SPA rewrites (`/api/(.*)` &rarr; `/api/index?__route=$1`, excluding `/api/*`, `/data/*`, `/engine/*`, and static files), HTTP cache headers (`max-age=300, stale-while-revalidate=86400` for `manifest.json` and `daily.json`; `no-store` for `/api/*`), and `excludeFiles` to keep `@electric-sql/pglite` out of the Serverless Function bundle.
   - Database tables (`users`, `sessions`, `profiles`, `seen_puzzles`, `mistake_queue`, `auth_attempts`) are initialized idempotently on cold start from runtime schema statements in `api/_lib/schema.ts`.

### Migrating to Self-Hosted PostgreSQL Later

Because the backend uses standard **`pg`** + **`@vercel/functions` (`attachDatabasePool`)** and 100% standard PostgreSQL SQL (`BIGINT`, `DOUBLE PRECISION`, `BOOLEAN`, `JSONB`, `$1..$N`, `UNNEST` batch upserts) with zero vendor-proprietary SDKs, migrating to any self-hosted or managed PostgreSQL (Docker Postgres, RDS, Supabase, Railway, Hetzner, etc.) requires **only swapping `DATABASE_URL`**—no query or schema rewrites.

---

## Licensing & Attribution

- **Application Code:** Licensed under the **[MIT License](LICENSE)**.
- **Puzzle Database (CC0 1.0):** All chess puzzles are curated from the [Lichess Open Puzzle Database](https://database.lichess.org/#puzzles), dedicated to the public domain under **CC0 1.0 Universal**.
- **Stockfish Engine (GPL-3.0 Isolation Notice):** Post-puzzle tactical evaluation uses Stockfish 19 WASM (`stockfish-lite-single`), which is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. Stockfish binaries are kept strictly isolated as standalone static assets in `public/engine/` (gitignored and copied from `node_modules` at build time) and executed solely inside a dedicated browser Web Worker communicating over standard UCI text messages (`postMessage`), never statically linked into the application bundle.
