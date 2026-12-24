# pchess — Blueprint Técnico do MVP

> Documento executável de arquitetura para o **pchess** (`p` de puzzles): aplicação web/PWA mobile-first de puzzles de xadrez com custo operacional **$0**, hospedada na **Vercel (plano Hobby)** com **Vercel Functions + Turso (libSQL)** para sincronização Celular ↔ PC offline-first, construída sobre ~150.000 puzzles reais da base **Lichess CC0** e pronta para execução paralela por múltiplos workers.

---

## 0. Decisões Arquiteturais & Stack

| Camada | Escolha | Motivo Técnico |
|---|---|---|
| **Frontend** | React 19 + Vite 6 + TypeScript 5.8 + Tailwind CSS v4 | Build estático rápido, tipagem estrita e CSS-first consumindo os tokens de `brand/brand-preview.html` como fonte única de verdade. |
| **Xadrez & Tabuleiro** | `chess.js` (`^1.1`) + `react-chessboard` (`^5`) | Validação oficial de regras/mate; **atenção:** v5 consolidou props no objeto `options` (`<Chessboard options={...} />`). |
| **Análise Pós-Puzzle** | `stockfish` (`lite-single` WASM) em Web Worker | ~1,7–2,5 MB comprimido, **sem `SharedArrayBuffer`** e sem headers COOP/COEP; carregamento **lazy** (só ao clicar em *Analisar*). |
| **Dataset ($0)** | ~150k puzzles Lichess CC0 em shards JSON estáticos | Servido pela borda da **Vercel** com Brotli automático; carga inicial mobile de apenas **~345 KB** (`manifest.json` + 1 bucket). |
| **Deploy & Backend ($0)** | **Vercel (plano Hobby)** + **Vercel Functions (`/api/...`)** | SPA + 6 funções serverless no mesmo repositório (abaixo do limite de 12 funções do plano Hobby), zero CORS e cookies `HttpOnly` first-party. |
| **Banco & Sync Offline-First** | **IndexedDB** (escrita imediata) + **Turso (libSQL/SQLite)** | Autenticação simples (Apelido + Senha/PIN, sem obrigar e-mail) com `scrypt` + cookie `HttpOnly`; driver `@libsql/client` usa arquivo SQLite local no dev. Modo visitante funciona 100% offline com migração automática ao criar conta. |
| **Mobile & PWA** | `vite-plugin-pwa` (Workbox) + layout `100dvh` sem scroll | Instalável no Android/iOS, cache offline dos shards já baixados, `touch-action: none`, auto-avanço opcional e Web Audio destravado no 1º toque. |
| **Testes** | Vitest (unitário `src/core` + integração `api/` em SQLite local) + Playwright | Validação determinística do motor/API e fluxos touch E2E em `390×844` e `1280×800`. |

**Recursos do MVP:**
1. **Ranqueado Ilimitado** (Glicko-2 contínuo com anti-repetição e auto-avanço opcional).
2. **Puzzle Rush / Sobrevivência** (`3 min`, `5 min`, `Sobrevivência` com 3 vidas).
3. **Treino por Tema Tático** (todos os **73 temas oficiais Lichess** em 7 categorias PT-BR + faixa de rating).
4. **Puzzle do Dia + Análise Pós-Puzzle** (calendário determinístico + Stockfish WASM single-thread).
5. **Revisar Meus Erros (Repetição Espaçada / SRS)** — fila persistida local + nuvem para treinar especificamente os padrões errados.

**Fonte única de verdade visual (`brand/brand-preview.html` → `src/styles/tokens.css`):**
Na Onda 0, todos os tokens visuais em `src/styles/tokens.css` devem derivar diretamente de `brand/brand-preview.html` (superfícies `#1d1c1a`, `#272522`, `#171614`, `#302d29`; destaque `#81b64c` / `#26784d`; creme `#ebecd0`; texto `#f2f1e8` / `#aba79c`; semânticos `#e5a00d` / `#d9483b`; fontes `Plus Jakarta Sans` e `IBM Plex Mono`) e dos **3 temas de tabuleiro canônicos**:
- **`clube`** (*Clube Verde*, padrão): casas claras `#ebecd0` / escuras `#739552`
- **`nogueira`** (*Nogueira*): casas claras `#ecd8b8` / escuras `#a97a54`
- **`ardosia`** (*Ardósia*): casas claras `#dee3e6` / escuras `#7e96a3`

---

## 1. Estrutura de Pastas do Repositório

