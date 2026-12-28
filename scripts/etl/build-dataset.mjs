#!/usr/bin/env node
/**
 * Streaming ETL pipeline for the Lichess CC0 puzzle database.
 * Pure Node.js 24+ ESM — zero external npm dependencies.
 *
 * Usage:
 *   node scripts/etl/build-dataset.mjs --input ./lichess_db_puzzle.csv.zst --out ./public/data [--seed 20260401]
 *   node scripts/etl/build-dataset.mjs --sample --out ./public/data
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CATALOG_PATH = path.join(__dirname, 'themes-catalog.json');
const SAMPLE_FIXTURE_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'sample-data');

const DATASET_VERSION = '2026-04-v1';
const DAILY_EPOCH_DATE = '2026-01-01';
const DAILY_TARGET = 730;
const DAILY_POOL_CAP = 6000;
const THEME_FLOOR = 400;
const THEME_SHARD_CAP = 3000;
const THEME_RESERVE_PER_BUCKET = 20; // Up to 500 stratified reserve puzzles per theme

const BUCKET_KEYS = [];
const BUCKET_QUOTAS = new Map();
const BUCKET_RANGES = new Map();

for (let rating = 400; rating <= 2800; rating += 100) {
  const key = `r_${rating}`;
  BUCKET_KEYS.push(key);
  let quota;
  if (rating <= 500) quota = 2500;
  else if (rating <= 700) quota = 4500;
  else if (rating <= 2100) quota = 8000;
  else if (rating <= 2300) quota = 6000;
  else if (rating <= 2500) quota = 4000;
  else if (rating <= 2700) quota = 1500;
  else quota = 1000;
  BUCKET_QUOTAS.set(key, quota);
  BUCKET_RANGES.set(key, {
    min: rating === 400 ? 0 : rating,
    max: rating === 2800 ? 4000 : rating + 99,
  });
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const CASTLING_RE = /^(?:-|[KQkq]{1,4})$/;
const EN_PASSANT_RE = /^(?:-|[a-h][36])$/;
const HALFMOVE_RE = /^\d+$/;
const FULLMOVE_RE = /^[1-9]\d*$/;
const PIECE_CHARS = new Set('pnbrqkPNBRQK');
const GENERIC_MATE_SLUGS = new Set(['mate', 'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5']);

// Candidate layout (compact array to keep peak RAM well under 400 MB):
// [0:id, 1:fen, 2:moves, 3:rating, 4:rd, 5:themeIds, 6:gameRef, 7:tier, 8:score, 9:bucketIdx, 10:tieHashOrNull]
const C_ID = 0;
const C_FEN = 1;
const C_MOVES = 2;
const C_RATING = 3;
const C_RD = 4;
const C_THEMES = 5;
const C_GAME = 6;
const C_TIER = 7;
const C_SCORE = 8;
const C_BUCKET = 9;
const C_TIE = 10;

function parseArgs(argv) {
  const args = { input: null, out: null, seed: '20260401', sample: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--sample') {
      args.sample = true;
    } else if (token === '--input') {
      args.input = argv[++i] ?? null;
    } else if (token.startsWith('--input=')) {
      args.input = token.slice('--input='.length);
    } else if (token === '--out') {
      args.out = argv[++i] ?? null;
    } else if (token.startsWith('--out=')) {
      args.out = token.slice('--out='.length);
    } else if (token === '--seed') {
      args.seed = argv[++i] ?? '20260401';
    } else if (token.startsWith('--seed=')) {
      args.seed = token.slice('--seed='.length);
    } else if (token === '--help' || token === '-h') {
      console.log('Usage: node scripts/etl/build-dataset.mjs --input <file.csv[.zst]> --out <dir> [--seed 20260401]');
      console.log('       node scripts/etl/build-dataset.mjs --sample --out <dir>');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function loadCatalog() {
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const themes = raw.themes;
  if (!Array.isArray(themes) || themes.length !== 73) {
    throw new Error(`Expected exactly 73 themes in themes-catalog.json, got ${themes?.length}`);
  }
  const slugToId = new Map();
  const idToCategory = new Array(themes.length);
  const slugs = new Array(themes.length);

  for (let i = 0; i < themes.length; i++) {
    const entry = themes[i];
    if (i > 0 && themes[i - 1].slug >= entry.slug) {
      throw new Error(`themes-catalog.json must be strictly sorted alphabetically by slug (conflict: ${themes[i - 1].slug} vs ${entry.slug})`);
    }
    if (slugToId.has(entry.slug)) {
      throw new Error(`Duplicate theme slug in catalog: ${entry.slug}`);
    }
    slugToId.set(entry.slug, i);
    slugs[i] = entry.slug;
    idToCategory[i] = entry.category;
  }

  return { slugs, slugToId, idToCategory };
}

function isValidFen(fen) {
  const parts = fen.split(' ');
  if (parts.length !== 6) return false;
  const [board, turn, castling, ep, halfmove, fullmove] = parts;
  if (turn !== 'w' && turn !== 'b') return false;
  if (!CASTLING_RE.test(castling)) return false;
  if (!EN_PASSANT_RE.test(ep)) return false;
  if (!HALFMOVE_RE.test(halfmove) || !FULLMOVE_RE.test(fullmove)) return false;

  const ranks = board.split('/');
  if (ranks.length !== 8) return false;
  let whiteKings = 0;
  let blackKings = 0;
  for (let r = 0; r < 8; r++) {
    const rank = ranks[r];
    let files = 0;
    for (let j = 0; j < rank.length; j++) {
      const ch = rank[j];
      const code = ch.charCodeAt(0);
      if (code >= 49 && code <= 56) {
        files += code - 48;
      } else if (PIECE_CHARS.has(ch)) {
        files += 1;
        if (ch === 'K') whiteKings++;
        else if (ch === 'k') blackKings++;
      } else {
        return false;
      }
    }
    if (files !== 8) return false;
  }
  return whiteKings === 1 && blackKings === 1;
}

function areValidMoves(movesStr) {
  if (!movesStr) return false;
  const moves = movesStr.split(' ');
  if (moves.length < 2 || moves.length % 2 !== 0) return false;
  for (let i = 0; i < moves.length; i++) {
    if (!UCI_RE.test(moves[i])) return false;
  }
  return true;
}

function parseCsvLine(line) {
  if (line.indexOf('"') === -1) {
    return line.split(',');
  }
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function getTier(popularity, nbPlays, rd) {
  if (popularity >= 85 && nbPlays >= 100 && rd <= 85) return 1;
  if (popularity >= 75 && nbPlays >= 50 && rd <= 100) return 2;
  if (popularity >= 60 && nbPlays >= 25 && rd <= 120) return 3;
  return 0;
}

function computeQualityScore(popularity, nbPlays, rd) {
  return popularity * 2 + Math.log10(Math.max(1, nbPlays)) * 10 - rd * 0.2;
}

function ratingToBucketIdx(rating) {
  const clamped = Math.min(2800, Math.max(400, Math.floor(rating / 100) * 100));
  return (clamped - 400) / 100;
}

function computeTieHash(seed, id) {
  return crypto.createHash('sha256').update(seed).update(':').update(id).digest().readUInt32BE(0);
}

/**
 * Returns > 0 if candidate `a` is strictly BETTER than candidate `b`.
 * Order: tier ASC (1 < 2 < 3), score DESC, tieHash ASC (deterministic).
 */
