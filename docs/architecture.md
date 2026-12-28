# pchess — MVP Technical Blueprint

> Executable architecture document for **pchess** (`p` for puzzles): a zero-cost-tier (**$0**), mobile-first chess puzzle web application and installable PWA hosted on **Vercel (Hobby plan)** with a **single catch-all Vercel Function (`api/index.ts`, routed via `/api/(.*) -> /api/index?__route=$1`)** and **Vercel Storage → Neon Postgres** for offline-first Mobile ↔ Desktop synchronization, powered by ~150,000 real puzzles from the **Lichess CC0** database and structured for conflict-free parallel worker execution.
>
> **Language convention:** All engineering documentation, identifiers, and API contracts are written in **English**. The end-user web UI (labels, navigation, copy, and the 73 tactical theme display names) remains in **Brazilian Portuguese (`pt-BR`)** for the MVP.

---

## 0. Architectural Decisions & Stack

| Layer | Choice | Technical Rationale |
|---|---|---|
| **Frontend** | React 19 + Vite 8 + TypeScript 7 + Tailwind CSS v4 | Fast static builds, strict typing, and CSS-first styling consuming design tokens from `brand/brand-preview.html` as the single source of truth. |
| **Chess & Board** | `chess.js` (`^1.4`) + `react-chessboard` (`^5`) | Official move/checkmate validation; **note:** v5 consolidated board props into a single `options` object (`<Chessboard options={...} />`). |
| **Post-Puzzle Analysis** | `stockfish` (`^19`, `lite-single` WASM) in a Web Worker | ~1.8 MB raw WASM, **no `SharedArrayBuffer`** and no COOP/COEP headers; **lazy-loaded** only when the user clicks *Analisar*. Isolated under GPL-3.0 via UCI `postMessage`. |
| **Dataset ($0)** | ~150k Lichess CC0 puzzles as static JSON shards | Served from the **Vercel Edge Network** with automatic Brotli compression; initial mobile load is ~376 KB (`manifest.json` + 1 rating bucket). |
| **Deploy & Backend ($0)** | **Vercel (Hobby plan)** + single catch-all **`api/index.ts`** | One Web `Request`/`Response` Serverless Function (routed via `vercel.json` rewrite `/api/(.*) -> /api/index?__route=$1`) handles `/api/health`, `/api/auth/{register,login,logout,me}`, and `/api/sync/{pull,push}`, staying well below Hobby tier limits, with zero CORS and first-party `HttpOnly` cookies. Mounted directly as Vite dev middleware and tested directly in Vitest. |
| **Database & Offline-First Sync** | **IndexedDB** (immediate writes, 4 stores) + **Vercel Storage → Neon Postgres** | Production uses standard **`pg` + `@vercel/functions` (`attachDatabasePool`)** over pooled `POSTGRES_URL` / `DATABASE_URL` (Free tier: 1 GB storage, 100 CU-hours/month, 5 GB egress, scale-to-zero after 5 min with auto wake-up) for 100% standard PostgreSQL portability. Local dev & tests use **`@electric-sql/pglite`** (`devDependency`, dynamically imported ONLY when `!process.env.VERCEL && !DATABASE_URL && !POSTGRES_URL`, excluded from Vercel bundles via `excludeFiles`). Schema tables are initialized lazily on cold start from `api/_lib/schema.ts`. |
| **Mobile & PWA** | `vite-plugin-pwa` (Workbox) + zero-scroll `100dvh` layout | Installable on Android/iOS, LRU offline cache for visited shards (`maxEntries: 20`), `touch-action: none`, optional cancellable auto-advance, and first-touch Web Audio unlock. |
| **Testing & CI** | Vitest 5 (unit `src/core`, `src/storage`, `src/engine` + API integration against PGlite `memory://`) + Playwright + SHA-pinned GitHub Actions | Deterministic verification of puzzle/sync/auth logic and touch E2E flows at `390×844` (mobile) and `1280×800` (desktop), with CI actions pinned to immutable commit SHAs. |

### Locked-In Code Review & Simplification Decisions

The following decisions are authoritative across all implementation waves:

1. **Single Catch-All API Function (`api/index.ts`):** Standard Web `Request`/`Response` router routed via `vercel.json` rewrite `/api/(.*) -> /api/index?__route=$1`, serving `/api/health`, `/api/auth/{register,login,logout,me}`, and `/api/sync/{pull,push}`. Mounted directly as Vite dev middleware in `vite.config.ts` and invoked directly in Vitest (`tests/api/*`).
2. **Standard PostgreSQL + Zero-Setup Local PGlite:** Production connects to **Vercel Storage → Neon Postgres** via `pg` + `attachDatabasePool` (`POSTGRES_URL` / `DATABASE_URL`, pooled via PgBouncer). Runtime DDL statements live in `api/_lib/schema.ts` and are initialized idempotently on cold start via `ensureSchema()`. Local dev and tests dynamically import `@electric-sql/pglite` ONLY when `!process.env.VERCEL && !DATABASE_URL && !POSTGRES_URL` (`.local/pchess-pg` in dev, `memory://` in Vitest), with `node_modules/@electric-sql/pglite/**` excluded from Vercel Function bundles in `vercel.json`. Any future migration to self-hosted PostgreSQL requires only swapping `DATABASE_URL`.
3. **Strict Auth Security & UX Contract:** Nickname `3–20` chars (`^[a-zA-Z0-9_]{3,20}$`); Password/PIN `4–128` chars hashed with `scrypt` + `timingSafeEqual`; `register` accepts `initialRating` (`800 | 1200 | 1600`) and `rememberMe` (`30d` persistent vs session cookie); `auth_attempts` table (`api/_lib/rate-limit.ts`) enforces rate limiting (8 failed attempts / 15 min per hashed IP and nickname); all API responses include `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` (with broader app/API security headers being standardized in Onda 1); `POST` routes enforce `Content-Type: application/json`, 512 KB body limit, and `Origin`/`Host` validation; `sync/push` caps batches at `<= 500` items; **zero demo accounts or hardcoded demo buttons in production**.
4. **Simplified Offline-First Sync (No `sync_queue`, No Dual Adapters):** Instead of maintaining a separate `sync_queue` IndexedDB store and dual `LocalOnlyAdapter`/`RemoteSyncAdapter` boilerplate, store a single `lastSyncedAt` epoch-ms watermark per profile and push IndexedDB deltas where `updatedAt > lastSyncedAt` with a **20s debounce** (or every 5 puzzles + `visibilitychange`/`pagehide`/`online`) to preserve Neon Free Tier compute hours (100 CU-hours/month). In Onda 1, incremental server pulls are standardized on a monotonic `server_updated_at` watermark so cross-device delta sync stays resilient to client clock skew.
5. **No `TransferModal` or `PC1-...` Codec in MVP:** Portable export codes (`TransferModal` + `CompressionStream` `PC1-...` codec + `#import=` hash routing) are removed from the MVP; 10-second Nickname + Password/PIN account creation with automatic guest migration replaces manual transfer cleanly.
6. **Cache, Rewrite & Workbox Hygiene:** `/data/manifest.json` and `/data/daily.json` use `Cache-Control: public, max-age=300, stale-while-revalidate=86400` (never `immutable`); Workbox sets `globIgnores: ['data/**', 'engine/**']`, `/api/*` as `NetworkOnly`, and shard LRU capped at `maxEntries: 20`; `vercel.json` rewrites `/api/(.*)` to `/api/index?__route=$1` and excludes `/api/*`, `/data/*`, `/engine/*`, and static files from the SPA fallback rewrite.
7. **Prototype Location:** Static HTML UI prototypes live in `docs/mocks/` (`docs/mocks/mock-preview.html` and `docs/mocks/mock-auth.html`).

### MVP Feature Set

1. **Ranked Unlimited (*Ranqueado Ilimitado*):** Continuous Glicko-2 rating with anti-repetition and optional cancellable auto-advance.
2. **Puzzle Rush / Survival (*Puzzle Rush / Sobrevivência*):** `3 min`, `5 min`, and `Sobrevivência` (3 lives).
3. **Tactical Theme Training (*Treino por Tema Tático*):** All **73 official Lichess themes** grouped into 7 `pt-BR` categories + rating range filter.
4. **Daily Puzzle + Post-Puzzle Analysis (*Puzzle do Dia + Análise*):** 7-day interactive selector strip over 730 pre-curated daily puzzles (share card planned for v1.1) + lazy-loaded single-threaded Stockfish 19 WASM.
5. **Spaced Repetition Mistake Review (*Revisar Meus Erros*):** Local + cloud-synced 5-box Leitner SRS queue automatically populated by Ranked mode mistakes (with Rush/Themes/Daily integration planned for v1.1).

### Visual Single Source of Truth (`brand/brand-preview.html` → `src/styles/tokens.css`)

In Wave 0, every visual token in `src/styles/tokens.css` derives directly from `brand/brand-preview.html`:
- **Surfaces:** `#1d1c1a`, `#272522`, `#171614`, `#302d29`
- **Accent:** `#81b64c` / `#26784d`
- **Cream:** `#ebecd0`
- **Text:** `#f2f1e8` / `#aba79c`
- **Semantics:** `#e5a00d` (warning/streak) / `#d9483b` (error/wrong move)
- **Typography:** `Plus Jakarta Sans` (UI) and `IBM Plex Mono` (ratings, clocks, UCI/SAN, evaluations)
- **3 Canonical Board Themes:**
  - **`clube`** (*Clube Verde*, default): light `#ebecd0` / dark `#739552`
  - **`nogueira`** (*Nogueira*): light `#ecd8b8` / dark `#a97a54`
  - **`ardosia`** (*Ardósia*): light `#dee3e6` / dark `#7e96a3`

---

## 1. Repository Folder Structure