```text
chess-puzzles/
├── brand/                             # Identidade visual e tokens (fonte única de verdade; não editar por workers de código)
├── mock-preview.html                  # Protótipo visual de jogo (não editar por workers de código)
├── mock-auth.html                     # Protótipo visual de Entrar / Criar conta / Visitante (não editar por workers de código)
├── vercel.json                        # Rewrites SPA (preservando /api/*) e Cache-Control imutável para /data/*
├── docs/
│   └── architecture.md                # Este blueprint
├── api/                               # Vercel Functions (Node 24, 6 endpoints HTTP + helpers internos _lib/)
│   ├── _lib/                          # Prefixo "_" não vira endpoint na Vercel
│   │   ├── db.ts                      # @libsql/client (Turso em produção | file:./.local/pchess.db em dev/testes)
│   │   ├── schema.sql                 # DDL idempotente (users, sessions, profiles, seen_puzzles, mistake_queue)
│   │   ├── auth.ts                    # Hash scrypt (Node crypto) + timingSafeEqual + cookie HttpOnly de sessão
│   │   └── merge.ts                   # Merge determinístico offline-first entre cliente e servidor
│   ├── auth/
│   │   ├── register.ts                # POST /api/auth/register (Apelido + Senha/PIN + migração automática de visitante)
│   │   ├── login.ts                   # POST /api/auth/login (valida credenciais, emite cookie HttpOnly)
│   │   ├── logout.ts                  # POST /api/auth/logout (revoga sessão e limpa cookie)
│   │   └── me.ts                      # GET  /api/auth/me (estado da sessão + perfil resumido)
│   └── sync/
│       ├── pull.ts                    # GET  /api/sync/pull?since=<ms> (snapshot + deltas seen_puzzles e mistake_queue)
│       └── push.ts                    # POST /api/sync/push (envia lote offline-first e devolve estado consolidado)
├── scripts/
│   ├── copy-stockfish.mjs             # Copia stockfish-*-lite-single.{js,wasm} de node_modules para public/engine/
│   └── etl/
│       ├── build-dataset.mjs          # Pipeline ETL streaming em Node 24 (Zstd nativo)
│       ├── themes-catalog.json        # Fonte única de verdade dos 73 temas Lichess (categorias + PT-BR)
│       └── verify-dataset.mjs         # Valida integridade, 73 temas, cotas, distribuição e tamanho dos shards
├── public/
│   ├── manifest.webmanifest           # Manifesto PWA (standalone, ícones, theme_color #1d1c1a)
│   ├── icons/                         # icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
│   ├── engine/                        # stockfish-lite-single.js + stockfish-lite-single.wasm (gitignored, copiado no build)
│   └── data/                          # Shards gerados pelo ETL (produção via CDN; --sample para dev local)
│       ├── manifest.json              # Versão, dicionário de 73 temas (0..72), contagem e hashes dos shards
│       ├── daily.json                 # 730 puzzles (2 anos) para o Puzzle do Dia
│       ├── buckets/
│       │   ├── r_400.json             # Rating 0–499
│       │   ├── r_500.json             # Rating 500–599
│       │   ├── ...
│       │   └── r_2800.json            # Rating 2800+ (total: 25 arquivos)
│       └── themes/
│           ├── fork.json              # Até 3.000 puzzles estratificados por rating
│           └── ...                    # 73 arquivos (1 por tema oficial Lichess)
├── src/
│   ├── main.tsx                       # Bootstrap React + registro do Service Worker PWA
│   ├── App.tsx                        # Shell + roteamento de abas/modos + import por hash (#import=...)
│   ├── styles/
│   │   ├── tokens.css                 # Variáveis CSS canônicas copiadas de brand/brand-preview.html
│   │   └── globals.css                # Tailwind v4 + utilitários dvh, safe-area e touch-action
│   ├── types/                         # Contratos puros compartilhados entre frontend, core e api/
│   │   ├── puzzle.ts                  # Puzzle, CompactPuzzleRow, DatasetManifest, ThemeCatalogEntry
│   │   ├── profile.ts                 # BoardTheme, PlayerProfile, GlickoRating, RushRecords, MistakeEntry, BackupPayload
│   │   ├── session.ts                 # PuzzlePhase, PuzzleSessionState, PuzzleAttempt, RushConfig
│   │   ├── auth.ts                    # AuthUser, AuthState, SyncPullResponse, SyncPushPayload
│   │   └── engine.ts                  # EngineEval, EngineLine, StockfishState
│   ├── core/                          # Lógica 100% pura (ZERO imports de React, DOM ou IndexedDB)
│   │   ├── glicko2.ts                 # Cálculo Glicko-2 (rating, RD, volatility)
│   │   ├── puzzle-machine.ts          # Máquina de estados + validação chess.js + exceção mate-em-1
│   │   ├── selector.ts                # Permutação determinística bijetiva, cursores e filtro anti-repetição
│   │   ├── srs.ts                     # Repetição espaçada Leitner (caixas 0..4) para "Revisar meus erros"
│   │   ├── rush-engine.ts             # Curva de rating do Rush, cronômetro e regra de 3 vidas
│   │   ├── daily.ts                   # Mapeamento determinístico de data local YYYY-MM-DD -> daily.json
│   │   ├── themes.ts                  # Acesso tipado ao catálogo PT-BR (73 temas em 7 categorias)
│   │   └── codec.ts                   # Hidratação de CompactPuzzleRow + compressão/Base64URL de backup PC1
│   ├── storage/                       # Persistência local offline-first + sincronização com /api/*
│   │   ├── db.ts                      # Wrapper IndexedDB (pchess_db) com fallback gracioso para localStorage
│   │   ├── profile-store.ts           # CRUD de perfis locais, fila de erros, perfil ativo e merge visitante->conta
│   │   ├── shard-loader.ts            # Fetch com cache em memória, dedup de requests e pré-carga de buckets
│   │   └── sync-adapter.ts            # Interface ProfileSyncAdapter + LocalOnlyAdapter + RemoteSyncAdapter (Vercel/Turso)
│   ├── workers/
│   │   ├── stockfish.worker.ts        # Web Worker UCI dedicado para stockfish-lite-single
│   │   └── stockfish-client.ts        # Cliente assíncrono com cancelamento, debounce e throttling de UCI info
│   ├── audio/
│   │   └── sound-manager.ts           # Sintetizador Web Audio (0 KB) + unlock automático no 1º toque iOS/Android
│   ├── hooks/
│   │   ├── useAuth.ts                 # Sessão (Entrar / Criar conta / Visitante / Logout) + migração automática
│   │   ├── useProfile.ts              # Contexto do perfil ativo, preferências (boardTheme, autoAdvance) e sync status
│   │   ├── usePuzzleSession.ts        # Integra puzzle-machine + auto-avanço + som + Glicko + SRS + storage
│   │   ├── useStockfish.ts            # Hook lazy para análise pós-puzzle (MultiPV=2)
│   │   └── usePwaInstall.ts           # Captura beforeinstallprompt + detecção iOS Safari standalone
│   ├── components/
│   │   ├── layout/
│   │   │   ├── AppShell.tsx           # Sidebar rail (desktop) + BottomNav (mobile) + header + indicador sync/erros
│   │   │   └── BottomNav.tsx          # Navegação inferior para polegar + env(safe-area-inset-bottom)
│   │   ├── auth/
│   │   │   └── AuthModal.tsx          # Entrar / Criar conta (Apelido + Senha/PIN) / Continuar como visitante
│   │   ├── board/
│   │   │   ├── PuzzleBoard.tsx        # Wrapper react-chessboard v5 (drag + tap-to-move, setas, touch-action: none)
│   │   │   ├── EvalBar.tsx            # Barra de avaliação (vertical no desktop / horizontal fina no mobile)
│   │   │   └── PromotionModal.tsx     # Seletor de promoção mobile-friendly (D, T, B, C)
│   │   ├── analysis/
│   │   │   └── AnalysisDrawer.tsx     # Painel pós-puzzle: MultiPV=2, navegação de lances, "Tentar novamente"
│   │   └── profile/
│   │       ├── ProfileModal.tsx       # Conta/visitante, seletor de tema (Clube/Nogueira/Ardósia), toggle auto-avanço, som
│   │       └── TransferModal.tsx      # Backup opcional por código curto ou link #import=... (visitantes/export)
│   └── features/
│       ├── ranked/RankedView.tsx      # Modo 1: Ranqueado ilimitado (Glicko-2, streak, delta, auto-avanço)
│       ├── rush/RushView.tsx          # Modo 2: Rush 3m / 5m / Sobrevivência (3 vidas)
│       ├── themes/ThemesView.tsx      # Modo 3: Catálogo PT-BR (73 temas) + faixa de rating + atalho Revisar Erros
│       ├── daily/DailyView.tsx        # Modo 4: Puzzle do Dia + histórico recente + compartilhamento
│       └── review/ReviewView.tsx      # Modo 5: Revisar meus erros (Repetição Espaçada Leitner)
└── tests/
    ├── fixtures/sample-data/          # Micro-dataset determinístico (~500 puzzles) versionado para CI/testes
    ├── unit/                          # Vitest: glicko2, puzzle-machine, selector, srs, rush-engine, codec
    ├── api/                           # Vitest: auth (register/login/logout/me) + sync (pull/push/merge) em SQLite local
    └── e2e/                           # Playwright: fluxos críticos em mobile (390×844) e desktop (1280×800)
```

**Fronteira de dependências (DAG estrito):**
`types/` ← `core/` ← `{storage/, workers/, audio/}` ← `hooks/` ← `{components/, features/}`.
`api/` importa apenas `node:crypto`, `@libsql/client` e tipos puros de `src/types/`. Nenhum arquivo em `src/core/` pode importar `react`, `window`, `document` ou `indexedDB`.

---

## 2. Pipeline ETL da Base Lichess CC0 (`lichess_db_puzzle.csv.zst`)

### 2.1 Runtime & Execução Offline

Ambas as runtimes verificadas nesta máquina suportam **Zstd nativamente sem binários externos**:
- **Primário (recomendado):** **Node.js `v24.15.0`** via `node:zlib.createZstdDecompress()` + `node:readline` em streaming (mesmo ecossistema JS/TS do projeto e compartilha `themes-catalog.json`).
- **Alternativa equivalente:** **Python `3.14.5`** via `compression.zstd.open()` (PEP 784).