function compareBetter(a, b, seed) {
  if (a[C_TIER] !== b[C_TIER]) return b[C_TIER] - a[C_TIER];
  if (a[C_SCORE] !== b[C_SCORE]) return a[C_SCORE] - b[C_SCORE];
  if (a[C_TIE] === null) a[C_TIE] = computeTieHash(seed, a[C_ID]);
  if (b[C_TIE] === null) b[C_TIE] = computeTieHash(seed, b[C_ID]);
  return b[C_TIE] - a[C_TIE];
}

/**
 * Fast primitive comparison before allocating a candidate object.
 * Returns true if (tier, score, id) strictly beats heap root `worst`.
 */
function wouldBeatWorst(tier, score, id, worst, seed) {
  if (tier !== worst[C_TIER]) return tier < worst[C_TIER];
  if (score !== worst[C_SCORE]) return score > worst[C_SCORE];
  if (worst[C_TIE] === null) worst[C_TIE] = computeTieHash(seed, worst[C_ID]);
  return computeTieHash(seed, id) < worst[C_TIE];
}

/**
 * Bounded Min-Heap where index 0 is the WORST candidate currently retained.
 */
class BoundedBestHeap {
  constructor(capacity, seed) {
    this.capacity = capacity;
    this.seed = seed;
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  canAccept(tier, score, id) {
    if (this.items.length < this.capacity) return true;
    return wouldBeatWorst(tier, score, id, this.items[0], this.seed);
  }

  push(candidate) {
    const items = this.items;
    if (items.length < this.capacity) {
      items.push(candidate);
      this._siftUp(items.length - 1);
      return true;
    }
    if (compareBetter(candidate, items[0], this.seed) > 0) {
      items[0] = candidate;
      this._siftDown(0);
      return true;
    }
    return false;
  }

  _siftUp(idx) {
    const items = this.items;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      // Parent must be WORSE than child (min-heap on quality).
      if (compareBetter(items[parent], items[idx], this.seed) > 0) {
        const tmp = items[parent];
        items[parent] = items[idx];
        items[idx] = tmp;
        idx = parent;
      } else {
        break;
      }
    }
  }