```text
pchess/
├── .env.example                       # Optional DATABASE_URL / POSTGRES_URL template
├── vercel.json                        # API & SPA rewrites (/api/(.*) -> /api/index?__route=$1), Cache-Control, excludeFiles
├── brand/                             # Visual identity & tokens (single source of truth; do not modify in feature waves)
│   ├── brand-preview.html
│   ├── pchess-icon.svg
│   └── pchess-wordmark.svg
├── docs/
│   ├── architecture.md                # This blueprint
│   └── mocks/
│       ├── mock-preview.html          # Gameplay UI prototype (read-only reference)
│       └── mock-auth.html             # Sign in / Register / Guest UI prototype (read-only reference)
├── api/                               # Single Vercel Function + private _lib/ helpers (Node 24)
│   ├── index.ts                       # Catch-all Web Request/Response router (/api/health, /api/auth/*, /api/sync/*)
│   └── _lib/                          # "_" prefix is not exposed as a Vercel endpoint
│       ├── db.ts                      # pg + attachDatabasePool (prod) | dynamic @electric-sql/pglite (local dev/tests)
│       ├── schema.ts                  # Runtime idempotent PostgreSQL DDL statements initialized lazily on cold start
│       ├── auth.ts                    # scrypt + timingSafeEqual, HttpOnly cookies, Origin/Host checks, body size limit
│       ├── rate-limit.ts              # PostgreSQL auth_attempts sliding-window rate limiter (8 attempts / 15 min)
│       └── merge.ts                   # Deterministic offline-first client <-> server conflict resolution & UNNEST upserts
├── scripts/
│   ├── copy-stockfish.mjs             # Copies stockfish-*-lite-single.{js,wasm} from node_modules to public/engine/
│   └── etl/
│       ├── build-dataset.mjs          # Streaming Node 24 ETL pipeline (native Zstd)
│       ├── themes-catalog.json        # Single source of truth for all 73 official Lichess themes (categories + PT-BR labels)
│       └── verify-dataset.mjs         # Validates integrity, 73 themes, quotas, rating distribution, and size budgets
├── public/
│   ├── manifest.webmanifest           # PWA manifest (standalone, icons, theme_color #1d1c1a)
│   ├── icons/                         # icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png, favicon.svg
│   ├── engine/                        # stockfish-lite-single.js + stockfish-lite-single.wasm (gitignored, copied on build)
│   └── data/                          # ETL-generated static shards (CDN in prod; --sample for local dev)
│       ├── manifest.json              # Dataset version, 73-theme dictionary (0..72), shard counts & hashes
│       ├── daily.json                 # 730 puzzles (2 years) for Daily Puzzle
│       ├── buckets/
│       │   ├── r_400.json             # Rating 0–499
│       │   ├── r_500.json             # Rating 500–599
│       │   ├── ...
│       │   └── r_2800.json            # Rating 2800+ (total: 25 files)
│       └── themes/
│           ├── fork.json              # Up to 3,000 rating-stratified puzzles
│           └── ...                    # 73 files (1 per official Lichess theme)
├── src/
│   ├── main.tsx                       # React bootstrap + PWA Service Worker registration
│   ├── App.tsx                        # App shell + mode/tab routing
│   ├── styles/
│   │   ├── tokens.css                 # Canonical CSS variables copied from brand/brand-preview.html
│   │   └── globals.css                # Tailwind v4 + dvh, safe-area, and touch-action utilities
│   ├── types/                         # Pure TypeScript contracts shared across frontend, core, and api/
│   │   ├── puzzle.ts                  # Puzzle, CompactPuzzleRow, DatasetManifest, ThemeCatalogEntry
│   │   ├── profile.ts                 # BoardTheme, InitialRatingOption, PlayerProfile, GlickoRating, RushRecords, MistakeEntry
│   │   ├── session.ts                 # PuzzlePhase, PuzzleSessionState, PuzzleAttempt, RushConfig
│   │   ├── auth.ts                    # AuthUser, AuthState, GuestMigrationBundle, RegisterRequest, LoginRequest, AuthResponse, SyncPushPayload, SyncPullResponse, SyncStatus
│   │   └── engine.ts                  # EngineEval, EngineLine, StockfishState
│   ├── core/                          # 100% pure domain logic (ZERO imports of React, DOM, or IndexedDB)
│   │   ├── glicko2.ts                 # Glicko-2 rating update (rating, RD, volatility)
│   │   ├── puzzle-machine.ts          # State machine + chess.js validation + mate-in-1 exception
│   │   ├── selector.ts                # Bijective deterministic permutation, cursors, and anti-repetition filter
│   │   ├── srs.ts                     # Leitner spaced repetition (boxes 0..4) for Mistake Review
│   │   ├── rush-engine.ts             # Rush difficulty curve, timer, and 3-lives rule
│   │   ├── daily.ts                   # Deterministic local YYYY-MM-DD -> daily.json mapping & 7-day key helper
│   │   ├── themes.ts                  # Typed access to the 73-theme PT-BR catalog (7 categories)
│   │   └── hydrate.ts                 # Hydration of CompactPuzzleRow -> Puzzle (no PC1 backup codec in MVP)
│   ├── storage/                       # Local offline-first persistence + PostgreSQL delta sync
│   │   ├── db.ts                      # IndexedDB wrapper (pchess_db: 4 stores) with graceful localStorage fallback
│   │   ├── profile-store.ts           # Profile CRUD, lastSyncedAt watermark, delta queries, mistake queue, guest migration
│   │   ├── shard-loader.ts            # Fetch with in-memory cache, request deduplication, and bucket prefetching
│   │   └── sync-client.ts             # Debounced delta sync (updatedAt > lastSyncedAt) with /api/sync/{pull,push}
│   ├── engine/                        # Stockfish 19 WASM Web Worker client & pure UCI parser
│   │   ├── stockfish-client.ts        # Lazy UCI Web Worker client (/engine/stockfish-lite-single.js) with cancellation barrier
│   │   └── uci-parser.ts              # Pure UCI info/bestmove parser & SAN line conversion
│   ├── audio/
│   │   └── sound-manager.ts           # Zero-asset Web Audio synthesizer + first-touch iOS/Android unlock
│   ├── hooks/
│   │   ├── useAuth.ts                 # Session lifecycle (Sign In / Register / Guest / Logout) + registration guest migration
│   │   ├── useProfile.ts              # Active profile context, preferences (boardTheme, autoAdvance), due mistakes count
│   │   ├── usePuzzleSession.ts        # Integrates puzzle-machine + sound + hint/retry/reveal + ply review
│   │   ├── useStockfishAnalysis.ts    # Lazy hook for post-puzzle analysis (MultiPV=2)
│   │   └── usePwaInstall.ts           # Captures beforeinstallprompt + iOS Safari standalone detection
│   ├── components/
│   │   ├── BrandLogo.tsx              # Canonical inline pchess brand mark
│   │   ├── layout/
│   │   │   ├── AppShell.tsx           # Sidebar rail (desktop) + BottomNav (mobile) + header + sync/mistakes chip
│   │   │   └── BottomNav.tsx          # Thumb-zone bottom navigation + env(safe-area-inset-bottom)
│   │   ├── auth/
│   │   │   └── AuthModal.tsx          # Sign In / Create Account (Nickname, Password/PIN, initialRating, rememberMe) / Guest
│   │   ├── board/
│   │   │   ├── PuzzleBoard.tsx        # react-chessboard v5 wrapper (drag + tap-to-move, arrows, touch-action: none)
│   │   │   └── PromotionModal.tsx     # Mobile-friendly promotion picker (D, T, B, C)
│   │   ├── analysis/
│   │   │   ├── EvalBar.tsx            # Evaluation bar (vertical on desktop / slim horizontal on mobile)
│   │   │   └── AnalysisPanel.tsx      # Post-puzzle panel: MultiPV=2, move navigation, "Tentar novamente"
│   │   └── profile/
│   │       └── ProfileModal.tsx       # Account/guest status, board theme picker (Clube/Nogueira/Ardósia), auto-advance, sound
│   └── features/
│       ├── shared/PuzzleWorkspace.tsx # Shared responsive board + action bar + analysis workspace across modes
│       ├── ranked/RankedView.tsx      # Mode 1: Unlimited Ranked (Glicko-2, streak, delta, auto-advance, SRS enqueue)
│       ├── rush/RushView.tsx          # Mode 2: Rush 3m / 5m / Survival (3 lives)
│       ├── themes/ThemesView.tsx      # Mode 3: 73-theme PT-BR catalog + rating range + Mistake Review card
│       ├── daily/DailyView.tsx        # Mode 4: Daily Puzzle (7-day selector strip over 730 puzzles; share card planned v1.1)
│       └── review/ReviewView.tsx      # Mode 5: Mistake Review (Leitner Spaced Repetition)
└── tests/
    ├── fixtures/sample-data/          # Deterministic micro-dataset (~500 puzzles) versioned for CI/tests
    ├── unit/                          # Vitest: glicko2, puzzle-machine, selector, srs, rush-and-daily, profile-store, stockfish
    ├── api/                           # Vitest: api/index.ts auth & sync integration tests on PGlite memory://
    └── e2e/                           # Playwright: critical flows on mobile (390×844) and desktop (1280×800)
```

**Strict Dependency DAG:**
`types/` ← `core/` ← `{storage/, engine/, audio/}` ← `hooks/` ← `{components/, features/}`.
`api/` imports only Node built-ins (`node:crypto`, `node:fs`, `node:path`), `pg`, `@vercel/functions`, dev-only dynamic `@electric-sql/pglite`, and type-only imports from `src/types/`. No file in `src/core/` may import `react`, `window`, `document`, or `indexedDB`.

---

## 2. Lichess CC0 Dataset ETL Pipeline (`lichess_db_puzzle.csv.zst`)

### 2.1 Runtime & Offline Execution

Both runtimes available on the development host support **native Zstd decompression with zero external binaries**:
- **Primary (recommended):** **Node.js `v24+`** via `node:zlib.createZstdDecompress()` + streaming `node:readline` (same JS/TS ecosystem and shares `themes-catalog.json`).
- **Equivalent fallback:** **Python `3.14+`** via `compression.zstd.open()` (PEP 784).