```bash
# Produção (~150k puzzles a partir do dump oficial CC0):
node scripts/etl/build-dataset.mjs --input ./lichess_db_puzzle.csv.zst --out ./public/data --seed 20260401

# Desenvolvimento / CI (~500 puzzles sem precisar baixar 300 MB):
node scripts/etl/build-dataset.mjs --sample --out ./public/data

# Validação de integridade, 73 temas e orçamento de tamanho:
node scripts/etl/verify-dataset.mjs --dir ./public/data
```

**Schema de entrada (`lichess_db_puzzle.csv.zst`):**
`PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags`
(O script detecta e pula automaticamente a linha de cabeçalho se começar com `PuzzleId,`).

### 2.2 Critérios de Curadoria & Estratificação (~150.000 Puzzles)

O pipeline lê o stream `.csv.zst` em streaming mantendo **pico de RAM ≤ 250 MB** (nunca carrega os ~5 milhões de linhas em memória):

1. **Validação estrutural:** `moves = Moves.split(' ')` com `moves.length >= 2 && moves.length % 2 === 0`; `FEN` com 6 campos válidos; `Themes` contendo ao menos 1 tema reconhecido.
2. **Filtros de qualidade em 3 tiers (relaxamento só quando faltar cota em caudas/temas raros):**
   - **Tier 1 (padrão):** `Popularity >= 85`, `NbPlays >= 100`, `RatingDeviation <= 85`.
   - **Tier 2 (fallback para buckets `<600` / `>=2600` ou temas raros):** `Popularity >= 75`, `NbPlays >= 50`, `RatingDeviation <= 100`.
   - **Tier 3 (último recurso para temas raríssimos, ex. `killBoxMate`, `vukovicMate`, `epauletteMate`, `underPromotion`):** `Popularity >= 60`, `NbPlays >= 25`, `RatingDeviation <= 120`.
3. **Estratificação em 25 buckets de 100 pontos (`r_400` a `r_2800`):**
   - Chave do bucket: `bucket = Math.min(2800, Math.max(400, Math.floor(rating / 100) * 100))` → `r_${bucket}`.
   - Seleção dentro de cada bucket prioriza `Tier 1` ordenado por score de qualidade (`Popularity * 2 + Math.log10(NbPlays) * 10 - RD * 0.2`) com desempate via hash determinístico `sha256(seed + PuzzleId)` para reprodutibilidade:

| Buckets | Faixa de Rating | Cotas por Bucket | Subtotal | Papel no Produto |
|---|---|---:|---:|---|
| `r_400`, `r_500` | `0–599` | 2.500 | 5.000 | Iniciantes + aquecimento do Puzzle Rush |
| `r_600`, `r_700` | `600–799` | 4.500 | 9.000 | Rampa inicial do Rush e base iniciante |
| `r_800` .. `r_2100` (14 buckets) | `800–2199` | 8.000 | 112.000 | Núcleo de 95% dos jogadores ranqueados |
| `r_2200`, `r_2300` | `2200–2399` | 6.000 | 12.000 | Jogadores avançados / Rush avançado |
| `r_2400`, `r_2500` | `2400–2599` | 4.000 | 8.000 | Nível mestre / cauda alta do Rush |
| `r_2600`, `r_2700` | `2600–2799` | 1.500 | 3.000 | Desafios de elite |
| `r_2800` | `2800+` | 1.000 | 1.000 | Teto extremo |
| **Total (25 shards)** | **400–2800+** | — | **150.000** | **Corpus canônico sem duplicatas** |

4. **Cobertura mínima dos 73 temas Lichess:**
   - Todo tema oficial tem piso garantido de `min(400, disponíveis_no_dump)` puzzles no corpus canônico (estratificados por rating). Se um tema ficar abaixo do piso após o preenchimento dos buckets, os puzzles extras do tema substituem os de menor prioridade nos respectivos buckets (mantendo 150k IDs únicos).
   - Os 73 shards `public/data/themes/{slug}.json` são **visões por tema** geradas a partir do corpus de 150k, limitadas a no máximo **3.000 puzzles/tema** (estratificados por rating e ordenados por `rating ASC, id ASC` para fatiamento O(log N) por faixa de rating no cliente).
5. **Seleção do `daily.json`:**
   - **730 puzzles** (2 anos de cobertura contínua), `Rating` entre `1100` e `2000`, `Popularity >= 95`, `NbPlays >= 1000`, sem repetir o mesmo tema tático principal em dias consecutivos.

### 2.3 Formato Compacto dos Shards Estáticos

Cada puzzle é serializado como uma tupla posicional (`CompactPuzzleRow`), economizando ~42% em relação a objetos JSON verbosos:

```ts
// [id, fen, moves, rating, rd, themeIds, gameRef]
type CompactPuzzleRow = [
  string,   // 0: PuzzleId (5 chars, ex: "00sHx")
  string,   // 1: FEN ANTES do lance de preparação do oponente
  string,   // 2: UCI separados por espaço (moves[0] = oponente, moves[1] = jogador...)
  number,   // 3: Rating inteiro
  number,   // 4: RatingDeviation inteiro
  number[], // 5: Índices numéricos 0..72 referenciando manifest.json#themes
  string    // 6: Sufixo relativo do GameUrl sem "https://lichess.org/" (ex: "yyznMorx/black#34")
];
```

**Exemplos dos arquivos em `public/data/`:**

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
- `public/data/buckets/r_1200.json` *(ordenado por `id ASC` para estabilidade do cursor)*:
```json
{
  "v": "2026-04-v1",
  "bucket": "r_1200",
  "rows": [
    ["00sHx","q3k1nr/1pp1nQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 b k - 0 17","e8d7 a2e6 d7d8 f7f8",1240,76,[12,14,55],"yyznMorx/black#34"]
  ]
}
```
- `public/data/themes/fork.json` *(ordenado por `rating ASC, id ASC` para busca binária de faixa)*:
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

### 2.4 Orçamento de Tamanho (JSON Bruto vs. Brotli na Vercel Edge)

Os shards ficam como `.json` limpos em `public/data/`; a **Vercel Edge Network** aplica **Brotli (`Content-Encoding: br`) automaticamente** sem exigir descompressão manual em JS (~145 bytes/tupla bruto; ~42 bytes/tupla em Brotli):

| Artefato | Quantidade | Tamanho Bruto (JSON) | Transferido (Brotli CDN) |
|---|---:|---:|---:|
| `manifest.json` | 1 arquivo | ~8 KB | **~2,5 KB** |
| `daily.json` (730 puzzles) | 1 arquivo | ~106 KB | **~32 KB** |
| 1 bucket típico (`r_1200.json`, 8k puzzles) | 1 arquivo | ~1,16 MB | **~340 KB** |
| Todos os buckets (`r_400`..`r_2800`, 150k puzzles) | 25 arquivos | ~21,8 MB | **~6,3 MB** |
| 1 tema cheio (`fork.json`, teto 3k puzzles) | 1 arquivo | ~435 KB | **~125 KB** |
| Todos os temas (73 arquivos, média ~1,5k/tema) | 73 arquivos | ~15,9 MB | **~4,6 MB** |
| **Total estático do dataset (100 arquivos)** | **100 arquivos** | **~37,8 MB** | **~10,9 MB** |
| **Payload inicial para começar a jogar no celular** | `manifest` + 1 bucket | ~1,17 MB | **~345 KB** |

> O payload inicial mobile soma `~2,5 KB` (`manifest.json`) + `~340 KB` (1 bucket típico) = **~345 KB** (incluindo cabeçalhos HTTP). O total de ~37,8 MB cabe com folga no deploy estático do plano Hobby da Vercel, e o parse de 1,16 MB JSON leva ~12 ms em smartphones intermediários.

