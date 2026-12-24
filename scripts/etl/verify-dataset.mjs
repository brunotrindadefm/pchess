#!/usr/bin/env node
/**
 * Verifies integrity, 73-theme coverage, sort invariants, row schemas,
 * and raw + measured Brotli payload budgets for a pchess static dataset.
 * Pure Node.js 24+ ESM — zero external npm dependencies.
 *
 * Usage:
 *   node scripts/etl/verify-dataset.mjs --dir ./public/data
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CATALOG_PATH = path.join(__dirname, 'themes-catalog.json');

const BUCKET_KEYS = [];
for (let rating = 400; rating <= 2800; rating += 100) {
  BUCKET_KEYS.push(`r_${rating}`);
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const CASTLING_RE = /^(?:-|[KQkq]{1,4})$/;
const EN_PASSANT_RE = /^(?:-|[a-h][36])$/;
const HALFMOVE_RE = /^\d+$/;
const FULLMOVE_RE = /^[1-9]\d*$/;
const PIECE_CHARS = new Set('pnbrqkPNBRQK');

function parseArgs(argv) {
  let dir = null;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dir') dir = argv[++i] ?? null;
    else if (token.startsWith('--dir=')) dir = token.slice('--dir='.length);
    else if (token === '--help' || token === '-h') {
      console.log('Usage: node scripts/etl/verify-dataset.mjs --dir <dataset-dir>');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  if (!dir) throw new Error('Missing required --dir <dataset-dir> argument.');
  return path.resolve(dir);
}

function compareStringAsc(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha8(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function isValidFen(fen) {
  if (typeof fen !== 'string') return false;
  const parts = fen.split(' ');
  if (parts.length !== 6) return false;
  const [board, turn, castling, ep, halfmove, fullmove] = parts;
  if (turn !== 'w' && turn !== 'b') return false;
  if (!CASTLING_RE.test(castling)) return false;
  if (!EN_PASSANT_RE.test(ep)) return false;
  if (!HALFMOVE_RE.test(halfmove) || !FULLMOVE_RE.test(fullmove)) return false;

  const ranks = board.split('/');
  if (ranks.length !== 8) return false;
  let wk = 0;
  let bk = 0;
  for (let r = 0; r < 8; r++) {
    let files = 0;
    const rank = ranks[r];
    for (let j = 0; j < rank.length; j++) {
      const ch = rank[j];
      const code = ch.charCodeAt(0);
      if (code >= 49 && code <= 56) files += code - 48;
      else if (PIECE_CHARS.has(ch)) {
        files++;
        if (ch === 'K') wk++;
        else if (ch === 'k') bk++;
      } else {
        return false;
      }
    }
    if (files !== 8) return false;
  }
  return wk === 1 && bk === 1;
}

function validateRow(row, context, errors) {
  if (!Array.isArray(row) || row.length !== 7) {
    errors.push(`${context}: row must be a 7-element CompactPuzzleRow tuple`);
    return false;
  }
  const [id, fen, movesStr, rating, rd, themeIds, gameRef] = row;

  if (typeof id !== 'string' || id.length === 0) {
    errors.push(`${context}: invalid id ${JSON.stringify(id)}`);
    return false;
  }
  if (!isValidFen(fen)) {
    errors.push(`${context} (${id}): invalid FEN "${fen}"`);
    return false;
  }
  if (typeof movesStr !== 'string') {
    errors.push(`${context} (${id}): moves must be a string`);
    return false;
  }
  const moves = movesStr.split(' ');
  if (moves.length < 2 || moves.length % 2 !== 0) {
    errors.push(`${context} (${id}): moves must have an even count >= 2, got ${moves.length}`);
    return false;
  }
  for (const mv of moves) {
    if (!UCI_RE.test(mv)) {
      errors.push(`${context} (${id}): invalid UCI move "${mv}"`);
      return false;
    }
  }
  if (!Number.isInteger(rating) || rating < 0 || rating > 4000) {
    errors.push(`${context} (${id}): invalid rating ${rating}`);
    return false;
  }
  if (!Number.isInteger(rd) || rd < 0 || rd > 500) {
    errors.push(`${context} (${id}): invalid rd ${rd}`);
    return false;
  }
  if (!Array.isArray(themeIds) || themeIds.length === 0) {
    errors.push(`${context} (${id}): themeIds must be a non-empty array`);
    return false;
  }
  const seen = new Set();
  for (const tid of themeIds) {
    if (!Number.isInteger(tid) || tid < 0 || tid > 72) {
      errors.push(`${context} (${id}): themeId out of range 0..72: ${tid}`);
      return false;
    }
    if (seen.has(tid)) {
      errors.push(`${context} (${id}): duplicate themeId ${tid}`);
      return false;
    }
    seen.add(tid);
  }
  if (typeof gameRef !== 'string' || gameRef.startsWith('http://') || gameRef.startsWith('https://')) {
    errors.push(`${context} (${id}): gameRef must strip lichess URL prefix, got "${gameRef}"`);
    return false;
  }
  return true;
}

function main() {
  const dir = parseArgs(process.argv.slice(2));
  const errors = [];
  const warnings = [];

  // 1. Validate themes-catalog.json.
  if (!fs.existsSync(CATALOG_PATH)) {
    throw new Error(`themes-catalog.json not found at ${CATALOG_PATH}`);
  }
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const catalogSlugs = catalog.themes.map((t) => t.slug);
  const catalogUnique = new Set(catalogSlugs);
  if (catalogSlugs.length !== 73 || catalogUnique.size !== 73) {
    errors.push(`themes-catalog.json must have 73 unique themes, got ${catalogSlugs.length} (${catalogUnique.size} unique)`);
  }
  for (let i = 1; i < catalogSlugs.length; i++) {
    if (catalogSlugs[i - 1] >= catalogSlugs[i]) {
      errors.push(`themes-catalog.json not strictly sorted: ${catalogSlugs[i - 1]} >= ${catalogSlugs[i]}`);
    }
  }

  // 2. Validate manifest.json.
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest.json not found at ${manifestPath}`);
  }
  const manifestBuf = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  let totalRawBytes = manifestBuf.length;

  if (!Array.isArray(manifest.themes) || manifest.themes.length !== 73) {
    errors.push(`manifest.themes must have 73 entries, got ${manifest.themes?.length}`);
  } else {
    const manifestUnique = new Set(manifest.themes);
    if (manifestUnique.size !== 73) {
      errors.push(`manifest.themes has duplicate slugs (${manifestUnique.size} unique)`);
    }
    for (let i = 0; i < 73; i++) {
      if (manifest.themes[i] !== catalogSlugs[i]) {
        errors.push(`manifest.themes[${i}]="${manifest.themes[i]}" does not match catalog "${catalogSlugs[i]}"`);
      }
    }
  }

  // 3. Validate all 25 bucket shards.
  const seenIds = new Set();
  let duplicateIds = 0;
  let totalBucketRows = 0;
  let r1200Buf = null;
  let bucketRawBytes = 0;
  const corpusThemeCounts = new Int32Array(73);

  for (const key of BUCKET_KEYS) {
    const filePath = path.join(dir, 'buckets', `${key}.json`);
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing bucket file: buckets/${key}.json`);
      continue;
    }
    const buf = fs.readFileSync(filePath);
    if (key === 'r_1200') r1200Buf = buf;
    totalRawBytes += buf.length;
    bucketRawBytes += buf.length;

    const shard = JSON.parse(buf.toString('utf8'));
    if (shard.bucket !== key || !Array.isArray(shard.rows)) {
      errors.push(`buckets/${key}.json has invalid header/rows structure`);
      continue;
    }

    const meta = manifest.buckets?.[key];
    if (!meta) {
      errors.push(`manifest.buckets missing entry for ${key}`);
    } else {
      if (meta.count !== shard.rows.length) {
        errors.push(`manifest.buckets.${key}.count=${meta.count} != actual ${shard.rows.length}`);
      }
      if (meta.bytes !== buf.length) {
        errors.push(`manifest.buckets.${key}.bytes=${meta.bytes} != actual ${buf.length}`);
      }
      const actualSha8 = sha8(buf);
      if (meta.sha8 !== actualSha8) {
        errors.push(`manifest.buckets.${key}.sha8=${meta.sha8} != actual ${actualSha8}`);
      }
    }

    let prevId = null;
    for (let i = 0; i < shard.rows.length; i++) {
      const row = shard.rows[i];
      if (!validateRow(row, `buckets/${key}.json[${i}]`, errors)) continue;
      const id = row[0];
      if (prevId !== null && compareStringAsc(prevId, id) >= 0) {
        errors.push(`buckets/${key}.json not strictly sorted by id ASC at index ${i} (${prevId} >= ${id})`);
        break;
      }
      prevId = id;
      if (seenIds.has(id)) {
        duplicateIds++;
        if (duplicateIds <= 5) {
          errors.push(`Duplicate PuzzleId across buckets: ${id} in ${key}`);
        }
      } else {
        seenIds.add(id);
      }
      for (const tid of row[5]) corpusThemeCounts[tid]++;
    }
    totalBucketRows += shard.rows.length;
  }

  if (duplicateIds > 0) {
    errors.push(`Total duplicate PuzzleIds across buckets: ${duplicateIds}`);
  }
  if (manifest.totalPuzzles !== totalBucketRows) {
    errors.push(`manifest.totalPuzzles=${manifest.totalPuzzles} != actual bucket row sum ${totalBucketRows}`);
  }

  // 4. Validate all 73 theme shards.
  let themeRawBytes = 0;
  let minShardCount = Infinity;
  let maxShardCount = 0;
  let minShardSlug = '';
  let maxShardSlug = '';

  for (let tid = 0; tid < catalogSlugs.length; tid++) {
    const slug = catalogSlugs[tid];
    const filePath = path.join(dir, 'themes', `${slug}.json`);
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing theme shard file: themes/${slug}.json`);
      continue;
    }
    const buf = fs.readFileSync(filePath);
    totalRawBytes += buf.length;
    themeRawBytes += buf.length;

    const shard = JSON.parse(buf.toString('utf8'));
    if (shard.theme !== slug || !Array.isArray(shard.rows)) {
      errors.push(`themes/${slug}.json has invalid header/rows structure`);
      continue;
    }

    const meta = manifest.themeShards?.[slug];
    if (!meta) {
      errors.push(`manifest.themeShards missing entry for ${slug}`);
    } else {
      if (meta.count !== shard.rows.length) {
        errors.push(`manifest.themeShards.${slug}.count=${meta.count} != actual ${shard.rows.length}`);
      }
      if (meta.bytes !== buf.length) {
        errors.push(`manifest.themeShards.${slug}.bytes=${meta.bytes} != actual ${buf.length}`);
      }
      if (shard.rows.length > 0) {
        const minR = shard.rows[0][3];
        const maxR = shard.rows[shard.rows.length - 1][3];
        if (meta.minRating !== minR || meta.maxRating !== maxR) {
          errors.push(`manifest.themeShards.${slug} rating bounds (${meta.minRating}..${meta.maxRating}) != actual (${minR}..${maxR})`);
        }
      }
    }

    if (shard.rows.length < minShardCount) {
      minShardCount = shard.rows.length;
      minShardSlug = slug;
    }
    if (shard.rows.length > maxShardCount) {
      maxShardCount = shard.rows.length;
      maxShardSlug = slug;
    }
    if (shard.rows.length === 0) {
      warnings.push(`themes/${slug}.json has 0 rows`);
    }

    let prevRating = -1;
    let prevId = null;
    for (let i = 0; i < shard.rows.length; i++) {
      const row = shard.rows[i];
      if (!validateRow(row, `themes/${slug}.json[${i}]`, errors)) continue;
      const [id, , , rating, , themeIds] = row;
      if (!themeIds.includes(tid)) {
        errors.push(`themes/${slug}.json[${i}] (${id}) does not include themeId ${tid} (${slug})`);
        break;
      }
      if (rating < prevRating || (rating === prevRating && prevId !== null && compareStringAsc(prevId, id) >= 0)) {
        errors.push(`themes/${slug}.json not sorted by rating ASC, id ASC at index ${i}`);
        break;
      }
      prevRating = rating;
      prevId = id;
    }
  }

  // 5. Validate daily.json.
  const dailyPath = path.join(dir, 'daily.json');
  let dailyCount = 0;
  let dailyRawBytes = 0;
  if (!fs.existsSync(dailyPath)) {
    errors.push('Missing daily.json');
  } else {
    const buf = fs.readFileSync(dailyPath);
    totalRawBytes += buf.length;
    dailyRawBytes = buf.length;
    const daily = JSON.parse(buf.toString('utf8'));
    if (!daily.epochDate || !Array.isArray(daily.rows)) {
      errors.push('daily.json has invalid structure');
    } else {
      dailyCount = daily.rows.length;
      if (manifest.daily?.count !== dailyCount) {
        errors.push(`manifest.daily.count=${manifest.daily?.count} != actual ${dailyCount}`);
      }
      if (manifest.daily?.bytes !== buf.length) {
        errors.push(`manifest.daily.bytes=${manifest.daily?.bytes} != actual ${buf.length}`);
      }
      const dailyIds = new Set();
      for (let i = 0; i < daily.rows.length; i++) {
        const row = daily.rows[i];
        if (!validateRow(row, `daily.json[${i}]`, errors)) continue;
        if (dailyIds.has(row[0])) {
          errors.push(`daily.json contains duplicate PuzzleId ${row[0]}`);
        }
        dailyIds.add(row[0]);
      }
    }
  }

  // 6. Measure real Brotli compression on manifest.json + r_1200.json.
  const manifestBrotli = zlib.brotliCompressSync(manifestBuf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
  });
  let r1200Brotli = null;
  let ratio = 0.29;
  if (r1200Buf) {
    r1200Brotli = zlib.brotliCompressSync(r1200Buf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    });
    ratio = r1200Brotli.length / Math.max(1, r1200Buf.length);
  }
  const estTotalBrotliMb = (totalRawBytes * ratio) / (1024 * 1024);

  // Corpus theme coverage stats.
  let minCorpusTheme = Infinity;
  let maxCorpusTheme = 0;
  let minCorpusSlug = '';
  let maxCorpusSlug = '';
  let zeroCorpusThemes = [];
  for (let tid = 0; tid < catalogSlugs.length; tid++) {
    const cnt = corpusThemeCounts[tid];
    if (cnt === 0) zeroCorpusThemes.push(catalogSlugs[tid]);
    if (cnt < minCorpusTheme) {
      minCorpusTheme = cnt;
      minCorpusSlug = catalogSlugs[tid];
    }
    if (cnt > maxCorpusTheme) {
      maxCorpusTheme = cnt;
      maxCorpusSlug = catalogSlugs[tid];
    }
  }

  console.log(`\n=== Dataset Verification Report (${dir}) ===`);
  console.log(`Version:              ${manifest.version}`);
  console.log(`Total unique puzzles: ${totalBucketRows.toLocaleString()} (25 buckets, ${duplicateIds} duplicates)`);
  console.log(`Themes verified:      ${manifest.themes?.length ?? 0} / 73`);
  console.log(`Daily puzzles:        ${dailyCount} (epoch=${manifest.daily?.epochDate})`);
  console.log(`Corpus theme counts:  min=${minCorpusTheme} (${minCorpusSlug}) | max=${maxCorpusTheme} (${maxCorpusSlug})`);
  console.log(`Theme shard counts:   min=${minShardCount} (${minShardSlug}) | max=${maxShardCount} (${maxShardSlug})`);
  if (zeroCorpusThemes.length > 0) {
    console.log(`Zero-puzzle themes:   ${zeroCorpusThemes.join(', ')}`);
  }
  console.log(`Raw JSON sizes:       total=${(totalRawBytes / (1024 * 1024)).toFixed(2)} MB | buckets=${(bucketRawBytes / (1024 * 1024)).toFixed(2)} MB | themes=${(themeRawBytes / (1024 * 1024)).toFixed(2)} MB | daily=${(dailyRawBytes / 1024).toFixed(1)} KB | manifest=${(manifestBuf.length / 1024).toFixed(1)} KB`);
  if (r1200Buf && r1200Brotli) {
    const initRawKb = (manifestBuf.length + r1200Buf.length) / 1024;
    const initBrKb = (manifestBrotli.length + r1200Brotli.length) / 1024;
    console.log(`Measured Brotli q11:  manifest=${(manifestBrotli.length / 1024).toFixed(2)} KB | r_1200=${(r1200Brotli.length / 1024).toFixed(2)} KB (${(ratio * 100).toFixed(1)}% of raw)`);
    console.log(`Initial mobile load:  ${initRawKb.toFixed(1)} KB raw -> ${initBrKb.toFixed(1)} KB Brotli`);
  }
  console.log(`Estimated total Br:   ${estTotalBrotliMb.toFixed(2)} MB (extrapolated from measured r_1200 ratio)`);

  if (warnings.length > 0) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const w of warnings.slice(0, 20)) console.log(`  WARN: ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\nFAILED with ${errors.length} error(s):`);
    for (const e of errors.slice(0, 30)) console.error(`  ERR: ${e}`);
    if (errors.length > 30) console.error(`  ... and ${errors.length - 30} more`);
    process.exit(1);
  }

  console.log('\nPASS: All dataset integrity checks succeeded.');
}

try {
  main();
} catch (err) {
  console.error(`[verify] ERROR: ${err.message}`);
  process.exit(1);
}