```bash
# Production (~150k puzzles from the official Lichess CC0 dump):
node scripts/etl/build-dataset.mjs --input ./lichess_db_puzzle.csv.zst --out ./public/data --seed 20260401

# Local development / CI (~500 deterministic puzzles, no 300 MB download needed):
pnpm etl:sample
# equivalent to: node scripts/etl/build-dataset.mjs --sample --out ./public/data

# Integrity, 73-theme coverage, and size budget validation:
node scripts/etl/verify-dataset.mjs --dir ./public/data
```

**Input CSV schema (`lichess_db_puzzle.csv.zst`):**
`PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags`
(The ETL script automatically detects and skips the header row when it starts with `PuzzleId,`).

### 2.2 Curation & Stratification Criteria (~150,000 Puzzles)

The pipeline streams the `.csv.zst` archive while staying under **≤ 250 MB peak RAM** (never loading all ~5M rows into memory):

1. **Structural validation:** `moves = Moves.split(' ')` with `moves.length >= 2 && moves.length % 2 === 0`; valid 6-field `FEN`; `Themes` contains at least 1 recognized official slug.
2. **3-tier quality filtering (tiers relax only when tail buckets or rare themes fall short of quota):**
   - **Tier 1 (default):** `Popularity >= 85`, `NbPlays >= 100`, `RatingDeviation <= 85`.
   - **Tier 2 (fallback for `<600` / `>=2600` buckets or rare themes):** `Popularity >= 75`, `NbPlays >= 50`, `RatingDeviation <= 100`.
   - **Tier 3 (last resort for ultra-rare themes such as `killBoxMate`, `vukovicMate`, `epauletteMate`, `underPromotion`):** `Popularity >= 60`, `NbPlays >= 25`, `RatingDeviation <= 120`.
3. **Stratification across 25 rating buckets of 100 points (`r_400` through `r_2800`):**
   - Bucket key: `bucket = Math.min(2800, Math.max(400, Math.floor(rating / 100) * 100))` → `r_${bucket}`.
   - Within each bucket, candidates are ranked by Tier then quality score (`Popularity * 2 + Math.log10(NbPlays) * 10 - RD * 0.2`) with deterministic tie-breaking via `sha256(seed + PuzzleId)` for full reproducibility:

| Buckets | Rating Range | Quota / Bucket | Subtotal | Product Role |
|---|---|---:|---:|---|
| `r_400`, `r_500` | `0–599` | 2,500 | 5,000 | Beginners + Puzzle Rush warm-up |
| `r_600`, `r_700` | `600–799` | 4,500 | 9,000 | Early Rush ramp and novice pool |
| `r_800` .. `r_2100` (14 buckets) | `800–2199` | 8,000 | 112,000 | Core pool covering 95% of ranked players |
| `r_2200`, `r_2300` | `2200–2399` | 6,000 | 12,000 | Advanced players / deep Rush runs |
| `r_2400`, `r_2500` | `2400–2599` | 4,000 | 8,000 | Master tier / high Rush tail |
| `r_2600`, `r_2700` | `2600–2799` | 1,500 | 3,000 | Elite challenges |
| `r_2800` | `2800+` | 1,000 | 1,000 | Extreme ceiling |
| **Total (25 shards)** | **400–2800+** | — | **150,000** | **Canonical deduplicated corpus** |

4. **Guaranteed minimum coverage across all 73 official themes:**
   - Every official theme has a guaranteed floor of `min(400, available_in_dump)` rating-stratified puzzles in the canonical corpus. If any theme falls below its floor after bucket selection, extra puzzles for that theme replace the lowest-priority puzzles in their corresponding buckets (preserving exactly 150k unique IDs).
   - The 73 `public/data/themes/{slug}.json` files are **theme views** generated from the 150k corpus, capped at **3,000 puzzles/theme** (rating-stratified and sorted by `rating ASC, id ASC` for O(log N) binary-search slicing by rating range on the client).
5. **Daily puzzle selection (`daily.json`):**
   - **730 puzzles** (2 full years), `Rating` in `1100..2000`, `Popularity >= 95`, `NbPlays >= 1000`, without repeating the primary tactical theme on consecutive days.

### 2.3 Compact Static Shard Format

Each puzzle is serialized as a positional tuple (`CompactPuzzleRow`), saving ~42% over verbose JSON objects:

```ts
// [id, fen, moves, rating, rd, themeIds, gameRef]
type CompactPuzzleRow = [
  string,   // 0: PuzzleId (5 chars, e.g. "00sHx")
  string,   // 1: FEN BEFORE the opponent's setup move
  string,   // 2: Space-separated UCI moves (moves[0] = opponent setup, moves[1] = player reply, ...)
  number,   // 3: Integer rating
  number,   // 4: Integer RatingDeviation
  number[], // 5: Numeric theme indexes 0..72 referencing manifest.json#themes
  string    // 6: Relative GameUrl suffix without "https://lichess.org/" (e.g. "yyznMorx/black#34")
];
```

**Sample files under `public/data/`:**

- `public/data/manifest.json`:
```json
{
  "version": "2026-04-v1",
  "generatedAt": "2026-04-01T00:00:00Z",
  "totalPuzzles": 150000,
  "themes": ["advancedPawn", "advantage", "anastasiaMate", "..."],
  "buckets": {
    "r_400": { "min": 0, "max": 499, "count": 2500, "bytes": 355000, "sha8": "a1b2c3d4" },
    "r_1200": { "min": 1200, "max": 1299, "count": 8000, "bytes": 1160000, "sha8": "9f8e7d6c" }
  },
  "themeShards": {
    "fork": { "count": 3000, "minRating": 410, "maxRating": 2740, "bytes": 435000 }
  },
  "daily": { "epochDate": "2026-01-01", "count": 730, "bytes": 106000 }
}
```
- `public/data/buckets/r_1200.json` *(sorted by `id ASC` for cursor stability)*:
```json
{
  "v": "2026-04-v1",
  "bucket": "r_1200",
  "rows": [
    ["00sHx","q3k1nr/1pp1nQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 b k - 0 17","e8d7 a2e6 d7d8 f7f8",1240,76,[12,14,55],"yyznMorx/black#34"]
  ]
}
```
- `public/data/themes/fork.json` *(sorted by `rating ASC, id ASC` for binary-search rating slicing)*:
```json
{
  "v": "2026-04-v1",
  "theme": "fork",
  "rows": [
    ["01AbC","...","e2e4 ...",480,81,[29,61],"abc12345#18"]
  ]
}
```
- `public/data/daily.json`:
```json
{
  "v": "2026-04-v1",
  "epochDate": "2026-01-01",
  "rows": [
    ["02XyZ","...","...",1420,74,[29,41],"def67890/black#42"]
  ]
}
```

### 2.4 Size Budget (Raw JSON vs. Brotli on Vercel Edge)

Shards are stored as plain `.json` in `public/data/`; the **Vercel Edge Network** applies **Brotli (`Content-Encoding: br`) automatically** without requiring client-side JS decompression (~145 bytes/row raw; ~42 bytes/row Brotli):

| Artifact | File Count | Raw Size (JSON) | Transferred (Brotli CDN) |
|---|---:|---:|---:|
| `manifest.json` | 1 file | ~9.8 KB | **~2.1 KB** |
| `daily.json` (730 puzzles) | 1 file | ~99.7 KB | **~34 KB** |
| 1 typical bucket (`r_1200.json`, 8k puzzles) | 1 file | ~1.08 MB | **~374 KB** |
| All buckets (`r_400`..`r_2800`, 150k puzzles) | 25 files | ~20.0 MB | **~6.9 MB** |
| 1 full theme (`fork.json`, 3k puzzle cap) | 1 file | ~425 KB | **~147 KB** |
| All themes (73 files) | 73 files | ~18.8 MB | **~6.5 MB** |
| **Total static dataset (100 files)** | **100 files** | **~38.8 MB** | **~13.4 MB** |
| **Initial mobile payload to start playing** | `manifest` + 1 bucket | ~1.09 MB | **~376 KB** |

> Measured via `pnpm etl:verify` (Brotli q11): the initial mobile load totals `2.14 KB` (`manifest.json`) + `373.65 KB` (`r_1200.json`) = **375.8 KB** (~376 KB). The ~38.8 MB static footprint (~13.4 MB estimated Brotli) fits comfortably within Vercel Hobby static deployment limits, and parsing a ~1.1 MB JSON shard takes ~12 ms on mid-range smartphones.

### 2.5 Complete Taxonomy of All 73 Official Lichess Themes (`scripts/etl/themes-catalog.json`)

Verified exact listing of all **73 official theme slugs** from `lichess-org/lila/translation/source/puzzleTheme.xml` (excluding UI-only keys absent from the CSV: `mix`, `playerGames`, `promotePawnToQueenRookOrMinor`, `puzzleDownloadInformation`), grouped into **7 UI categories** with their exact **PT-BR display labels** (`23 + 25 + 3 + 6 + 5 + 4 + 7 = 73`):