### 2.5 Taxonomia Completa dos 73 Temas Oficiais Lichess em PT-BR (`scripts/etl/themes-catalog.json`)

Listagem exata dos **73 slugs oficiais** presentes em `lichess-org/lila/translation/source/puzzleTheme.xml` (excluindo chaves de UI não presentes no CSV: `mix`, `playerGames`, `promotePawnToQueenRookOrMinor`, `puzzleDownloadInformation`), agrupados em **7 categorias em PT-BR** (`23 + 25 + 3 + 6 + 5 + 4 + 7 = 73`):

1. **Motivos Táticos (23):** `attraction` (Atração), `capturingDefender` (Eliminar o Defensor), `clearance` (Liberação), `collinearMove` (Lance Colinear), `defensiveMove` (Lance Defensivo), `deflection` (Desvio), `discoveredAttack` (Ataque Descoberto), `discoveredCheck` (Xeque Descoberto), `doubleCheck` (Xeque Duplo), `exposedKing` (Rei Exposto), `fork` (Garfo), `hangingPiece` (Peça Pendurada), `interference` (Interferência), `intermezzo` (Lance Intermediário), `kingsideAttack` (Ataque na Ala do Rei), `pin` (Cravada), `queensideAttack` (Ataque na Ala da Dama), `quietMove` (Lance Silencioso), `sacrifice` (Sacrifício), `skewer` (Espeto), `trappedPiece` (Peça Presa), `xRayAttack` (Raio-X), `zugzwang` (Zugzwang).
2. **Padrões de Mate (25):** `anastasiaMate` (Mate de Anastásia), `arabianMate` (Mate Árabe), `backRankMate` (Mate do Corredor), `balestraMate` (Mate Balestra), `blindSwineMate` (Mate dos Porcos Cegos), `bodenMate` (Mate de Boden), `cornerMate` (Mate no Canto), `doubleBishopMate` (Mate dos Dois Bispos), `dovetailMate` (Mate Cauda de Pomba), `epauletteMate` (Mate da Dragona), `hookMate` (Mate do Gancho), `killBoxMate` (Mate da Caixa), `mate` (Xeque-Mate), `mateIn1` (Mate em 1), `mateIn2` (Mate em 2), `mateIn3` (Mate em 3), `mateIn4` (Mate em 4), `mateIn5` (Mate em 5+), `morphysMate` (Mate de Morphy), `operaMate` (Mate da Ópera), `pillsburysMate` (Mate de Pillsbury), `smotheredMate` (Mate Afogado), `swallowstailMate` (Mate Cauda de Andorinha), `triangleMate` (Mate do Triângulo), `vukovicMate` (Mate de Vuković).
3. **Fases do Jogo (3):** `opening` (Abertura), `middlegame` (Meio-Jogo), `endgame` (Final).
4. **Finais Específicos (6):** `bishopEndgame` (Final de Bispos), `knightEndgame` (Final de Cavalos), `pawnEndgame` (Final de Peões), `queenEndgame` (Final de Damas), `queenRookEndgame` (Final de Dama e Torre), `rookEndgame` (Final de Torres).
5. **Objetivos & Avaliação (5):** `advancedPawn` (Peão Avançado), `advantage` (Vantagem), `attackingF2F7` (Ataque em f2/f7), `crushing` (Vantagem Decisiva), `equality` (Igualdade).
6. **Lances Especiais (4):** `castling` (Roque), `enPassant` (En Passant), `promotion` (Promoção), `underPromotion` (Subpromoção).
7. **Duração & Origem (7):** `oneMove` (1 Lance), `short` (Curto — 2 lances), `long` (Longo — 3 lances), `veryLong` (Muito Longo — 4+ lances), `master` (Partida de Mestre), `masterVsMaster` (Mestre vs. Mestre), `superGM` (Super GM).

> **Regra para o worker de ETL:** `verify-dataset.mjs` deve validar que `themes-catalog.json` contém exatamente os 73 slugs oficiais acima sem duplicatas e falhar o build se algum slug inesperado aparecer no CSV sem mapeamento.

---

## 3. Motor de Puzzles & Validação

### 3.1 Contratos TypeScript (`src/types/`)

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
  fen: string;             // Posição ANTES de moves[0] (lance do oponente)
  moves: string[];         // UCI: [opp0, player1, opp2, player3, ...]
  rating: number;
  rd: number;
  themes: string[];        // Slugs decodificados via manifest.themes
  gameUrl: string;         // "https://lichess.org/" + gameRef
  playerColor: Side;       // Cor oposta ao turno da FEN inicial
}

// src/types/profile.ts
export type BoardTheme = 'clube' | 'nogueira' | 'ardosia';

export interface GlickoRating {
  rating: number;          // Inicial: 1500 | Clamp mínimo: 400
  rd: number;              // Inicial: 350  | Clamp: [45, 350]
  volatility: number;      // Inicial: 0.06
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
  autoAdvance: boolean;           // Padrão: false; quando true, avança após autoAdvanceDelayMs ao acertar
  autoAdvanceDelayMs: number;     // Padrão: 900 (cancelável clicando em Analisar/Pausar)
  boardTheme: BoardTheme;         // Padrão: 'clube' (#ebecd0/#739552), 'nogueira' (#ecd8b8/#a97a54), 'ardosia' (#dee3e6/#7e96a3)
}

export interface MistakeEntry {
  puzzleId: string;
  bucketKey: string;              // Ex: "r_1500" (permite carregar o puzzle sob demanda)
  puzzleRating: number;
  themes: string[];
  failCount: number;
  successStreak: number;
  box: 0 | 1 | 2 | 3 | 4;         // Caixa Leitner SRS (4 = dominado após novo acerto)
  nextReviewAt: number;           // Epoch ms (quando fica devido para revisão)
  lastFailedAt: number;           // Epoch ms
  updatedAt: number;              // Epoch ms (usado no merge de sync)
  mastered?: boolean;             // True quando acertado no box 4 (sai da fila ativa)
  cachedRow?: CompactPuzzleRow;   // Snapshot local opcional para revisão 100% offline
}

export interface PlayerProfile {
  id: string;                            // UUID v4 local (ou userId após login/migração)
  nickname: string;                      // 2..20 chars
  isGuest: boolean;                      // True enquanto visitante; false quando vinculado à conta Turso
  avatarColor: string;                   // Token hex/var determinístico
  seed: number;                          // uint32 imutável para permutação anti-repetição
  datasetVersion: string;                // Ex: "2026-04-v1"
  createdAt: number;
  updatedAt: number;
  glicko: GlickoRating;
  streak: number;
  bestStreak: number;
  totalSolved: number;
  totalAttempted: number;
  rushRecords: RushRecords;
  dailyCompleted: Record<string, 'solved' | 'failed'>; // "YYYY-MM-DD" -> status
  bucketCursors: Record<string, number>; // Ex: { r_1500: 42 }
  themeCursors: Record<string, number>;  // Ex: { fork: 18 }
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
  movesPlayed: string[];   // UCI jogados pelo usuário
  timeMs: number;
  puzzleRating: number;
  ratingBefore?: number;
  ratingAfter?: number;
  createdAt: number;
}

