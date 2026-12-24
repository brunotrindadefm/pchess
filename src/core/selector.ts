import type { CompactPuzzleRow } from '@/types';
import { ratingToBucketKey } from './hydrate';

const MIN_BUCKET = 400;
const MAX_BUCKET = 2800;
const BUCKET_STEP = 100;

/**
 * Unsigned 32-bit FNV-1a hash used for deterministic per-profile permutations.
 */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Greatest common divisor (Euclidean algorithm).
 */
export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * Derives a deterministic bijective affine permutation over Z_length.
 * Because gcd(stride, length) === 1, visiting cursor = 0..length-1 yields
 * every index in [0, length - 1] exactly once with zero repeats.
 */
export function computePermutation(
  seed: number,
  shardKey: string,
  length: number,
): { offset: number; stride: number } {
  if (length <= 1) {
    return { offset: 0, stride: 1 };
  }
  const normalizedSeed = seed >>> 0;
  const h1 = fnv1a32(`${normalizedSeed}:${shardKey}:o`);
  const h2 = fnv1a32(`${normalizedSeed}:${shardKey}:s`);
  const offset = h1 % length;
  let stride = (h2 % (length - 1)) + 1;

  while (gcd(stride, length) !== 1) {
    stride += 1;
    if (stride >= length) {
      stride = 1;
    }
  }

  return { offset, stride };
}

/**
 * Computes the permuted row index for a given cursor position.
 */
export function permutedIndex(
  cursor: number,
  offset: number,
  stride: number,
  length: number,
): number {
  if (length <= 0) {
    return 0;
  }
  const c = ((cursor % length) + length) % length;
  return (offset + c * stride) % length;
}

/**
 * Picks the next unseen puzzle from a shard using the bijective permutation,
 * advancing past any puzzle IDs already present in `seenIds`.
 */
export function pickNextFromBucket(
  rows: readonly CompactPuzzleRow[],
  seed: number,
  shardKey: string,
  startCursor: number,
  seenIds: ReadonlySet<string>,
): { row: CompactPuzzleRow; nextCursor: number } | null {
  const length = rows.length;
  if (length === 0 || startCursor >= length) {
    return null;
  }

  const { offset, stride } = computePermutation(seed, shardKey, length);
  let cursor = Math.max(0, startCursor);

  while (cursor < length) {
    const idx = permutedIndex(cursor, offset, stride, length);
    const row = rows[idx];
    if (!seenIds.has(row[0])) {
      return { row, nextCursor: cursor + 1 };
    }
    cursor += 1;
  }

  return null;
}

/**
 * Selects a ranked bucket key around the player's rating:
 * 70% current bucket, 15% -100, 15% +100 (clamped to r_400..r_2800).
 */
export function pickBucketForRating(
  rating: number,
  rng: () => number = Math.random,
): string {
  const baseKey = ratingToBucketKey(rating);
  const base = Number.parseInt(baseKey.slice(2), 10);
  const roll = rng();

  let target = base;
  if (roll < 0.15) {
    target = base - BUCKET_STEP;
  } else if (roll >= 0.85) {
    target = base + BUCKET_STEP;
  }

  const clamped = Math.min(MAX_BUCKET, Math.max(MIN_BUCKET, target));
  return `r_${clamped}`;
}

/**
 * Returns all other valid bucket keys ordered by proximity to `bucketKey`.
 */
export function adjacentBuckets(bucketKey: string): string[] {
  const parsed = Number.parseInt(bucketKey.replace(/^r_/, ''), 10);
  const center = Number.isFinite(parsed)
    ? Math.min(MAX_BUCKET, Math.max(MIN_BUCKET, parsed))
    : 1200;

  const candidates: number[] = [];
  for (let r = MIN_BUCKET; r <= MAX_BUCKET; r += BUCKET_STEP) {
    if (r !== center) {
      candidates.push(r);
    }
  }

  candidates.sort((a, b) => {
    const diff = Math.abs(a - center) - Math.abs(b - center);
    return diff !== 0 ? diff : a - b;
  });

  return candidates.map((r) => `r_${r}`);
}

/**
 * Binary-search slice over a theme shard sorted by rating ASC.
 * Returns rows with minRating <= row.rating <= maxRating.
 */
export function sliceThemeByRating(
  rows: readonly CompactPuzzleRow[],
  minRating: number,
  maxRating: number,
): CompactPuzzleRow[] {
  if (rows.length === 0 || minRating > maxRating) {
    return [];
  }

  // Lower bound: first index where rating >= minRating.
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid][3] < minRating) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const start = lo;

  // Upper bound: first index where rating > maxRating.
  lo = start;
  hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid][3] <= maxRating) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const end = lo;

  return rows.slice(start, end);
}