1. **Tactical Motifs — *Motivos Táticos* (23):** `attraction` (Atração), `capturingDefender` (Eliminar o Defensor), `clearance` (Liberação), `collinearMove` (Lance Colinear), `defensiveMove` (Lance Defensivo), `deflection` (Desvio), `discoveredAttack` (Ataque Descoberto), `discoveredCheck` (Xeque Descoberto), `doubleCheck` (Xeque Duplo), `exposedKing` (Rei Exposto), `fork` (Garfo), `hangingPiece` (Peça Pendurada), `interference` (Interferência), `intermezzo` (Lance Intermediário), `kingsideAttack` (Ataque na Ala do Rei), `pin` (Cravada), `queensideAttack` (Ataque na Ala da Dama), `quietMove` (Lance Silencioso), `sacrifice` (Sacrifício), `skewer` (Espeto), `trappedPiece` (Peça Presa), `xRayAttack` (Raio-X), `zugzwang` (Zugzwang).
2. **Checkmate Patterns — *Padrões de Mate* (25):** `anastasiaMate` (Mate de Anastásia), `arabianMate` (Mate Árabe), `backRankMate` (Mate do Corredor), `balestraMate` (Mate Balestra), `blindSwineMate` (Mate dos Porcos Cegos), `bodenMate` (Mate de Boden), `cornerMate` (Mate no Canto), `doubleBishopMate` (Mate dos Dois Bispos), `dovetailMate` (Mate Cauda de Pomba), `epauletteMate` (Mate da Dragona), `hookMate` (Mate do Gancho), `killBoxMate` (Mate da Caixa), `mate` (Xeque-Mate), `mateIn1` (Mate em 1), `mateIn2` (Mate em 2), `mateIn3` (Mate em 3), `mateIn4` (Mate em 4), `mateIn5` (Mate em 5+), `morphysMate` (Mate de Morphy), `operaMate` (Mate da Ópera), `pillsburysMate` (Mate de Pillsbury), `smotheredMate` (Mate Afogado), `swallowstailMate` (Mate Cauda de Andorinha), `triangleMate` (Mate do Triângulo), `vukovicMate` (Mate de Vuković).
3. **Game Phases — *Fases do Jogo* (3):** `opening` (Abertura), `middlegame` (Meio-Jogo), `endgame` (Final).
4. **Specific Endgames — *Finais Específicos* (6):** `bishopEndgame` (Final de Bispos), `knightEndgame` (Final de Cavalos), `pawnEndgame` (Final de Peões), `queenEndgame` (Final de Damas), `queenRookEndgame` (Final de Dama e Torre), `rookEndgame` (Final de Torres).
5. **Goals & Evaluation — *Objetivos & Avaliação* (5):** `advancedPawn` (Peão Avançado), `advantage` (Vantagem), `attackingF2F7` (Ataque em f2/f7), `crushing` (Vantagem Decisiva), `equality` (Igualdade).
6. **Special Moves — *Lances Especiais* (4):** `castling` (Roque), `enPassant` (En Passant), `promotion` (Promoção), `underPromotion` (Subpromoção).
7. **Length & Origin — *Duração & Origem* (7):** `oneMove` (1 Lance), `short` (Curto — 2 lances), `long` (Longo — 3 lances), `veryLong` (Muito Longo — 4+ lances), `master` (Partida de Mestre), `masterVsMaster` (Mestre vs. Mestre), `superGM` (Super GM).

> **ETL Worker Rule:** `verify-dataset.mjs` MUST assert that `themes-catalog.json` contains all 73 slugs above with zero duplicates and fail the build if an unmapped slug appears in the CSV.

---

## 3. Puzzle Engine & Validation

### 3.1 Shared TypeScript Contracts (`src/types/`)

```ts
// src/types/puzzle.ts
export type Side = 'w' | 'b';
export type PuzzleMode = 'ranked' | 'rush' | 'theme' | 'daily' | 'review';

export type CompactPuzzleRow = [
  id: string,
  fen: string,
  moves: string,
  rating: number,
  rd: number,
  themeIds: number[],
  gameRef: string,
];

export interface Puzzle {
  id: string;
  fen: string;             // Position BEFORE moves[0] (opponent setup move)
  moves: string[];         // UCI moves: [opp0, player1, opp2, player3, ...]
  rating: number;
  rd: number;
  themes: string[];        // Slugs decoded via manifest.themes
  gameUrl: string;         // "https://lichess.org/" + gameRef
  playerColor: Side;       // Opposite of the side to move in the initial FEN
}

// src/types/profile.ts
export type BoardTheme = 'clube' | 'nogueira' | 'ardosia';
export type InitialRatingOption = 800 | 1200 | 1600;

export interface GlickoRating {
  rating: number;          // Default: 1200 (or initialRating 800 | 1200 | 1600) | Min clamp: 400
  rd: number;              // Initial: 350 | Clamp: [45, 350]
  volatility: number;      // Initial: 0.06
  lastUpdatedAt: number;   // Epoch ms
}

export interface RushRecords {
  '3m': number;
  '5m': number;
  survival: number;
}

export interface PlayerPreferences {
  soundEnabled: boolean;
  showCoordinates: boolean;
  autoAdvance: boolean;           // Default: false; when true, advances after autoAdvanceDelayMs on solve
  autoAdvanceDelayMs: number;     // Default: 900 (cancellable via Analisar/Pausar)
  boardTheme: BoardTheme;         // Default: 'clube' (#ebecd0/#739552), 'nogueira' (#ecd8b8/#a97a54), 'ardosia' (#dee3e6/#7e96a3)
}

export interface MistakeEntry {
  puzzleId: string;
  bucketKey: string;              // e.g. "r_1500" (enables on-demand shard hydration)
  puzzleRating: number;
  themes: string[];
  failCount: number;
  successStreak: number;
  box: 0 | 1 | 2 | 3 | 4;         // Leitner SRS box (mastered after solving again in box 4)
  nextReviewAt: number;           // Epoch ms (when due for review)
  lastFailedAt: number;           // Epoch ms
  updatedAt: number;              // Epoch ms (used for delta sync & conflict merge)
  mastered: boolean;              // True once mastered in box 4 (leaves active due queue)
  cachedRow?: CompactPuzzleRow;   // Optional local-only snapshot for 100% offline review
}

export interface PlayerProfile {
  id: string;                            // Local UUID v4 (or Postgres userId after login/migration)
  nickname: string;                      // 3..20 chars (^[a-zA-Z0-9_]{3,20}$ for accounts)
  isGuest: boolean;                      // True while local-only guest; false once linked to a Postgres account
  avatarColor: string;                   // Deterministic hex/CSS token
  seed: number;                          // Immutable uint32 for bijective anti-repetition permutation
  datasetVersion: string;                // e.g. "2026-04-v1"
  createdAt: number;                     // Epoch ms
  updatedAt: number;                     // Epoch ms
  lastSyncedAt: number;                  // Local sync watermark (epoch ms; 0 until first sync)
  glicko: GlickoRating;
  streak: number;
  bestStreak: number;
  totalSolved: number;
  totalAttempted: number;
  rushRecords: RushRecords;
  dailyCompleted: Record<string, 'solved' | 'failed'>; // "YYYY-MM-DD" -> status
  bucketCursors: Record<string, number>; // e.g. { r_1500: 42 }
  themeCursors: Record<string, number>;  // e.g. { fork: 18 }
  preferences: PlayerPreferences;
}

// src/types/session.ts
export type PuzzlePhase =
  | 'loading'
  | 'opponent_setup'
  | 'player_turn'
  | 'opponent_reply'
  | 'solved'
  | 'failed'
  | 'analyzing';

export interface PuzzleAttempt {
  id: string;
  profileId: string;
  puzzleId: string;
  mode: PuzzleMode;
  themeSlug?: string;
  result: 'solved' | 'failed' | 'hint_used';
  movesPlayed: string[];   // Player UCI moves
  timeMs: number;
  puzzleRating: number;
  ratingBefore?: number;
  ratingAfter?: number;
  createdAt: number;
}

export interface PuzzleSessionState {
  phase: PuzzlePhase;
  puzzle: Puzzle | null;
  fen: string;             // Current position rendered on the board
  moveIndex: number;       // Next expected index in puzzle.moves
  lastMove: { from: string; to: string } | null;
  wrongMove: { from: string; to: string } | null;
  hintLevel: 0 | 1 | 2;    // 0: none | 1: origin square | 2: origin->destination arrow
  hadError: boolean;       // True after first error or hint (blocks rating gain on retry)
  startedAt: number;
  historyFens: string[];   // Position history for navigation in 'analyzing' phase
  viewPly: number;         // Currently viewed ply in 'analyzing' phase
}

// src/types/auth.ts
export interface AuthUser {
  id: string;
  nickname: string;
  createdAt: number;
}

export interface AuthState {
  status: 'loading' | 'guest' | 'authenticated';
  user: AuthUser | null;
}

export interface SeenDelta {
  puzzleId: string;
  status: 'solved' | 'failed';
  updatedAt: number;
}

export interface GuestMigrationBundle {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
}

export interface SyncPushPayload {
  profile: PlayerProfile;
  seen: SeenDelta[];       // Seen & mistakes batches capped at <= 500 items per push request
  mistakes: MistakeEntry[];
  clientSyncAt: number;
}

export interface SyncPullResponse {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
  serverTime: number;
}

export interface RegisterRequest {
  nickname: string;               // 3..20 chars: ^[a-zA-Z0-9_]{3,20}$
  password: string;               // 4..128 chars
  initialRating?: InitialRatingOption;  // 800 | 1200 | 1600 (used for fresh accounts; guest rating wins on migration)
  rememberMe?: boolean;           // true => 30-day persistent cookie | false => session cookie
  guestData?: GuestMigrationBundle;    // Optional local guest snapshot for automatic migration
}

export interface LoginRequest {
  nickname: string;
  password: string;
  rememberMe?: boolean;           // true => 30-day persistent cookie | false => session cookie
}

export interface AuthResponse {
  user: AuthUser;
  profile: PlayerProfile;
  seen?: SeenDelta[];
  mistakes?: MistakeEntry[];
  serverTime: number;
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
```

### 3.2 Puzzle State Machine (`src/core/puzzle-machine.ts`)

```text
  [loading]
      │ puzzle hydrated + Chess(puzzle.fen)
      ▼
[opponent_setup] ──(applies moves[0] after 350ms; 150ms in Rush)──► [player_turn]
                                                                       │   ▲
         ┌────────────────────── wrong move ───────────────────────────┤   │
         ▼                                                             │   │ (applies moves[moveIndex]
     [failed] ◄──(Rush: immediate fail / Others: log error + SRS)      │   │  after 280ms; 120ms in Rush)
         │                                                             │   │
         │                                               correct move  │   │
         │                                              (or mate-in-1) ▼   │
         │                                                  ┌───► [opponent_reply]
         │                                                  │   (if moveIndex+1 < moves.length)
         │                                                  │
         │                            final move OR         ▼
         │                            chess.isCheckmate() [solved] ──(if autoAdvance && !analyzing:
         │                                                  │         next puzzle after 900ms, cancellable)
         └───────────── click "Analisar" ───────────────────┴──► [analyzing]
```