export interface PuzzleSessionState {
  phase: PuzzlePhase;
  puzzle: Puzzle | null;
  fen: string;             // Posição atual no tabuleiro
  moveIndex: number;       // Próximo índice esperado em puzzle.moves
  lastMove: { from: string; to: string } | null;
  wrongMove: { from: string; to: string } | null;
  hintLevel: 0 | 1 | 2;    // 0: nenhum | 1: casa origem | 2: seta origem->destino
  hadError: boolean;       // True após 1º erro ou dica (impede ganho de rating no retry)
  startedAt: number;
  historyFens: string[];   // Histórico para navegação em modo 'analyzing'
  viewPly: number;         // Ply atualmente visualizado em modo 'analyzing'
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

export interface SyncPushPayload {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
  clientSyncAt: number;
}

export interface SyncPullResponse {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
  serverTime: number;
}
```

### 3.2 Máquina de Estados do Puzzle (`src/core/puzzle-machine.ts`)

```text
  [loading]
      │ puzzle hidratado + Chess(puzzle.fen)
      ▼
[opponent_setup] ──(aplica moves[0] após 350ms; 150ms no Rush)──► [player_turn]
                                                                     │   ▲
         ┌────────────────────── lance errado ───────────────────────┤   │
         ▼                                                           │   │ (aplica moves[moveIndex]
     [failed] ◄──(Rush: fim imediato / Outros: registra erro + SRS)  │   │  após 280ms; 120ms no Rush)
         │                                                           │   │
         │                                              lance certo  │   │
         │                                             (ou mate-em-1)▼   │
         │                                                ┌───► [opponent_reply]
         │                                                │   (se moveIndex+1 < moves.length)
         │                                                │
         │                          último lance OU       ▼
         │                          chess.isCheckmate() [solved] ──(se autoAdvance=true e !analyzing:
         │                                                │         próximo puzzle após 900ms, cancelável)
         └────────────── clique "Analisar" ───────────────┴──► [analyzing]
```

**Regras estritas de validação em `applyPlayerMove(state, from, to, promotion?)`:**

1. **Guarda de fase:** só aceita jogadas em `phase === 'player_turn'` (ou exploração livre em `phase === 'analyzing'`).
2. **Legalidade via `chess.js`:** tenta `chess.move({ from, to, promotion })`. Se retornar `null`/exceção → **jogada ilegal** (não penaliza, devolve a peça silenciosamente).
3. **Normalização UCI:** `uci = from + to + (move.promotion ?? '')`.
4. **Checagem de acerto + Exceção Oficial de Mate em 1:**
   - **Caso A (linha principal):** `uci === puzzle.moves[state.moveIndex]`.
   - **Caso B (exceção oficial Lichess de mate em 1):** `chess.isCheckmate() === true` **com qualquer lance legal do jogador**. Mesmo que `uci !== puzzle.moves[state.moveIndex]` (ex.: duas torres ou dama/bispo dando mate em 1 diferente), o puzzle é **aceito imediatamente como `solved`**.
   - Se **Caso A** e `state.moveIndex + 1 === puzzle.moves.length` (ou **Caso B**) → transita para `solved`.
   - Se **Caso A** e ainda restam lances → incrementa `moveIndex` e transita para `opponent_reply`.
5. **Checagem de erro:**
   - Se não for Caso A nem Caso B:
     - **Enfileiramento automático no SRS:** todo erro na 1ª tentativa (em qualquer modo: `ranked`, `rush`, `theme`, `daily`) chama `recordMistake(puzzle)` na `mistake_queue` (no modo `review`, rebaixa a caixa Leitner para `0`).
     - **Modo `rush`:** transita imediatamente para `failed`, desconta 1 vida, registra `PuzzleAttempt` e agenda próximo puzzle (ou encerra o Rush se `lives === 0`).
     - **Modos `ranked` / `theme` / `daily` / `review`:** na **1ª falha** (`!hadError`), registra `failed` no `PuzzleAttempt` e computa a perda no Glicko-2 (somente em `ranked`). O estado transita para `failed`, exibe feedback visual por ~500 ms na casa errada e oferece na barra inferior: **Tentar novamente** (reverte o lance e volta para `player_turn` com `hadError = true`, sem ganho de rating), **Ver solução**, **Analisar** ou **Próximo**.
6. **Auto-avanço opcional (`usePuzzleSession.ts`):**
   - Quando `phase` entra em `'solved'` nos modos `ranked`, `theme` ou `review` e `profile.preferences.autoAdvance === true`, agenda timer de `preferences.autoAdvanceDelayMs` (padrão `900 ms`) com indicador visual discreto de progresso no botão *Próximo*.
   - Qualquer clique em **Analisar**, navegação de lances ou botão **Pausar** cancela o timer imediatamente. No modo `daily` o auto-avanço não dispara (puzzle único do dia); no `rush` o avanço já é sempre automático (~220 ms).
7. **Promoção:** se o lance do usuário for um peão chegando à 8ª/1ª fileira e `promotion` não vier preenchido, o `PuzzleBoard` intercepta e abre `PromotionModal` antes de despachar para `applyPlayerMove`.

### 3.3 Glicko-2, Repetição Espaçada (SRS) & Regras dos Modos

- **Glicko-2 (`src/core/glicko2.ts`):** implementação padrão Mark Glickman (`τ = 0.5`, escala `173.7178`, `RD` clamp `[45, 350]`, rating mínimo `400`). Cada puzzle é modelado como oponente `(puzzle.rating, puzzle.rd)`. Score `s = 1` somente se `solved && !hadError && hintLevel === 0`; caso contrário `s = 0`. Atualização ocorre apenas no modo `ranked` e uma única vez por puzzle.
- **Revisar Meus Erros — Repetição Espaçada (`src/core/srs.ts`):**
  - Algoritmo Leitner em 5 níveis (`box 0..4`), sem afetar o rating Glicko-2 nem avançar cursores de bucket:
    - **Novo erro (de qualquer modo):** entra ou volta para `box = 0`, `failCount += 1`, `successStreak = 0`, `mastered = false`, `nextReviewAt = now` (se erro ocorreu já dentro do modo `review`, agenda `now + 10 min` para voltar após outros erros).
    - **Acerto de 1ª sem dica no modo `review`:** incrementa `successStreak += 1` e promove caixa com intervalos:
      - `box 0 → 1`: `+1 dia` (`86_400_000 ms`)
      - `box 1 → 2`: `+3 dias`
      - `box 2 → 3`: `+7 dias`
      - `box 3 → 4`: `+21 dias`
      - `box 4` acertado novamente: `mastered = true` (sai da fila ativa de pendências).
  - **Ordenação da fila de revisão:** prioriza entradas devidas (`!mastered && nextReviewAt <= now`) ordenadas por `box ASC, lastFailedAt DESC` (erros mais críticos/recentes primeiro). Se não houver vencidos, permite modo *"Praticar fila antecipada"* ordenando por `nextReviewAt ASC`.
  - **Acesso na UI:** chip com contador de pendências (`Erros (N)`) no header/perfil e cartão destacado *"Revisar meus erros"* no topo da aba **Temas**, abrindo `ReviewView.tsx` (preserva a Bottom Nav limpa com 4 abas ergonômicas).
- **Puzzle Rush (`src/core/rush-engine.ts`):**
  - Variantes: `3m` (180.000 ms, 3 vidas), `5m` (300.000 ms, 3 vidas), `survival` (sem relógio, 3 vidas).
  - Rampa de dificuldade por número de acertos `k`:
    `targetRating(k) = Math.min(2850, 500 + Math.round(k * 45 + Math.pow(k, 1.15) * 4))`
    *(Ex.: `k=0 → 500`, `k=10 → 1006`, `k=20 → 1525`, `k=30 → 2050`, `k=40 → 2580`)*.
  - Pré-busca silenciosa do bucket `+100` e `+200` via `shard-loader.ts` garante transição < 50 ms entre puzzles.
- **Puzzle do Dia (`src/core/daily.ts`):**
  - Índice determinístico: `dayIndex = daysBetween(manifest.daily.epochDate, localYYYYMMDD) % daily.rows.length`.
  - Permite jogar o dia atual e revisitar os últimos 30 dias (indicando resolvido/falho/pendente).

---

## 4. Autenticação Simples, Sync Celular ↔ PC (Offline-First) & Anti-Repetição

### 4.1 Autenticação Simples + Modo Visitante com Migração Automática

Tela/modal de entrada (`AuthModal.tsx`, seguindo `mock-auth.html`) com 3 opções diretas — **sem obrigar e-mail**:

1. **Entrar:** `Apelido` (normalizado via `TRIM + LOWER`, 2–20 chars alfanuméricos/`_`/`-`) + `Senha ou PIN` (mínimo 4 caracteres). Valida contra `users.password_hash` via `crypto.scrypt` (`N=16384, r=8, p=1`, salt aleatório de 16 bytes, comparação em tempo constante com `crypto.timingSafeEqual`).
2. **Criar conta:** `Apelido` + `Senha ou PIN`. Se já houver um perfil **visitante** com progresso no IndexedDB do aparelho, envia o snapshot + `seen_puzzles` + `mistake_queue` no `POST /api/auth/register` para **migração automática transparente** (mantendo rating, streak, cursores, erros e `seed` intactos).
3. **Continuar como visitante:** 1 toque; cria imediatamente um perfil local (`isGuest: true`, `seed` uint32 aleatório) sem tocar na rede. A qualquer momento o usuário pode clicar em *"Salvar progresso na nuvem / Criar conta"* no `ProfileModal` e migrar automaticamente.

**Sessão segura em Vercel Functions (`api/_lib/auth.ts`):**
- Token aleatório de 32 bytes (`crypto.randomBytes(32).toString('base64url')`); apenas o `SHA-256` do token é gravado na tabela `sessions` (TTL deslizante de 30 dias).
- Cookie emitido: `pchess_session=<token>; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000` (`+ Secure` em produção HTTPS).
- Ao entrar em uma conta existente num dispositivo que também tem dados de visitante, o modal pergunta: **Mesclar progresso local com a conta** (padrão seguro) ou **Carregar apenas a conta**.

### 4.2 Persistência Offline-First: IndexedDB + Turso (libSQL / SQLite)

**Escrita local imediata (`src/storage/db.ts` — IndexedDB `pchess_db` v1):**
O ponteiro `pchess:activeProfileId` fica em `localStorage` (leitura síncrona no boot, zero flicker), e todos os dados estruturados vivem no IndexedDB (com fallback gracioso para `localStorage` se IndexedDB estiver bloqueado):
- `profiles` (`keyPath: 'id'`): snapshot completo do `PlayerProfile`.
- `seen_puzzles` (`keyPath: ['profileId', 'puzzleId']`, índice `by_profile`): `{ profileId, puzzleId, status: 'solved' | 'failed', updatedAt }`. Suporta 100k+ IDs/perfil (~2–4 MB), carregados em um `Set<string>` em memória no boot (< 15 ms para 10k IDs).
- `mistake_queue` (`keyPath: ['profileId', 'puzzleId']`, índice `by_profile_due`): entradas `MistakeEntry` do SRS (incluindo `cachedRow` para revisão offline).
- `attempts` (`keyPath: 'id'`, índice `by_profile_ts`): histórico detalhado dos últimos 1.000 puzzles (poda FIFO).
- `sync_queue` (`keyPath: 'id'`, autoIncrement): fila durável de deltas pendentes (`profile`, `seen`, `mistake`) para envio assíncrono à API da Vercel.

**Persistência na nuvem — Turso (libSQL / SQLite) (`api/_lib/schema.sql`):**
O mesmo driver `@libsql/client` conecta ao **Turso** em produção (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` nas env vars da Vercel) e a um arquivo **SQLite local** (`file:./.local/pchess.db`) no desenvolvimento/testes — zero infraestrutura externa necessária no dev!