  _siftDown(idx) {
    const items = this.items;
    const len = items.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let worst = idx;
      if (left < len && compareBetter(items[worst], items[left], this.seed) > 0) {
        worst = left;
      }
      if (right < len && compareBetter(items[worst], items[right], this.seed) > 0) {
        worst = right;
      }
      if (worst !== idx) {
        const tmp = items[idx];
        items[idx] = items[worst];
        items[worst] = tmp;
        idx = worst;
      } else {
        break;
      }
    }
  }
}

function compareStringAsc(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toCompactRow(candidate) {
  return [
    candidate[C_ID],
    candidate[C_FEN],
    candidate[C_MOVES],
    candidate[C_RATING],
    candidate[C_RD],
    candidate[C_THEMES],
    candidate[C_GAME],
  ];
}

function sha8(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function writeJsonFile(filePath, data) {
  const json = JSON.stringify(data);
  const buf = Buffer.from(json, 'utf8');
  fs.writeFileSync(filePath, buf);
  return { bytes: buf.length, sha8: sha8(buf) };
}

function copySampleFixture(outDir) {
  if (!fs.existsSync(SAMPLE_FIXTURE_DIR)) {
    throw new Error(`Sample fixture directory not found: ${SAMPLE_FIXTURE_DIR}`);
  }
  const bucketsOut = path.join(outDir, 'buckets');
  const themesOut = path.join(outDir, 'themes');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(bucketsOut, { recursive: true });
  fs.mkdirSync(themesOut, { recursive: true });

  fs.copyFileSync(path.join(SAMPLE_FIXTURE_DIR, 'manifest.json'), path.join(outDir, 'manifest.json'));
  fs.copyFileSync(path.join(SAMPLE_FIXTURE_DIR, 'daily.json'), path.join(outDir, 'daily.json'));

  const srcBuckets = path.join(SAMPLE_FIXTURE_DIR, 'buckets');
  let bucketCount = 0;
  for (const name of fs.readdirSync(srcBuckets)) {
    if (!name.endsWith('.json')) continue;
    fs.copyFileSync(path.join(srcBuckets, name), path.join(bucketsOut, name));
    bucketCount++;
  }

  const srcThemes = path.join(SAMPLE_FIXTURE_DIR, 'themes');
  let themeCount = 0;
  for (const name of fs.readdirSync(srcThemes)) {
    if (!name.endsWith('.json')) continue;
    fs.copyFileSync(path.join(srcThemes, name), path.join(themesOut, name));
    themeCount++;
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  console.log(`[etl:sample] Copied deterministic sample dataset to ${outDir}`);
  console.log(`[etl:sample] version=${manifest.version} puzzles=${manifest.totalPuzzles} buckets=${bucketCount} themes=${themeCount} daily=${manifest.daily?.count ?? 0}`);
}

function primaryThemeForDaily(candidate, slugs, idToCategory) {
  const themeIds = candidate[C_THEMES];
  for (let i = 0; i < themeIds.length; i++) {
    const tid = themeIds[i];
    if (idToCategory[tid] === 'tactics') return slugs[tid];
  }
  for (let i = 0; i < themeIds.length; i++) {
    const tid = themeIds[i];
    if (idToCategory[tid] === 'mates' && !GENERIC_MATE_SLUGS.has(slugs[tid])) return slugs[tid];
  }
  for (let i = 0; i < themeIds.length; i++) {
    const tid = themeIds[i];
    if (idToCategory[tid] === 'specials' || idToCategory[tid] === 'endgames') return slugs[tid];
  }
  return slugs[themeIds[0]];
}

function buildDailySelection(dailyCandidates, slugs, idToCategory, seed) {
  // Deduplicate by id first.
  const seenIds = new Set();
  const pool = [];
  for (const c of dailyCandidates) {
    if (seenIds.has(c[C_ID])) continue;
    seenIds.add(c[C_ID]);
    if (c[C_TIE] === null) c[C_TIE] = computeTieHash(seed, c[C_ID]);
    pool.push({
      candidate: c,
      primary: primaryThemeForDaily(c, slugs, idToCategory),
      orderHash: computeTieHash(`${seed}:daily`, c[C_ID]),
    });
  }

  // Deterministic spread across the curated high-popularity pool.
  pool.sort((a, b) => a.orderHash - b.orderHash || compareStringAsc(a.candidate[C_ID], b.candidate[C_ID]));

  const selected = [];
  const used = new Array(pool.length).fill(false);
  let prevPrimary = null;

  while (selected.length < DAILY_TARGET && selected.length < pool.length) {
    let pickedIdx = -1;
    // Prefer a candidate whose primary tactical theme differs from previous day.
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      if (pool[i].primary !== prevPrimary) {
        pickedIdx = i;
        break;
      }
    }
    if (pickedIdx === -1) {
      // Fallback: pick any remaining unused candidate.
      for (let i = 0; i < pool.length; i++) {
        if (!used[i]) {
          pickedIdx = i;
          break;
        }
      }
    }
    if (pickedIdx === -1) break;
    used[pickedIdx] = true;
    selected.push(pool[pickedIdx].candidate);
    prevPrimary = pool[pickedIdx].primary;
  }

  return selected;
}

function stratifyThemeShard(candidates, cap, seed) {
  if (candidates.length <= cap) {
    return candidates.slice().sort((a, b) => a[C_RATING] - b[C_RATING] || compareStringAsc(a[C_ID], b[C_ID]));
  }

  // Partition by rating bucket so theme shards cover the full rating spectrum evenly.
  const byBucket = Array.from({ length: BUCKET_KEYS.length }, () => []);
  for (const c of candidates) {
    byBucket[c[C_BUCKET]].push(c);
  }
  for (const list of byBucket) {
    if (list.length > 1) {
      list.sort((a, b) => compareBetter(b, a, seed));
    }
  }

  // Water-filling allocation: maximize balanced coverage across active rating buckets.
  const nonEmpty = byBucket.map((list, idx) => ({ idx, len: list.length, take: 0 })).filter((b) => b.len > 0);
  let remaining = cap;
  let active = nonEmpty.slice();

  while (remaining > 0 && active.length > 0) {
    const share = Math.max(1, Math.floor(remaining / active.length));
    const nextActive = [];
    for (const entry of active) {
      const canTake = entry.len - entry.take;
      const grant = Math.min(canTake, share, remaining);
      entry.take += grant;
      remaining -= grant;
      if (entry.take < entry.len) nextActive.push(entry);
      if (remaining === 0) break;
    }
    if (nextActive.length === active.length && remaining > 0) {
      // Round-robin remainder
      for (const entry of nextActive) {
        if (remaining === 0) break;
        if (entry.take < entry.len) {
          entry.take += 1;
          remaining -= 1;
        }
      }
      active = nextActive.filter((e) => e.take < e.len);
    } else {
      active = nextActive;
    }
  }

  const chosen = [];
  for (const entry of nonEmpty) {
    const list = byBucket[entry.idx];
    for (let i = 0; i < entry.take; i++) {
      chosen.push(list[i]);
    }
  }

  chosen.sort((a, b) => a[C_RATING] - b[C_RATING] || compareStringAsc(a[C_ID], b[C_ID]));
  return chosen;
}

function enforceThemeFloors(bucketHeaps, themeReserves, themeDumpCounts, slugs, seed) {
  const numBuckets = BUCKET_KEYS.length;
  const numThemes = slugs.length;

  // Materialize mutable arrays per bucket + fast ID index + theme counts.
  const bucketLists = bucketHeaps.map((h) => h.items.slice());
  const selectedIds = new Set();
  const themeCounts = new Int32Array(numThemes);

  for (let b = 0; b < numBuckets; b++) {
    for (const c of bucketLists[b]) {
      selectedIds.add(c[C_ID]);
      const tids = c[C_THEMES];
      for (let i = 0; i < tids.length; i++) themeCounts[tids[i]]++;
    }
  }

  // Sort themes ascending by availability so ultra-rare themes reserve slots first.
  const themeOrder = Array.from({ length: numThemes }, (_, i) => i).sort(
    (a, b) => themeDumpCounts[a] - themeDumpCounts[b] || themeCounts[a] - themeCounts[b]
  );

  // Lazy worst-first sort order for eviction in each bucket.
  const bucketSortedWorstFirst = bucketLists.map((list) =>
    list.slice().sort((a, b) => compareBetter(a, b, seed))
  );
  const bucketEvicted = bucketLists.map((list) => new Set());
  const bucketEvictCursor = new Int32Array(numBuckets);

  // Maintain active bucket maps for replacement.
  const bucketMaps = bucketLists.map((list) => {
    const m = new Map();
    for (const c of list) m.set(c[C_ID], c);
    return m;
  });

  let totalSwaps = 0;

  for (const tid of themeOrder) {
    const target = Math.min(THEME_FLOOR, themeDumpCounts[tid]);
    if (themeCounts[tid] >= target) continue;

    // Collect reserve candidates for this theme across all rating buckets (round-robin stratified).
    const perBucketLists = [];
    for (let b = 0; b < numBuckets; b++) {
      const heap = themeReserves[tid][b];
      if (!heap || heap.size === 0) continue;
      const arr = heap.items.slice().sort((a, bItem) => compareBetter(bItem, a, seed));
      perBucketLists.push({ b, arr, idx: 0 });
    }

    // Track current per-bucket counts for this theme to promote from underrepresented buckets first.
    const curByBucket = new Int32Array(numBuckets);
    for (let b = 0; b < numBuckets; b++) {
      for (const c of bucketMaps[b].values()) {
        if (c[C_THEMES].includes(tid)) curByBucket[b]++;
      }
    }

    while (themeCounts[tid] < target && perBucketLists.length > 0) {
      // Pick the bucket with an available unseen reserve candidate that has the fewest puzzles of this theme so far.
      perBucketLists.sort((x, y) => curByBucket[x.b] - curByBucket[y.b] || x.b - y.b);

      let promoted = null;
      let promotedEntry = null;
      for (const entry of perBucketLists) {
        while (entry.idx < entry.arr.length && selectedIds.has(entry.arr[entry.idx][C_ID])) {
          entry.idx++;
        }
        if (entry.idx < entry.arr.length) {
          promoted = entry.arr[entry.idx++];
          promotedEntry = entry;
          break;
        }
      }
      if (!promoted) break;

      const b = promotedEntry.b;
      const quota = BUCKET_QUOTAS.get(BUCKET_KEYS[b]);

      if (bucketMaps[b].size < quota) {
        bucketMaps[b].set(promoted[C_ID], promoted);
        selectedIds.add(promoted[C_ID]);
        for (const t of promoted[C_THEMES]) themeCounts[t]++;
        curByBucket[b]++;
        totalSwaps++;
        continue;
      }

      // Find the lowest-priority evictable puzzle in bucket `b`.
      const worstList = bucketSortedWorstFirst[b];
      const evictedSet = bucketEvicted[b];
      let victim = null;
      let firstNonEvicted = -1;

      for (let i = bucketEvictCursor[b]; i < worstList.length; i++) {
        const cand = worstList[i];
        if (evictedSet.has(cand[C_ID])) continue;
        if (firstNonEvicted === -1) firstNonEvicted = i;
        // Do not evict a puzzle containing `tid` or any theme at/below its guaranteed floor.
        let safe = true;
        const vtids = cand[C_THEMES];
        for (let j = 0; j < vtids.length; j++) {
          const vt = vtids[j];
          if (vt === tid || themeCounts[vt] <= Math.min(THEME_FLOOR, themeDumpCounts[vt])) {
            safe = false;
            break;
          }
        }
        if (safe) {
          victim = cand;
          break;
        }
      }

      if (firstNonEvicted !== -1) {
        bucketEvictCursor[b] = firstNonEvicted;
      }

      if (!victim) {
        // Bucket has no safe eviction target; skip this bucket for this theme.
        promotedEntry.idx = promotedEntry.arr.length;
        continue;
      }

      evictedSet.add(victim[C_ID]);
      bucketMaps[b].delete(victim[C_ID]);
      selectedIds.delete(victim[C_ID]);
      for (const vt of victim[C_THEMES]) themeCounts[vt]--;

      bucketMaps[b].set(promoted[C_ID], promoted);
      selectedIds.add(promoted[C_ID]);
      for (const pt of promoted[C_THEMES]) themeCounts[pt]++;
      curByBucket[b]++;
      totalSwaps++;
    }
  }

  return {
    buckets: bucketMaps.map((m) => Array.from(m.values())),
    totalSwaps,
    themeCounts,
  };
}

const ZSTD_FRAME_MAGIC = 0xfd2fb528;
const ZSTD_SKIP_MAGIC_MIN = 0x184d2a50;
const ZSTD_SKIP_MAGIC_MAX = 0x184d2a5f;

/**
 * Yields CSV lines from either a plain .csv file, a standard single-frame .csv.zst,
 * or Lichess's multi-frame skippable-indexed .csv.zst (where each frame is preceded by
 * a 12-byte skippable frame holding its compressed byte length).
 */
async function* streamCsvLines(filePath) {
  if (!filePath.toLowerCase().endsWith('.zst')) {
    const rl = readline.createInterface({
      input: fs.createReadStream(filePath),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      yield line;
    }
    return;
  }

  if (typeof zlib.zstdDecompressSync !== 'function' || typeof zlib.createZstdDecompress !== 'function') {
    throw new Error('Node.js runtime does not support native Zstd decompression; Node 24+ is required.');
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const fd = fs.openSync(filePath, 'r');
  const hdr = Buffer.alloc(12);
  let pos = 0;
  let remainder = Buffer.alloc(0);
  let framesRead = 0;

  try {
    while (pos < fileSize) {
      const readLen = Math.min(12, fileSize - pos);
      const bytesRead = fs.readSync(fd, hdr, 0, readLen, pos);
      if (bytesRead < 4) break;

      const magic = hdr.readUInt32LE(0);

      if (magic >= ZSTD_SKIP_MAGIC_MIN && magic <= ZSTD_SKIP_MAGIC_MAX) {
        if (bytesRead < 8) {
          throw new Error(`Truncated Zstd skippable frame header at offset ${pos}`);
        }
        const skipLen = hdr.readUInt32LE(4);
        if (magic === ZSTD_SKIP_MAGIC_MIN && skipLen === 4) {
          if (bytesRead < 12) {
            throw new Error(`Truncated Lichess Zstd frame length at offset ${pos}`);
          }
          const zLen = hdr.readUInt32LE(8);
          const nextPos = pos + 12 + zLen;
          if (nextPos > fileSize) {
            throw new Error(`Truncated Zstd frame at offset ${pos} (expected ${zLen} bytes, file ends at ${fileSize})`);
          }
          const zBuf = Buffer.allocUnsafe(zLen);
          const zRead = fs.readSync(fd, zBuf, 0, zLen, pos + 12);
          if (zRead !== zLen) {
            throw new Error(`Short read in Zstd frame at offset ${pos + 12}`);
          }
          const raw = zlib.zstdDecompressSync(zBuf);
          const combined = remainder.length > 0 ? Buffer.concat([remainder, raw]) : raw;
          let lineStart = 0;
          let nl = combined.indexOf(10, lineStart);
          while (nl !== -1) {
            const end = nl > lineStart && combined[nl - 1] === 13 ? nl - 1 : nl;
            yield combined.toString('utf8', lineStart, end);
            lineStart = nl + 1;
            nl = combined.indexOf(10, lineStart);
          }
          remainder = lineStart < combined.length ? Buffer.from(combined.subarray(lineStart)) : Buffer.alloc(0);
          pos = nextPos;
          framesRead++;
          continue;
        }
        // Generic skippable frame — advance past it.
        pos += 8 + skipLen;
        continue;
      }

      if (magic === ZSTD_FRAME_MAGIC) {
        // Standard Zstd frame stream (fallback for non-indexed .zst files).
        const src = fs.createReadStream(filePath, { start: pos });
        const zstd = zlib.createZstdDecompress();
        src.on('error', (err) => zstd.destroy(err));
        src.pipe(zstd);
        let firstChunk = true;
        const rl = readline.createInterface({ input: zstd, crlfDelay: Infinity });
        for await (const line of rl) {
          if (firstChunk && remainder.length > 0) {
            firstChunk = false;
            yield remainder.toString('utf8') + line;
            remainder = Buffer.alloc(0);
          } else {
            firstChunk = false;
            yield line;
          }
        }
        if (remainder.length > 0) {
          yield remainder.toString('utf8');
          remainder = Buffer.alloc(0);
        }
        return;
      }

      throw new Error(`Unexpected Zstd frame magic 0x${magic.toString(16)} at offset ${pos} after ${framesRead} frame(s)`);
    }

    if (remainder.length > 0) {
      yield remainder.toString('utf8');
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function runFullEtl(args) {
  if (!args.input) {
    throw new Error('Missing --input <path-to-lichess_db_puzzle.csv[.zst]> (or pass --sample)');
  }
  if (!fs.existsSync(args.input)) {
    throw new Error(`Input file not found: ${args.input}`);
  }

  const startTime = Date.now();
  const { slugs, slugToId, idToCategory } = loadCatalog();
  const numBuckets = BUCKET_KEYS.length;
  const numThemes = slugs.length;

  console.log(`[etl] Input: ${args.input}`);
  console.log(`[etl] Output: ${args.out}`);
  console.log(`[etl] Seed: ${args.seed}`);
  console.log(`[etl] Themes catalog: ${numThemes} official themes across ${numBuckets} rating buckets (target 150,000)`);

  const bucketHeaps = BUCKET_KEYS.map((key) => new BoundedBestHeap(BUCKET_QUOTAS.get(key), args.seed));
  const dailyHeap = new BoundedBestHeap(DAILY_POOL_CAP, args.seed);
  // Sparse 2D structure: themeReserves[themeId][bucketIdx] = BoundedBestHeap | null
  const themeReserves = Array.from({ length: numThemes }, () => new Array(numBuckets).fill(null));
  const themeDumpCounts = new Int32Array(numThemes);
  const unknownThemes = new Set();

  let rowsRead = 0;
  let rowsValid = 0;
  let rowsRejectedStructure = 0;
  let rowsRejectedQuality = 0;
  let tierCounts = [0, 0, 0, 0];
  let maxRssMb = 0;

  for await (const rawLine of streamCsvLines(args.input)) {
    if (!rawLine) continue;
    rowsRead++;

    if (rowsRead === 1 && rawLine.startsWith('PuzzleId,')) {
      rowsRead--;
      continue;
    }

    const cols = parseCsvLine(rawLine);
    if (cols.length < 10 || cols.length > 11) {
      rowsRejectedStructure++;
      continue;
    }

    const id = cols[0];
    const fen = cols[1];
    const movesStr = cols[2];
    const rating = parseInt(cols[3], 10);
    const rd = parseInt(cols[4], 10);
    const popularity = parseInt(cols[5], 10);
    const nbPlays = parseInt(cols[6], 10);
    const themesStr = cols[7];
    const gameUrl = cols[8];

    if (
      !id ||
      Number.isNaN(rating) ||
      Number.isNaN(rd) ||
      Number.isNaN(popularity) ||
      Number.isNaN(nbPlays)
    ) {
      rowsRejectedStructure++;
      continue;
    }

    const tier = getTier(popularity, nbPlays, rd);
    if (tier === 0) {
      rowsRejectedQuality++;
      continue;
    }

    // Parse & map themes before expensive FEN check? Wait: check moves & themes quickly first.
    if (!areValidMoves(movesStr)) {
      rowsRejectedStructure++;
      continue;
    }

    const rawThemes = themesStr.split(' ');
    const themeIds = [];
    for (let i = 0; i < rawThemes.length; i++) {
      const slug = rawThemes[i];
      if (!slug) continue;
      const tid = slugToId.get(slug);
      if (tid === undefined) {
        unknownThemes.add(slug);
      } else if (!themeIds.includes(tid)) {
        themeIds.push(tid);
      }
    }
    if (themeIds.length === 0) {
      rowsRejectedStructure++;
      continue;
    }

    if (!isValidFen(fen)) {
      rowsRejectedStructure++;
      continue;
    }

    themeIds.sort((a, b) => a - b);
    rowsValid++;
    tierCounts[tier]++;

    const bIdx = ratingToBucketIdx(rating);
    const score = computeQualityScore(popularity, nbPlays, rd);

    const wantsBucket = bucketHeaps[bIdx].canAccept(tier, score, id);
    const wantsDaily =
      rating >= 1100 &&
      rating <= 2000 &&
      popularity >= 95 &&
      nbPlays >= 1000 &&
      dailyHeap.canAccept(tier, score, id);

    let wantsAnyReserve = false;
    for (let i = 0; i < themeIds.length; i++) {
      const tid = themeIds[i];
      themeDumpCounts[tid]++;
      let heap = themeReserves[tid][bIdx];
      if (!heap || heap.canAccept(tier, score, id)) {
        wantsAnyReserve = true;
      }
    }

    if (wantsBucket || wantsDaily || wantsAnyReserve) {
      const gameRef = gameUrl.startsWith('https://lichess.org/')
        ? gameUrl.slice('https://lichess.org/'.length)
        : gameUrl.startsWith('http://lichess.org/')
          ? gameUrl.slice('http://lichess.org/'.length)
          : gameUrl;

      const candidate = [id, fen, movesStr, rating, rd, themeIds, gameRef, tier, score, bIdx, null];

      if (wantsBucket) bucketHeaps[bIdx].push(candidate);
      if (wantsDaily) dailyHeap.push(candidate);
      if (wantsAnyReserve) {
        for (let i = 0; i < themeIds.length; i++) {
          const tid = themeIds[i];
          let heap = themeReserves[tid][bIdx];
          if (!heap) {
            heap = new BoundedBestHeap(THEME_RESERVE_PER_BUCKET, args.seed);
            themeReserves[tid][bIdx] = heap;
          }
          heap.push(candidate);
        }
      }
    }

    if (rowsRead % 500000 === 0) {
      const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
      if (rssMb > maxRssMb) maxRssMb = rssMb;
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`[etl] Processed ${(rowsRead / 1e6).toFixed(1)}M rows (${rowsValid} valid) in ${elapsed}s | RSS=${rssMb} MB`);
    }
  }

  const rssAfterStream = Math.round(process.memoryUsage().rss / (1024 * 1024));
  if (rssAfterStream > maxRssMb) maxRssMb = rssAfterStream;

  console.log(`[etl] Stream done: ${rowsRead.toLocaleString()} rows read | ${rowsValid.toLocaleString()} quality-valid | ${rowsRejectedStructure.toLocaleString()} rejected-structure | ${rowsRejectedQuality.toLocaleString()} rejected-quality | peak RSS=${maxRssMb} MB`);
  console.log(`[etl] Valid tier breakdown: T1=${tierCounts[1].toLocaleString()}, T2=${tierCounts[2].toLocaleString()}, T3=${tierCounts[3].toLocaleString()}`);
  if (unknownThemes.size > 0) {
    console.log(`[etl] Ignored unmapped CSV theme slugs (${unknownThemes.size}): ${Array.from(unknownThemes).sort().join(', ')}`);
  }

  // Enforce guaranteed theme floor (up to 400 per theme) via safe bucket swaps.
  console.log(`[etl] Enforcing guaranteed theme floors (min=${THEME_FLOOR} where available)...`);
  const { buckets, totalSwaps } = enforceThemeFloors(bucketHeaps, themeReserves, themeDumpCounts, slugs, args.seed);
  console.log(`[etl] Theme floor swaps applied: ${totalSwaps}`);

  // Prepare output directories.
  const outDir = path.resolve(args.out);
  const bucketsDir = path.join(outDir, 'buckets');
  const themesDir = path.join(outDir, 'themes');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(bucketsDir, { recursive: true });
  fs.mkdirSync(themesDir, { recursive: true });

  // Write 25 bucket shards sorted by id ASC and index all corpus puzzles by theme.
  const manifestBuckets = {};
  const corpusByTheme = Array.from({ length: numThemes }, () => []);
  let totalPuzzles = 0;
  let finalTierCounts = [0, 0, 0, 0];

  for (let b = 0; b < numBuckets; b++) {
    const key = BUCKET_KEYS[b];
    const list = buckets[b];
    list.sort((a, bItem) => compareStringAsc(a[C_ID], bItem[C_ID]));

    const rows = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      rows[i] = toCompactRow(c);
      finalTierCounts[c[C_TIER]]++;
      const tids = c[C_THEMES];
      for (let j = 0; j < tids.length; j++) {
        corpusByTheme[tids[j]].push(c);
      }
    }

    const { bytes, sha8: hash } = writeJsonFile(path.join(bucketsDir, `${key}.json`), {
      v: DATASET_VERSION,
      bucket: key,
      rows,
    });
    const range = BUCKET_RANGES.get(key);
    manifestBuckets[key] = {
      min: range.min,
      max: range.max,
      count: rows.length,
      bytes,
      sha8: hash,
    };
    totalPuzzles += rows.length;
  }

  // Write 73 theme shards from the canonical 150k corpus (stratified, capped at 3,000, sorted by rating ASC, id ASC).
  const manifestThemeShards = {};
  let minThemeCount = Infinity;
  let maxThemeCount = 0;
  const under400Themes = [];

  for (let tid = 0; tid < numThemes; tid++) {
    const slug = slugs[tid];
    const allForTheme = corpusByTheme[tid];
    if (allForTheme.length < minThemeCount) minThemeCount = allForTheme.length;
    if (allForTheme.length > maxThemeCount) maxThemeCount = allForTheme.length;
    if (allForTheme.length < THEME_FLOOR) {
      under400Themes.push(`${slug}:${allForTheme.length}(dump:${themeDumpCounts[tid]})`);
    }

    const stratified = stratifyThemeShard(allForTheme, THEME_SHARD_CAP, args.seed);
    const rows = stratified.map(toCompactRow);
    const { bytes, sha8: hash } = writeJsonFile(path.join(themesDir, `${slug}.json`), {
      v: DATASET_VERSION,
      theme: slug,
      rows,
    });

    manifestThemeShards[slug] = {
      count: rows.length,
      minRating: rows.length > 0 ? rows[0][3] : 0,
      maxRating: rows.length > 0 ? rows[rows.length - 1][3] : 0,
      bytes,
      sha8: hash,
    };
  }

  // Write daily.json (730 curated puzzles, no consecutive primary tactical theme repeats).
  const dailySelected = buildDailySelection(dailyHeap.items, slugs, idToCategory, args.seed);
  const dailyRows = dailySelected.map(toCompactRow);
  const dailyMeta = writeJsonFile(path.join(outDir, 'daily.json'), {
    v: DATASET_VERSION,
    epochDate: DAILY_EPOCH_DATE,
    rows: dailyRows,
  });

  // Write manifest.json.
  const manifest = {
    version: DATASET_VERSION,
    generatedAt: new Date().toISOString(),
    totalPuzzles,
    themes: slugs,
    buckets: manifestBuckets,
    themeShards: manifestThemeShards,
    daily: {
      epochDate: DAILY_EPOCH_DATE,
      count: dailyRows.length,
      bytes: dailyMeta.bytes,
      sha8: dailyMeta.sha8,
    },
  };
  writeJsonFile(path.join(outDir, 'manifest.json'), manifest);

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[etl] Wrote ${totalPuzzles.toLocaleString()} unique puzzles across 25 buckets, 73 theme shards, daily.json (${dailyRows.length}), and manifest.json in ${elapsedSec}s.`);
  console.log(`[etl] Final corpus tiers: T1=${finalTierCounts[1].toLocaleString()}, T2=${finalTierCounts[2].toLocaleString()}, T3=${finalTierCounts[3].toLocaleString()}`);
  console.log(`[etl] Theme corpus counts: min=${minThemeCount}, max=${maxThemeCount}`);
  if (under400Themes.length > 0) {
    console.log(`[etl] Themes under ${THEME_FLOOR} in corpus (${under400Themes.length}): ${under400Themes.join(', ')}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    throw new Error('Missing required --out <directory> argument.');
  }
  if (args.sample) {
    copySampleFixture(path.resolve(args.out));
    return;
  }
  await runFullEtl(args);
}

main().catch((err) => {
  console.error(`[etl] ERROR: ${err.message}`);
  process.exit(1);
});