**Strict validation rules in `applyPlayerMove(state, from, to, promotion?)`:**

1. **Phase guard:** Moves are accepted only in `phase === 'player_turn'` (or free exploration in `phase === 'analyzing'`).
2. **Legality via `chess.js`:** Executes `chess.move({ from, to, promotion })`. If `null` or thrown → **illegal move** (no penalty; piece snaps back silently).
3. **UCI normalization:** `uci = from + to + (move.promotion ?? '')`.
4. **Correctness check + Official Lichess Mate-in-1 Exception:**
   - **Case A (mainline):** `uci === puzzle.moves[state.moveIndex]`.
   - **Case B (official Lichess mate-in-1 exception):** `chess.isCheckmate() === true` **on any legal move by the player**. Even if `uci !== puzzle.moves[state.moveIndex]` (e.g., an alternate rook or queen checkmate in 1), the puzzle is **immediately accepted as `solved`**.
   - If **Case A** and `state.moveIndex + 1 === puzzle.moves.length` (or **Case B**) → transition to `solved`.
   - If **Case A** and more moves remain → increment `moveIndex` and transition to `opponent_reply`.
5. **Wrong move handling:**
   - If neither Case A nor Case B holds:
     - **Automatic SRS enqueue:** In v1.0, first-attempt mistakes in **`ranked`** mode automatically record the puzzle in `mistake_queue` via `recordMistakeEntry(...)` (and mistakes made inside `review` demote the Leitner box back to `0`). Expanding automatic SRS enqueue to `rush`, `theme`, and `daily` modes is planned for v1.1.
     - **`rush` mode:** Immediately transitions to `failed`, deducts 1 life, logs `PuzzleAttempt`, and advances to the next puzzle (or ends the run if `lives === 0`).
     - **`ranked` / `theme` / `daily` / `review` modes:** On the **1st failure** (`!hadError`), records `failed` in `PuzzleAttempt` and applies the Glicko-2 loss (in `ranked` only). Transitions to `failed`, highlights the wrong square for ~500 ms, and shows bottom actions: **Tentar novamente** (reverts the move back to `player_turn` with `hadError = true`, no rating gain), **Ver solução**, **Analisar**, or **Próximo**.
6. **Optional cancellable auto-advance (`usePuzzleSession.ts`):**
   - When `phase` enters `'solved'` in `ranked`, `theme`, or `review` and `profile.preferences.autoAdvance === true`, starts a timer for `preferences.autoAdvanceDelayMs` (default `900 ms`) with a subtle countdown progress indicator on the *Próximo* button.
   - Clicking **Analisar**, stepping through moves, or clicking **Pausar** immediately cancels the timer. Auto-advance does not fire in `daily` (single puzzle per day); `rush` always advances automatically (~220 ms).
7. **Promotion:** When a pawn reaches rank 8/1 without `promotion` specified, `PuzzleBoard` intercepts the move and opens `PromotionModal` before calling `applyPlayerMove`.

### 3.3 Glicko-2, Spaced Repetition (SRS) & Mode Rules

- **Glicko-2 (`src/core/glicko2.ts`):** Standard Mark Glickman implementation (`τ = 0.5`, scaling factor `173.7178`, `RD` clamped to `[45, 350]`, minimum rating `400`). Each puzzle acts as an opponent `(puzzle.rating, puzzle.rd)`. Score `s = 1` iff `solved && !hadError && hintLevel === 0`; otherwise `s = 0`. Applied only in `ranked` mode and at most once per puzzle.
- **Spaced Repetition Mistake Review (`src/core/srs.ts`):**
  - 5-level Leitner algorithm (`box 0..4`), decoupled from Glicko-2 rating and bucket cursors:
    - **New mistake (`ranked` mode in v1.0; `rush`/`theme`/`daily` planned for v1.1):** inserts or resets entry to `box = 0`, `failCount += 1`, `successStreak = 0`, `mastered = false`, `nextReviewAt = now` (mistakes made inside `review` itself schedule `now + 10 min` so other errors appear first).
    - **Clean first-try solve (no hints) in `review`:** increments `successStreak += 1` and promotes box intervals:
      - `box 0 → 1`: `+1 day` (`86_400_000 ms`)
      - `box 1 → 2`: `+3 days`
      - `box 2 → 3`: `+7 days`
      - `box 3 → 4`: `+21 days`
      - `box 4` solved cleanly again: `mastered = true` (leaves active due queue).
  - **Queue ordering:** Prioritizes due entries (`!mastered && nextReviewAt <= now`) sorted by `box ASC, lastFailedAt DESC` (most urgent/recent errors first). When none are due, offers *"Praticar fila antecipada"* sorted by `nextReviewAt ASC`.
  - **UI entry points:** Compact due-count chip (`Erros (N)`) in the header/profile and a featured *"Revisar meus erros"* card at the top of the **Temas** tab opening `ReviewView.tsx` (keeping the mobile Bottom Nav clean at 4 ergonomic tabs).
- **Puzzle Rush (`src/core/rush-engine.ts`):**
  - Variants: `3m` (180,000 ms, 3 lives), `5m` (300,000 ms, 3 lives), `survival` (untimed, 3 lives).
  - Escalation curve for solved count `k`:
    `targetRating(k) = Math.min(2850, 500 + Math.round(k * 45 + Math.pow(k, 1.15) * 4))`
    *(Examples: `k=0 → 500`, `k=10 → 1006`, `k=20 → 1525`, `k=30 → 2050`, `k=40 → 2580`)*.
  - Silent background prefetch of `+100` and `+200` buckets via `shard-loader.ts` keeps transitions under 50 ms.
- **Daily Puzzle (`src/core/daily.ts`, `src/features/daily/DailyView.tsx`):**
  - Deterministic index: `dayIndex = daysBetween(manifest.daily.epochDate, localYYYYMMDD) % daily.rows.length` across **730 pre-curated daily puzzles**.
  - Renders an interactive **7-day selector strip** (today + the prior 6 days, marking solved / failed / pending); a shareable result card is planned for v1.1.

---

## 4. Simple Auth, Offline-First Sync (Vercel Storage Postgres) & Anti-Repetition

### 4.1 Auth Security, UX Contract & Guest Migration

The entry modal (`AuthModal.tsx`, matching `docs/mocks/mock-auth.html`) offers 3 direct paths—**no email required** and **zero demo accounts or hardcoded demo buttons in production**:

1. **Sign In (*Entrar*):** `Nickname` + `Password / PIN` + `Remember me` (`rememberMe`, default `true`). Validates against `users.password_hash` via Node `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt) and constant-time `crypto.timingSafeEqual`.
2. **Create Account (*Criar conta*):** `Nickname` + `Password / PIN` + starting skill level **`initialRating` (`800 | 1200 | 1600`)** + **`rememberMe`**. If a local **guest** profile already has progress in IndexedDB, `POST /api/auth/register` accepts its snapshot (`guestData`: profile + up to 500 `seen`/`mistakes` deltas; any larger remainder pushes automatically via `/api/sync/push`) for **seamless guest-to-account migration** preserving rating, streak, cursors, mistakes, and `seed`.
3. **Continue as Guest (*Continuar como visitante*):** 1 tap; immediately creates a local IndexedDB profile (`isGuest: true`, random uint32 `seed`) with zero network calls. At any time, the player can open `ProfileModal` → *"Salvar progresso na nuvem / Criar conta"* to upgrade and migrate automatically.

**Strict Auth Validation & Security Rules (`api/index.ts`, `api/_lib/auth.ts`, `api/_lib/rate-limit.ts`):**

| Control | Specification |
|---|---|
| **Nickname format** | `3–20` chars matching `^[a-zA-Z0-9_]{3,20}$`; stored with `nickname_norm = nickname.trim().toLowerCase()` (`UNIQUE`). |
| **Password / PIN** | `4–128` chars; hashed as `scrypt$<hexSalt>$<hexKey>` using 16-byte random salt (`N=16384, r=8, p=1`) + `crypto.timingSafeEqual`. |
| **Starting Rating** | `POST /api/auth/register` accepts `initialRating`: `800` (Iniciante), `1200` (Intermediário, default), or `1600` (Avançado). Ignored if migrating an existing guest profile with recorded progress. |
| **Session Cookies** | Opaque 32-byte `base64url` token; only `SHA-256(token)` is persisted in `sessions`. Cookie: `pchess_session=<token>; HttpOnly; Path=/; SameSite=Lax` (`+ Secure` in production HTTPS). When `rememberMe === true`: `Max-Age=2592000` (30-day TTL). When `rememberMe === false`: **session cookie** (omits `Max-Age`/`Expires`; server-side expiry capped at 24h). |
| **Rate Limiting** | Backed by the PostgreSQL `auth_attempts` table (`api/_lib/rate-limit.ts`) on `POST /api/auth/login` and `POST /api/auth/register` (sliding window per hashed client IP and per hashed `nickname_norm`, max **8 failed attempts / 15 min**). Exceeding the threshold returns `429 Too Many Requests` with `Retry-After`. |
| **HTTP Hardening** | Every `/api/*` response sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` (with broader security headers—`CSP`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`—being standardized in Onda 1). All `POST` endpoints enforce `Content-Type: application/json` (`415 Unsupported Media Type` otherwise), a `512 KB` request body limit (`413`), and `Origin` vs. `Host` validation (`403 Forbidden` on cross-origin mismatch; CSRF defense-in-depth alongside `SameSite=Lax`). |
| **Sync Batch Cap** | `POST /api/sync/push` enforces batch limits (`<= 500` items per batch, rejecting oversized payloads with `400`). The client chunks larger offline backlogs via `chunkSyncDeltas` into `<= 500`-item batches. |
| **No Demo Backdoors** | Zero seeded demo users, bypass tokens, or hardcoded demo login buttons anywhere in production code or UI. |

Guest-to-account migration happens automatically on **account registration** (`POST /api/auth/register` accepts the local `guestData` snapshot whenever the guest profile has recorded progress). **Signing in** (`POST /api/auth/login`) switches directly to the cloud account and pulls its remote snapshot without merging local guest progress.

**Single Catch-All Vercel Function Router (`api/index.ts`):**
- Uses standard Web **`Request` / `Response`** APIs (exporting `GET`, `POST`, `OPTIONS`, and `handleApiRequest(req: Request): Promise<Response>`).
- Routed in Vercel production via `vercel.json` rewrite `"/api/(.*)" -> "/api/index?__route=$1"`.
- Routes:
  - `GET /api/health`
  - `POST /api/auth/register`
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - `GET /api/auth/me`
  - `GET /api/sync/pull?since=<ms>`
  - `POST /api/sync/push`
- Mounted directly inside `vite.config.ts` as local dev/preview server middleware (no `vercel dev` required) and invoked directly in Vitest (`tests/api/api.test.ts`) with standard `new Request(...)` objects.

### 4.2 Offline-First Persistence: IndexedDB + Vercel Storage (Neon Postgres)

**Immediate Local Writes (`src/storage/db.ts` — IndexedDB `pchess_db` v1, 4 stores):**
`localStorage` stores only the active profile pointer (`pchess:activeProfileId`) for flicker-free synchronous boot. Structured state lives in 4 IndexedDB stores (with graceful fallback to `localStorage` if IndexedDB is unavailable in restricted contexts):
- `profiles` (`keyPath: 'id'`): full `PlayerProfile` snapshot, including `lastSyncedAt` (epoch ms).
- `seen_puzzles` (`keyPath: ['profileId', 'puzzleId']`, indexes `by_profile` on `profileId` and `by_profile_updated` on `['profileId', 'updatedAt']`): `{ profileId, puzzleId, status: 'solved' | 'failed', updatedAt }`. Handles 100k+ IDs/profile (~2–4 MB), loaded into an in-memory `Set<string>` at boot (< 15 ms for 10k IDs).
- `mistake_queue` (`keyPath: ['profileId', 'puzzleId']`, indexes `by_profile_due` on `['profileId', 'mastered', 'nextReviewAt']` and `by_profile_updated` on `['profileId', 'updatedAt']`): `MistakeEntry` rows (including local `cachedRow` for offline review).
- `attempts` (`keyPath: 'id'`, index `by_profile_ts`): local history of the last 1,000 attempts (FIFO pruned; not synced to cloud).

> Note: There is **no `sync_queue` store**. Delta tracking uses the indexed `updatedAt` timestamps on `profiles`, `seen_puzzles`, and `mistake_queue` compared against `profile.lastSyncedAt`.

**Cloud Database Architecture (`api/_lib/db.ts`):**
- **Production (Vercel Storage → Neon Postgres):**
  - Free Tier envelope: **1 GB storage**, **100 CU-hours/month**, **5 GB egress**, **scale-to-zero after 5 minutes** of inactivity with automatic wake-up. Deploy Neon in **`aws-us-east-1`** to match Vercel's default `iad1` region.
  - Connection string: `process.env.POSTGRES_URL || process.env.DATABASE_URL` (pooled via PgBouncer).
  - Driver: standard **`pg` (`Pool`)** wired with **`@vercel/functions` (`attachDatabasePool(pool)`)** so idle pool connections settle cleanly across serverless invocations.
  - **Self-Hosted Portability:** 100% standard PostgreSQL SQL (`$1..$N` placeholders, `BIGINT`, `DOUBLE PRECISION`, `BOOLEAN`, `JSONB`, `UNNEST` upserts) with zero proprietary client SDKs—moving to any self-hosted Postgres later requires only swapping `DATABASE_URL`.
- **Local Development & Vitest (`@electric-sql/pglite`):**
  - Installed as a **`devDependency`**.
  - Dynamically imported (`await import('@electric-sql/pglite')`) **ONLY when `!process.env.VERCEL && !process.env.DATABASE_URL && !process.env.POSTGRES_URL`**.
  - Excluded from Vercel Function bundles via `excludeFiles` in `vercel.json` so PGlite WASM is never shipped to production.
  - Runs real PostgreSQL in **`.local/pchess-pg`** during `pnpm dev` and **`memory://`** during `pnpm test` (Vitest).

**PostgreSQL Schema (`api/_lib/schema.ts`):**
Runtime DDL statements (`SCHEMA_STATEMENTS`) are defined in `api/_lib/schema.ts` and executed idempotently on cold start via `ensureSchema()` in `api/_lib/db.ts`. Strict PostgreSQL typing rules: **`BIGINT`** (never `INTEGER`) for all epoch-ms timestamps and uint32 `seed`; **`DOUBLE PRECISION`** for Glicko-2 floats; **`BOOLEAN`** for flags; **`JSONB`** for structured maps/arrays; `$1..$N` parameterized queries; and `INSERT ... SELECT ... FROM UNNEST(...) ON CONFLICT DO UPDATE` batch upserts.

```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  nickname_norm TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,                  -- format: scrypt$<hexSalt>$<hexKey>
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                  -- sha256(cookieToken)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seed BIGINT NOT NULL,                         -- uint32 stored safely in BIGINT
  dataset_version TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  rating DOUBLE PRECISION NOT NULL,
  rd DOUBLE PRECISION NOT NULL,
  volatility DOUBLE PRECISION NOT NULL,
  glicko_updated_at BIGINT NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  total_solved INTEGER NOT NULL DEFAULT 0,
  total_attempted INTEGER NOT NULL DEFAULT 0,
  rush_records JSONB NOT NULL DEFAULT '{"3m":0,"5m":0,"survival":0}'::jsonb,
  daily_completed JSONB NOT NULL DEFAULT '{}'::jsonb,
  bucket_cursors JSONB NOT NULL DEFAULT '{}'::jsonb,
  theme_cursors JSONB NOT NULL DEFAULT '{}'::jsonb,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS seen_puzzles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('solved', 'failed')),
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX IF NOT EXISTS idx_seen_user_ts ON seen_puzzles(user_id, updated_at);

CREATE TABLE IF NOT EXISTS mistake_queue (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  bucket_key TEXT NOT NULL,
  puzzle_rating INTEGER NOT NULL,
  themes JSONB NOT NULL DEFAULT '[]'::jsonb,
  fail_count INTEGER NOT NULL DEFAULT 1,
  success_streak INTEGER NOT NULL DEFAULT 0,
  box SMALLINT NOT NULL DEFAULT 0 CHECK (box BETWEEN 0 AND 4),
  mastered BOOLEAN NOT NULL DEFAULT FALSE,
  next_review_at BIGINT NOT NULL,
  last_failed_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX IF NOT EXISTS idx_mistakes_due ON mistake_queue(user_id, mastered, next_review_at);
CREATE INDEX IF NOT EXISTS idx_mistakes_updated ON mistake_queue(user_id, updated_at);

CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,                         -- ip:<sha256_prefix> or nick:<sha256_prefix>
  attempts INTEGER NOT NULL,
  window_start BIGINT NOT NULL,
  locked_until BIGINT NOT NULL DEFAULT 0
);
```

**Batch Upserts via `UNNEST` (`api/_lib/merge.ts` / `api/index.ts`):**
To keep `POST /api/sync/push` fast and minimize Neon compute usage, `seen_puzzles` and `mistake_queue` deltas are upserted in single statements using PostgreSQL `UNNEST` arrays (`$1..$N`):

```sql
INSERT INTO seen_puzzles (user_id, puzzle_id, status, updated_at)
SELECT $1, puzzle_id, status, updated_at
FROM UNNEST($2::text[], $3::text[], $4::bigint[]) AS t(puzzle_id, status, updated_at)
ON CONFLICT (user_id, puzzle_id) DO UPDATE SET
  status = CASE
    WHEN EXCLUDED.updated_at > seen_puzzles.updated_at THEN EXCLUDED.status
    WHEN EXCLUDED.updated_at = seen_puzzles.updated_at AND EXCLUDED.status = 'solved' THEN 'solved'
    ELSE seen_puzzles.status
  END,
  updated_at = GREATEST(seen_puzzles.updated_at, EXCLUDED.updated_at);
```

And symmetrically for `mistake_queue`:

```sql
INSERT INTO mistake_queue (
  user_id, puzzle_id, bucket_key, puzzle_rating, themes,
  fail_count, success_streak, box, mastered, next_review_at, last_failed_at, updated_at
)
SELECT
  $1, puzzle_id, bucket_key, puzzle_rating, themes,
  fail_count, success_streak, box, mastered, next_review_at, last_failed_at, updated_at
FROM UNNEST(
  $2::text[], $3::text[], $4::int[], $5::jsonb[],
  $6::int[], $7::int[], $8::smallint[], $9::boolean[],
  $10::bigint[], $11::bigint[], $12::bigint[]
) AS t(
  puzzle_id, bucket_key, puzzle_rating, themes,
  fail_count, success_streak, box, mastered, next_review_at, last_failed_at, updated_at
)
ON CONFLICT (user_id, puzzle_id) DO UPDATE SET
  bucket_key     = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.bucket_key ELSE mistake_queue.bucket_key END,
  puzzle_rating  = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.puzzle_rating ELSE mistake_queue.puzzle_rating END,
  themes         = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.themes ELSE mistake_queue.themes END,
  fail_count     = GREATEST(mistake_queue.fail_count, EXCLUDED.fail_count),
  success_streak = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.success_streak ELSE mistake_queue.success_streak END,
  box            = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.box ELSE mistake_queue.box END,
  mastered       = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.mastered ELSE mistake_queue.mastered END,
  next_review_at = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.next_review_at ELSE mistake_queue.next_review_at END,
  last_failed_at = GREATEST(mistake_queue.last_failed_at, EXCLUDED.last_failed_at),
  updated_at     = GREATEST(mistake_queue.updated_at, EXCLUDED.updated_at);
```

**Simplified Offline-First Sync Client (`src/storage/sync-client.ts`):**
- Single module—**no `ProfileSyncAdapter` / `LocalOnlyAdapter` / `RemoteSyncAdapter` boilerplate** and **no `sync_queue` store**.
- When `profile.isGuest === true`, sync calls are no-ops; all writes remain purely local in IndexedDB.
- When authenticated:
  1. Every local mutation stamps `updatedAt = Date.now()` in IndexedDB.
  2. **Push trigger (Neon CU-hour friendly):** schedules a **15–30s debounce** (default `20,000 ms`) after activity, flushes early once **~5 puzzles** have been completed since the last push, and flushes immediately on **`pagehide`** / `visibilitychange` (`hidden`, using `fetch(..., { keepalive: true })`) and **`online`** reconnection.
  3. On push, reads local `seen_puzzles` and `mistake_queue` rows where **`updatedAt > profile.lastSyncedAt`** using the IndexedDB `by_profile_updated` indexes, chunks into `<= 500`-item batches, posts to `POST /api/sync/push`, applies the merged server response locally, and advances `profile.lastSyncedAt = response.serverTime`.
  4. **Pull trigger & monotonic `server_updated_at` watermark:** calls `GET /api/sync/pull?since=<lastSyncedAt>` on app boot, login, and throttled tab focus (when stale > 60s), allowing Neon Postgres to scale cleanly to zero after 5 minutes of inactivity. Onda 1 standardizes incremental pull filtering on server-assigned `server_updated_at` timestamps so client clock skew cannot cause another device to miss synced deltas.
- **Deterministic Conflict Resolution (`api/_lib/merge.ts` — Mobile ↔ Desktop):**
  - `bucketCursors` / `themeCursors`: `Math.max(local, remote)` per key (cursors never regress).
  - `rushRecords` / `bestStreak` / `totalSolved` / `totalAttempted`: `Math.max(local, remote)` (with counter reconciliation).
  - `glicko` and `preferences`: latest `glicko.lastUpdatedAt` / `updatedAt` wins.
  - `seen_puzzles` and `dailyCompleted`: set union by `puzzle_id` / date (`'solved'` wins ties at equal timestamps).
  - `mistake_queue`: newest `updatedAt` wins per `puzzleId` while preserving `Math.max(failCount)` and `Math.max(lastFailedAt)`.

### 4.3 Cross-Session Anti-Repetition Guarantee (Mobile & Desktop)

To ensure a player never loops back to the start of a shard when switching devices or receives puzzles already solved in another mode, `src/core/selector.ts` layers **3 guarantees**:

1. **Deterministic Bijective Permutation per Profile & Shard:**
   For a shard of length `N` and key `shardKey` (e.g., `"r_1500"` or `"theme:fork"`):
   - Derive `h1 = fnv1a32(profile.seed + ':' + shardKey + ':o')` and `h2 = fnv1a32(profile.seed + ':' + shardKey + ':s')`.
   - `offset = h1 % N`.
   - `stride` = smallest integer `>= (h2 % (N - 1)) + 1` such that `gcd(stride, N) === 1`.
   - Mapped index: `rowIndex(cursor) = (offset + cursor * stride) % N`.
   - **Mathematical guarantee:** Because this is a bijection on `ℤ_N`, it visits **100% of the N puzzles in a unique order per profile with zero repeats** before wrapping.
2. **Persisted & Synced Cursors per Bucket and Theme (`bucketCursors` / `themeCursors`):**
   - Each delivered puzzle advances `cursor` in IndexedDB and syncs to Postgres on the next debounced push. Opening the app on another device resumes at the exact next `cursor` in **O(1)**.
   - In **Ranked** mode, selects the target bucket with gentle spread (`70%` at `glicko.rating`'s bucket, `15%` at `-100`, `15%` at `+100`, clamped to `400..2800`).
   - In **Theme** mode with rating filter `[minRating, maxRating]`, binary-searches the contiguous slice in O(log N) (`rating ASC, id ASC`) and applies the bijective permutation over that slice, skipping already-seen IDs.
3. **Global `Set<string>` Filter (`seen_puzzles`):**
   - Before delivering `rows[rowIndex(cursor)]`, verifies `!seenSet.has(puzzle.id)`. Guarantees a puzzle seen in **Themes**, **Rush**, or **Daily** will never reappear in **Ranked** (and vice versa), even across devices or dataset version bumps.
   - If a bucket is exhausted (`cursor >= N`), selection expands smoothly to adjacent buckets (`±100`).

### 4.4 Intentionally Excluded from MVP: Portable Export Codes (`TransferModal` / `PC1-...`)

`TransferModal`, the `PC1-...` `CompressionStream` Base64URL backup codec, and `#import=` hash routing are **intentionally excluded from the MVP**. Creating a lightweight account (Nickname + Password/PIN, no email required) takes ~10 seconds and automatically migrates all local guest progress into PostgreSQL, eliminating manual export/import complexity and dead code.

---

## 5. Mobile-First Strategy, PWA & Caching Hygiene

### 5.1 Breakpoints & Zero-Scroll Single-Screen Layout

Designed first for one-handed mobile play (`360×740` up to `430×932`), ensuring the chessboard **never induces vertical scroll**:

- Root gameplay container: `height: 100dvh` (fallback `100vh`), `overflow: hidden`, `overscroll-behavior: none` (prevents pull-to-refresh while dragging pieces).
- **Mobile Portrait (`< 768px`):** exact vertical stack with zero overflow:
  1. **Compact Header (`44px`):** `pchess` mark, primary metric (Rating / Clock+Lives / Progress), subtle due-mistakes chip + sync indicator, and Profile/Account trigger.
  2. **Status / Eval Strip (`32px`):** turn prompt (e.g., `"Sua vez — Brancas"`), instant solve/error feedback; morphs into a slim horizontal `EvalBar` (`+2.4` / `M3`) during `analyzing`.
  3. **Centered Square Board:** `size = min(100vw, calc(100dvh - 204px - env(safe-area-inset-top) - env(safe-area-inset-bottom)))` — keeps squares ≥ `44×44px` on `360px`-wide phones.
  4. **Touch Action Bar (`48px`):** thumb-friendly buttons (`min-h-[44px]`): Dica, Solução / Analisar, Próximo (with subtle countdown bar when `autoAdvance` is enabled).
  5. **Bottom Nav (`56px + env(safe-area-inset-bottom)`):** 4 fixed thumb-zone tabs (**Ranqueado**, **Rush**, **Temas**, **Diário**; **Revisar erros** opens in 1 tap from the header chip or the featured card atop **Temas**).
- **Tablet (`768px–1023px`) & Desktop (`>= 1024px`):**
  - Bottom Nav transitions to a left **Sidebar Rail** (`72px` tablet / `220px` desktop) with a direct badged link to **Revisar erros**.
  - 2-column workspace: `[16px vertical EvalBar (in analysis) + Board min(78dvh, 640px)]` on the left + **`340px` side panel** on the right with status, controls, quick auto-advance toggle, stats, and docked `AnalysisPanel`.

### 5.2 Touch Gestures & Board Interaction (`PuzzleBoard.tsx`)

- Mandatory CSS on the board container: `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;`.
- **First-class hybrid Drag + Tap-to-Move:**
  - Tapping a friendly piece selects it and renders legal target indicators (`chess.moves({ square, verbose: true })`).
  - Tapping a legal target square plays the move; tapping another friendly piece switches selection; tapping elsewhere clears selection.
  - Dragging (`onPieceDrop` via `react-chessboard` v5 `options`) works concurrently; `allowDragging` is disabled outside `player_turn` / `analyzing`.
- **Promotion:** `PromotionModal` anchored near the promotion square with 4 large touch targets (`≥ 52×52px`).
- **Haptic feedback (Android):** `navigator.vibrate?.(12)` on move/solve and `navigator.vibrate?.([25, 35, 25])` on error (gracefully ignored on iOS).

### 5.3 Web Audio with First-Touch Unlock (`src/audio/sound-manager.ts`)

- iOS Safari and Chrome Android suspend `AudioContext` until the first user gesture.
- At bootstrap, register a global `{ once: true, capture: true }` listener on `pointerdown` and `keydown` to instantiate/resume `AudioContext` (`ctx.resume()`) and play a 1-sample silent buffer (iOS WebKit unlock requirement).
- All effects (`move`, `capture`, `check`, `correct`, `wrong`, `rushTick`, `finish`) are synthesized in Web Audio with short envelopes (< 80 ms): **0 KB of audio files**, < 10 ms latency, 100% offline, honoring `profile.preferences.soundEnabled`.

### 5.4 Installable PWA, Vercel Routing & Cache Hygiene

- **`public/manifest.webmanifest`:**
  - `name`: `"pchess — Puzzles de Xadrez"`, `short_name`: `"pchess"`, `start_url`: `"/"`, `display`: `"standalone"`, `orientation`: `"portrait-primary"`, `theme_color`: `"#1d1c1a"`, `background_color`: `"#1d1c1a"`, icons `192x192`, `512x512`, and `maskable`.
- **iOS Safari metadata (`index.html`):**
  - `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
  - `<meta name="apple-mobile-web-app-capable" content="yes">`
  - `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`
  - `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`
- **Install UX (`usePwaInstall`):** captures `beforeinstallprompt` on Android/Chrome; on non-standalone iOS Safari, displays a compact 1-line tip (*"Compartilhar → Adicionar à Tela de Início"*).

**`vercel.json` Routing, Caching & Bundle Rules:**
- **Function bundling (`functions`):** `api/index.ts` sets `excludeFiles: "node_modules/@electric-sql/pglite/**"` (`memory: 512`, `maxDuration: 15`) so PGlite WASM is never bundled into the Vercel Function.
- **API & SPA Rewrites:** Routes `/api/(.*)` to `/api/index?__route=$1`, and rewrites client SPA routes to `/index.html` while **explicitly excluding `/api/*`, `/data/*`, `/engine/*`, `/icons/*`, `/assets/*`, Service Worker files, and requests with file extensions**, preventing missing data/engine assets from silently returning HTML.
- **HTTP `Cache-Control` & Security Headers:**
  - `/data/manifest.json` and `/data/daily.json`: `public, max-age=300, stale-while-revalidate=86400` (**never `immutable`** — allows dataset refreshes and daily calendar updates without stale lock-in).
  - `/data/buckets/:path*` and `/data/themes/:path*`: `public, max-age=86400, stale-while-revalidate=604800` (or `immutable` when requested with `?v=<manifest.version>`).
  - `/engine/:path*`: `public, max-age=31536000, immutable`.
  - `/api/:path*`: `no-store` (also enforced alongside `X-Content-Type-Options: nosniff` in `api/index.ts`, with standard app-wide security headers being added in `vercel.json` in Onda 1).

**Service Worker Caching Policies (Workbox via `vite-plugin-pwa`):**
- `workbox.globIgnores: ['data/**', 'engine/**']` (prevents precaching ~38 MB of puzzle shards or Stockfish WASM during SW install).
- `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/data\//, /^\/engine\//]`.

| URL Pattern | Workbox Strategy | Limit / Behavior |
|---|---|---|
| App Shell (`index.html`, JS, CSS, icons) | `Precache` (generated at build) | Excludes `data/**` and `engine/**`; background updates with reload banner. |
| `/api/*` | `NetworkOnly` | Never cached by the Service Worker; offline resilience is handled by IndexedDB + `lastSyncedAt` delta sync. |
| `/data/manifest.json`, `/data/daily.json` | `StaleWhileRevalidate` | Instant offline boot with background refresh matching the `max-age=300` origin policy. |
| `/data/buckets/*.json`, `/data/themes/*.json` | `CacheFirst` | LRU capped at **`maxEntries: 20`** to stay safely within iOS/WebKit storage quotas. |
| `/engine/stockfish-lite-single.*` | `CacheFirst` | Lazy-fetched only on first *Analisar* click; fully offline thereafter. |

---

## 6. Parallel Worker Execution Plan

With visual prototypes approved (`brand/brand-preview.html`, `docs/mocks/mock-preview.html`, `docs/mocks/mock-auth.html`), implementation executes in **3 waves with strict exclusive file ownership** (zero merge conflicts between concurrent workers):

### Wave 0 — Foundation, Canonical Tokens & Frozen Contracts (1 Worker, short blocker)

| Track | Exclusive File Scope | Definition of Done (DoD) |
|---|---|---|
| **W0: Scaffold, PWA, Vercel & Contracts** | `package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, `.gitignore`, `index.html`, `public/manifest.webmanifest`, `public/icons/*`, `scripts/copy-stockfish.mjs`, `src/styles/*`, `src/types/*`, `tests/fixtures/sample-data/*`, moving prototypes to `docs/mocks/*` | `pnpm build` and `tsc --noEmit` pass; `src/styles/tokens.css` mirrors `brand/brand-preview.html` including the 3 board themes (`clube`, `nogueira`, `ardosia`); `src/types/*` frozen (`InitialRatingOption`, `BoardTheme`, `MistakeEntry`, `lastSyncedAt`, `autoAdvance`, `auth.ts`, no `BackupPayload`); `vercel.json` configures `excludeFiles` for PGlite, non-immutable `max-age=300, stale-while-revalidate=86400` on `manifest.json`/`daily.json`, `/api/(.*)` rewrite to `/api/index?__route=$1`, and SPA rewrites excluding `/api/*`, `/data/*`, `/engine/*`, and static files; `vite.config.ts` mounts `api/index.ts` in dev and sets Workbox `globIgnores: ['data/**', 'engine/**']`, `/api/*` `NetworkOnly`, and shard LRU `maxEntries: 20`; `stockfish-lite-single` copied to `public/engine/`. |

### Wave 1 — 5 Fully Parallel Workers (100% disjoint file ownership)

| Track | Exclusive File Scope | Definition of Done (DoD) |
|---|---|---|
| **W1: Lichess CC0 ETL & Dataset** | `scripts/etl/*`, generated `public/data/*` | `build-dataset.mjs` streams `lichess_db_puzzle.csv.zst` via Node 24 native Zstd (and supports `--sample`); builds ~150k puzzles, 25 buckets, all **73 official themes** (with PT-BR labels), and `daily.json`; `verify-dataset.mjs` asserts 0 duplicates, exactly 73 slugs, theme floors, and ~376 KB initial mobile payload. |
| **W2: Backend Auth & Sync (Vercel Postgres / PGlite)** | `api/index.ts`, `api/_lib/*`, `tests/api/*` | Single catch-all Web `Request`/`Response` router handling `/api/health`, `/api/auth/{register,login,logout,me}`, and `/api/sync/{pull,push}`; `pg` + `attachDatabasePool` for `POSTGRES_URL`/`DATABASE_URL` and lazy dynamic `@electric-sql/pglite` when `!process.env.VERCEL && !DATABASE_URL && !POSTGRES_URL` (`.local/pchess-pg` dev, `memory://` Vitest); PostgreSQL DDL (`api/_lib/schema.ts`: `BIGINT`, `DOUBLE PRECISION`, `BOOLEAN`, `JSONB`, `auth_attempts`), `$1..$N` queries, and `UNNEST` batch upserts; Nickname `^[a-zA-Z0-9_]{3,20}$`, Password `4–128` chars (`scrypt` + `timingSafeEqual`), `initialRating` (`800 \| 1200 \| 1600`), `rememberMe` (`30d` vs session cookie), rate limiting (`api/_lib/rate-limit.ts`), `Cache-Control: no-store`, `Content-Type: application/json`, `Origin`/`Host` validation, `<= 500` push cap, zero demo accounts; `tests/api/*` green in Vitest. |
| **W3: Core Engine, Glicko-2, SRS & Storage** | `src/core/*`, `src/storage/*`, `src/audio/*`, `tests/unit/*` | State machine with official Lichess **mate-in-1** exception; Glicko-2, `srs.ts` (Leitner 0..4), Rush engine, Daily, bijective anti-repetition selector, `CompactPuzzleRow` hydration (`hydrate.ts`, no `PC1-...` codec); 4-store IndexedDB (`profiles`, `seen_puzzles`, `mistake_queue`, `attempts` — no `sync_queue`) + single `sync-client.ts` pushing `updatedAt > lastSyncedAt` deltas (`<= 500`/batch) with 20s debounce / 5 puzzles / `visibilitychange` / `pagehide` / `online`; Web Audio first-touch unlock; 100% green in Vitest. |
| **W4: Stockfish WASM & Post-Puzzle Analysis** | `src/engine/*`, `src/hooks/useStockfishAnalysis.ts`, `src/components/analysis/{EvalBar,AnalysisPanel}.tsx` | Client lazy-loads `/engine/stockfish-lite-single.js` (`MultiPV=2`, depth 14 / `movetime 1500ms`), cancels stale searches on rapid move stepping via `stop` + `isready` barrier, normalizes `cp`/`mate` scores to White's perspective in `EvalBar`, and exposes arrows for the top 2 lines. |
| **W5: Mobile-First UI, Auth, Board & Modes** | `src/main.tsx`, `src/App.tsx`, `src/hooks/{useAuth,useProfile,usePuzzleSession,usePwaInstall}.ts`, `src/components/{layout,auth,board/PuzzleBoard,board/PromotionModal,profile/ProfileModal}/*`, `src/features/*` | Faithful `pt-BR` UI matching `brand/brand-preview.html`, `docs/mocks/mock-preview.html`, and `docs/mocks/mock-auth.html`; `AuthModal` (Sign In / Create Account with `initialRating` & `rememberMe` / Guest + migration; **zero demo buttons**); no `TransferModal`; `PuzzleBoard` (`react-chessboard` v5 `options`, drag + tap-to-move, `touch-action: none`, `clube`/`nogueira`/`ardosia` themes); all 4 main tabs + `ReviewView` (*Revisar meus erros*) + cancellable auto-advance toggle. |

### Wave 2 — Integration, E2E QA & Mobile/PWA Audit (1 Worker)

| Track | Exclusive File Scope | Definition of Done (DoD) |
|---|---|---|
| **W6: Integration & E2E QA** | `tests/e2e/*` + targeted glue fixes across tracks | Playwright green on **Mobile (`390×844` touch)** and **Desktop (`1280×800`)** covering: (1) guest → automatic migration on account creation (`initialRating` + `rememberMe`) and login in a 2nd context syncing rating/cursors/mistakes without repeating puzzles; (2) Ranked + Glicko-2 + optional auto-advance (and cancellation on *Analisar*); (3) alternate mate-in-1 acceptance; (4) Rush `3m`/`5m`/`Survival`; (5) all 73 Themes + rating range filter; (6) Daily Puzzle + lazy Stockfish post-puzzle analysis; (7) Mistake Review (Leitner SRS box promotion & demotion); (8) offline gameplay via Service Worker with `updatedAt > lastSyncedAt` delta sync on reconnect, auth rate-limit/security verification, and zero vertical overflow on mobile. |

### Wave 1 Dispatch Rules
- Every Wave 1 worker **treats `docs/architecture.md` and `src/types/*` as immutable contracts**.
- If W5 needs a signature change in `src/core/*`, `src/storage/*`, or `api/*`, it coordinates through the orchestrator instead of editing files outside its track.
- W1 can run the full 150k ETL pipeline in parallel while W2, W3, W4, and W5 develop and test against `pnpm etl:sample` and local PGlite.