```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  nickname_norm TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,           -- formato: scrypt$<hexSalt>$<hexKey>
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,           -- sha256(cookieToken)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seed INTEGER NOT NULL,
  dataset_version TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  rating REAL NOT NULL,
  rd REAL NOT NULL,
  volatility REAL NOT NULL,
  glicko_updated_at INTEGER NOT NULL,
  streak INTEGER NOT NULL,
  best_streak INTEGER NOT NULL,
  total_solved INTEGER NOT NULL,
  total_attempted INTEGER NOT NULL,
  rush_records_json TEXT NOT NULL,       -- {"3m":0,"5m":0,"survival":0}
  daily_completed_json TEXT NOT NULL,    -- {"2026-04-01":"solved"}
  bucket_cursors_json TEXT NOT NULL,     -- {"r_1500":42}
  theme_cursors_json TEXT NOT NULL,      -- {"fork":18}
  preferences_json TEXT NOT NULL,        -- boardTheme, autoAdvance, soundEnabled...
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seen_puzzles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  status TEXT NOT NULL,                  -- 'solved' | 'failed'
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX IF NOT EXISTS idx_seen_user_ts ON seen_puzzles(user_id, updated_at);

CREATE TABLE IF NOT EXISTS mistake_queue (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id TEXT NOT NULL,
  bucket_key TEXT NOT NULL,
  puzzle_rating INTEGER NOT NULL,
  themes_json TEXT NOT NULL,
  fail_count INTEGER NOT NULL,
  success_streak INTEGER NOT NULL,
  box INTEGER NOT NULL,                  -- 0..4
  mastered INTEGER NOT NULL DEFAULT 0,   -- 0 | 1
  next_review_at INTEGER NOT NULL,
  last_failed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, puzzle_id)
);
CREATE INDEX IF NOT EXISTS idx_mistakes_due ON mistake_queue(user_id, mastered, next_review_at);
```

**Fluxo de Sync Offline-First (`src/storage/sync-adapter.ts`):**
- Interface unificada `ProfileSyncAdapter` com duas implementações:
  - `LocalOnlyAdapter` (usado enquanto `isGuest === true`): grava somente em IndexedDB.
  - `RemoteSyncAdapter` (usado quando autenticado): grava imediatamente no IndexedDB + enfileira em `sync_queue` → dispara `POST /api/sync/push` em segundo plano (debounce de 2s após puzzle, imediato no evento `online` e via `navigator.sendBeacon`/fetch `keepalive` ao ocultar a aba) e `GET /api/sync/pull?since=<lastSyncAt>` no boot e ao retomar foco.
- **Resolução determinística de conflitos (`api/_lib/merge.ts` — Celular ↔ PC):**
  - `bucketCursors` / `themeCursors`: `Math.max(local, remoto)` por chave (nunca regride o cursor!).
  - `rushRecords` / `bestStreak`: `Math.max(local, remoto)`.
  - `glicko` e `preferences`: vence o `glicko_updated_at` / `updated_at` mais recente.
  - `seen_puzzles` e `dailyCompleted`: união por `puzzle_id` / data (`'solved'` prevalece se mesmo timestamp).
  - `mistake_queue`: vence a entrada com `updatedAt` mais recente por `puzzleId` (preservando `Math.max(failCount)`).

### 4.3 Garantia de Não-Repetição Entre Sessões (Celular & PC)

Para impedir que o jogador volte ao início ao reabrir no celular/PC ou receba puzzles já feitos em outro modo, o seletor (`src/core/selector.ts`) combina **3 camadas**:

1. **Permutação Determinística Bijetiva por Perfil e Shard:**
   Para um shard de tamanho `N` e chave `shardKey` (ex.: `"r_1500"` ou `"theme:fork"`):
   - Deriva `h1 = fnv1a32(profile.seed + ':' + shardKey + ':o')` e `h2 = fnv1a32(profile.seed + ':' + shardKey + ':s')`.
   - `offset = h1 % N`.
   - `stride` = menor inteiro `>= (h2 % (N - 1)) + 1` tal que `gcd(stride, N) === 1`.
   - Posição mapeada: `rowIndex(cursor) = (offset + cursor * stride) % N`.
   - **Propriedade matemática:** por ser uma bijeção em `ℤ_N`, percorre **100% dos N puzzles em ordem exclusiva daquele perfil sem repetir nenhum** antes de completar o ciclo.
2. **Cursor Persistido e Sincronizado por Bucket e Tema (`bucketCursors` / `themeCursors`):**
   - Cada puzzle entregue incrementa `cursor` no IndexedDB e envia no próximo `push` ao Turso. Ao abrir no outro dispositivo, continua exatamente do próximo `cursor` em **O(1)**.
   - No modo **Ranqueado**, seleciona o bucket alvo com leve dispersão (`70%` no bucket do `glicko.rating`, `15%` em `-100`, `15%` em `+100`, respeitando bordas `400..2800`).
   - No modo **Tema com faixa `[minRating, maxRating]`**, fatia o sub-array contíguo em O(log N) (ordenado por `rating ASC, id ASC`) e aplica a mesma permutação sobre o slice, pulando IDs já vistos.
3. **Filtro Global por `Set<string>` (`seen_puzzles`):**
   - Antes de entregar `rows[rowIndex(cursor)]`, verifica `!seenSet.has(puzzle.id)`. Garante que um puzzle visto em **Tema**, **Rush** ou **Diário** nunca se repita no **Ranqueado** (e vice-versa), inclusive após troca de dispositivo ou atualização de `datasetVersion`.
   - Se um bucket se esgotar (`cursor >= N`), expande para buckets adjacentes (`±100`).

### 4.4 Backup Portátil Opcional para Visitantes (`PC1-...`)

Mesmo com a sincronização em nuvem no MVP, visitantes sem conta ainda podem transferir/exportar progresso via `TransferModal` usando um payload compacto `PC1-...` (`JSON -> deflate-raw via CompressionStream -> Base64URL`, ~250–600 chars) contendo `seed`, `glicko`, `rushRecords`, `bucketCursors`, `themeCursors`, `dailyCompleted` e até 100 entradas recentes da `mistake_queue`, compartilhável por código ou link `https://<dominio>/#import=PC1-...`.

---

## 5. Estratégia Mobile-First & PWA

### 5.1 Breakpoints & Layout de Tela Única sem Scroll

Prioridade absoluta ao uso com uma mão no celular (`360×740` até `430×932`), garantindo que o tabuleiro **nunca cause scroll vertical**:

- Container raiz da tela de jogo: `height: 100dvh` (fallback `100vh`), `overflow: hidden`, `overscroll-behavior: none` (bloqueia pull-to-refresh ao arrastar peças).
- **Mobile Portrait (`< 768px`):** pilha vertical exata sem overflow:
  1. **Header compacto (`44px`):** marca `pchess`, métrica principal (Rating / Tempo+Vidas / Progresso), chip discreto de erros pendentes + status sync, e botão de Perfil/Conta.
  2. **Faixa de status / EvalBar (`32px`):** turno ("Sua vez — Brancas"), feedback imediato de acerto/erro; em modo `analyzing`, vira `EvalBar` horizontal fina (`+2.4` / `M3`).
  3. **Tabuleiro quadrado central:** `size = min(100vw, calc(100dvh - 204px - env(safe-area-inset-top) - env(safe-area-inset-bottom)))` — garante casas ≥ `44×44px` em telas de `360px`.
  4. **Barra de ações táteis (`48px`):** botões grandes (`min-h-[44px]`): Dica, Solução / Analisar, Próximo (com barra de countdown sutil quando `autoAdvance` estiver ativo).
  5. **Bottom Nav (`56px + env(safe-area-inset-bottom)`):** 4 abas fixas para o polegar (**Ranqueado**, **Rush**, **Temas**, **Diário**; o modo **Revisar erros** abre em 1 toque pelo chip do header ou card no topo de **Temas**).
- **Tablet (`768px–1023px`) e Desktop (`>= 1024px`):**
  - Bottom Nav vira **Sidebar Rail** à esquerda (`72px` tablet / `220px` desktop) incluindo entrada direta para **Revisar erros** com badge.
  - Grid de 2 colunas: `[EvalBar vertical 16px (em análise) + Tabuleiro min(78dvh, 640px)]` à esquerda + **Painel lateral (`340px`)** à direita com status, controles, toggle rápido de auto-avanço, estatísticas e `AnalysisDrawer` acoplado.

### 5.2 Gestos Touch & Interação no Tabuleiro (`PuzzleBoard.tsx`)

- CSS obrigatório no container do tabuleiro: `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;`.
- **Interação híbrida Drag + Tap-to-Move (primeira classe no celular):**
  - Tocar numa peça própria seleciona a casa e renderiza indicadores visuais nas casas legais (`chess.moves({ square, verbose: true })`).
  - Segundo toque numa casa destino válida executa o lance; tocar noutra peça própria troca a seleção; tocar fora limpa.
  - Arrastar (`onPieceDrop` do `react-chessboard` v5 via `options`) funciona em paralelo; `allowDragging` é desabilitado fora de `player_turn` / `analyzing`.
- **Promoção:** `PromotionModal` posicionado próximo à casa de promoção com 4 alvos táteis (`≥ 52×52px`).
- **Feedback háptico (Android):** `navigator.vibrate?.(12)` no lance/acerto e `navigator.vibrate?.([25, 35, 25])` no erro (degrada silenciosamente no iOS).

### 5.3 Web Audio com Unlock no Primeiro Toque (`src/audio/sound-manager.ts`)

- iOS Safari e Chrome Android bloqueiam `AudioContext` até a 1ª interação do usuário.
- No bootstrap, registrar listener global `{ once: true, capture: true }` em `pointerdown` e `keydown` que instancia/retoma o `AudioContext` (`ctx.resume()`) e dispara um buffer silencioso de 1 sample (requisito iOS WebKit).
- Todos os efeitos (`move`, `capture`, `check`, `correct`, `wrong`, `rushTick`, `finish`) são sintetizados em Web Audio com envelopes curtos (< 80 ms): **0 KB de assets de áudio**, latência < 10 ms e 100% offline. Respeita `profile.preferences.soundEnabled`.

### 5.4 PWA Instalável & Cache Offline (`vite-plugin-pwa`)

- **`public/manifest.webmanifest`:**
  - `name`: `"pchess — Puzzles de Xadrez"`, `short_name`: `"pchess"`, `start_url`: `"/"`, `display`: `"standalone"`, `orientation`: `"portrait-primary"`, `theme_color`: `"#1d1c1a"`, `background_color`: `"#1d1c1a"`, ícones `192x192`, `512x512` e `maskable`.
- **Suporte iOS Safari (`index.html`):**
  - `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
  - `<meta name="apple-mobile-web-app-capable" content="yes">`
  - `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`
  - `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`
- **UX de instalação (`usePwaInstall`):** captura `beforeinstallprompt` no Android/Chrome; no iOS Safari fora do modo standalone, exibe dica compacta de 1 linha ("Compartilhar → Adicionar à Tela de Início").
- **Políticas de Cache do Service Worker (Workbox):**

| Padrão de URL | Estratégia | Limite / Comportamento |
|---|---|---|
| App Shell (`index.html`, JS, CSS, ícones) | `Precache` (gerado no build) | Atualização em background + banner "Nova versão pronta". |
| `/api/*` | `NetworkOnly` | Nunca cachear endpoints de auth/sync no SW; resiliência offline é gerida pelo IndexedDB + `sync_queue`. |
| `/data/manifest.json`, `/data/daily.json` | `StaleWhileRevalidate` | Abre instantâneo offline e atualiza silenciosamente quando online. |
| `/data/buckets/*.json`, `/data/themes/*.json` | `CacheFirst` | Shards imutáveis por versão; LRU de **máx. 35 arquivos** (~25 MB) para respeitar cota WebKit/iOS. |
| `/engine/stockfish-lite-single.*` | `CacheFirst` | Baixado apenas sob demanda ao abrir *Analisar* pela 1ª vez; depois funciona 100% offline. |

---

## 6. Plano de Execução Paralela com Workers

Com os protótipos visuais (`brand/brand-preview.html`, `mock-preview.html`, `mock-auth.html`) aprovados, a implementação executa em **3 ondas com propriedade exclusiva de arquivos** (zero conflito de merge entre workers simultâneos):

### Onda 0 — Base, Tokens Canônicos & Contratos Congelados (1 Worker, bloqueante curto)

| Trilha | Escopo Exclusivo de Arquivos | Critério de Pronto (DoD) |
|---|---|---|
| **W0: Scaffold, PWA, Vercel & Contratos** | `package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `index.html`, `public/manifest.webmanifest`, `public/icons/*`, `scripts/copy-stockfish.mjs`, `src/styles/*`, `src/types/*`, `tests/fixtures/sample-data/*` | `npm run build` e `npx tsc --noEmit` passam; `src/styles/tokens.css` espelha exatamente os tokens de `brand/brand-preview.html` incluindo os 3 tabuleiros (`clube` `#ebecd0/#739552`, `nogueira` `#ecd8b8/#a97a54`, `ardosia` `#dee3e6/#7e96a3`); `src/types/*` congelados (`BoardTheme`, `MistakeEntry`, `autoAdvance`, `auth.ts`); `vercel.json` preserva `/api/*`; `stockfish-lite-single` copiado para `public/engine/`; micro-dataset sample disponível em `public/data/`. |

### Onda 1 — 5 Workers em Paralelo Total (arquivos 100% disjuntos)

| Trilha | Escopo Exclusivo de Arquivos | Critério de Pronto (DoD) |
|---|---|---|
| **W1: ETL & Dataset Lichess CC0** | `scripts/etl/*`, geração de `public/data/*` | `build-dataset.mjs` processa `lichess_db_puzzle.csv.zst` em streaming com Node 24 Zstd nativo (e suporta `--sample`); gera ~150k puzzles, 25 buckets, os **73 temas oficiais** em PT-BR e `daily.json`; `verify-dataset.mjs` valida 0 duplicatas, exatamente 73 slugs, pisos de temas e orçamento (~345 KB inicial). |
| **W2: Backend Auth & Sync (Vercel + Turso)** | `api/*`, `tests/api/*` | 6 Vercel Functions (`auth/{register,login,logout,me}`, `sync/{pull,push}`) + `api/_lib/{db,schema.sql,auth,merge}.ts`; driver `@libsql/client` funcionando com SQLite local (`file:./.local/pchess.db`) em dev/CI e Turso em produção; `scrypt` + cookie `HttpOnly`; migração de visitante no registro; merge seguro de cursores, `seen_puzzles` e `mistake_queue`; suíte `tests/api/*` verde em Vitest. |
| **W3: Core Engine, Glicko-2, SRS & Storage** | `src/core/*`, `src/storage/*`, `src/audio/*`, `tests/unit/*` | Máquina de estados com exceção oficial de **mate em 1**; Glicko-2, `srs.ts` (Leitner 0..4), Rush engine, Daily, permutação bijetiva anti-repetição, codec `PC1-...`; IndexedDB (`profiles`, `seen_puzzles`, `mistake_queue`, `attempts`, `sync_queue`) + `LocalOnlyAdapter` e `RemoteSyncAdapter` (push/pull offline-first); Web Audio unlock; 100% verde em `vitest`. |
| **W4: Stockfish WASM & Análise** | `src/workers/*`, `src/hooks/useStockfish.ts`, `src/components/board/EvalBar.tsx`, `src/components/analysis/AnalysisDrawer.tsx` | Worker carrega `/engine/stockfish-lite-single.js` sob demanda (`MultiPV=2`, profundidade 16 / `movetime 1500ms`), cancela buscas anteriores em troca rápida de lance, converte score `cp`/`mate` sempre pela perspectiva das Brancas na `EvalBar` e expõe setas dos 2 melhores lances. |
| **W5: UI Mobile-First, Auth, Tabuleiro & Modos** | `src/main.tsx`, `src/App.tsx`, `src/hooks/{useAuth,useProfile,usePuzzleSession,usePwaInstall}.ts`, `src/components/{layout,auth,board/PuzzleBoard,board/PromotionModal,profile}/*`, `src/features/*` | Layout fiel a `brand/brand-preview.html`, `mock-preview.html` e `mock-auth.html`; `AuthModal` (Entrar / Criar conta / Visitante + migração); `PuzzleBoard` (`react-chessboard` v5 `options`, drag + tap-to-move, `touch-action: none`, temas `clube`/`nogueira`/`ardosia`); 4 modos + `ReviewView` ("Revisar meus erros") + toggle de auto-avanço cancelável. |

### Onda 2 — Integração, QA E2E & Auditoria Mobile/PWA (1 Worker)

| Trilha | Escopo Exclusivo de Arquivos | Critério de Pronto (DoD) |
|---|---|---|
| **W6: Integração & QA E2E** | `tests/e2e/*` + ajustes pontuais de cola entre trilhas | Playwright verde em **Mobile (`390×844` touch)** e **Desktop (`1280×800`)** cobrindo: (1) fluxo visitante → migração automática ao criar conta (Apelido + Senha/PIN) e login em 2º contexto sincronizando rating/cursores/erros sem repetir puzzles; (2) Ranqueado + Glicko-2 + auto-avanço opcional (e cancelamento ao clicar *Analisar*); (3) aceitação de mate-em-1 alternativo; (4) Rush 3m/5m/Sobrevivência; (5) filtro dos 73 Temas + faixa de rating; (6) Puzzle do Dia + análise Stockfish pós-puzzle; (7) "Revisar meus erros" (SRS Leitner promovendo e rebaixando caixas); (8) jogo offline via Service Worker com drenagem de `sync_queue` ao reconectar e zero overflow vertical no tabuleiro mobile. |

### Regras de Despacho para a Onda 1
- Todos os workers da Onda 1 **leem `docs/architecture.md` e `src/types/*` como contrato imutável**.
- Se W5 precisar de ajuste em assinatura de `src/core/*`, `src/storage/*` ou `api/*`, comunica via coordenador em vez de editar arquivos fora da sua trilha.
- W1 pode rodar o download/ETL dos 150k puzzles em paralelo enquanto W2, W3, W4 e W5 desenvolvem e testam contra o micro-dataset `--sample` de W0 e o SQLite local.
