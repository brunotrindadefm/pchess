import { describe, expect, it } from 'vitest';
import {
  adjacentBuckets,
  computePermutation,
  fnv1a32,
  gcd,
  permutedIndex,
  pickBucketForRating,
  pickNextFromBucket,
  sliceThemeByRating,
} from '@/core';
import type { CompactPuzzleRow } from '@/types';

function makeRows(count: number, startRating = 1000, step = 10): CompactPuzzleRow[] {
  const rows: CompactPuzzleRow[] = [];
  for (let i = 0; i < count; i += 1) {
    rows.push([
      `p${String(i).padStart(4, '0')}`,
      '6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
      'g1h1 g8h8',
      startRating + i * step,
      75,
      [0],
      `g${i}#1`,
    ]);
  }
  return rows;
}

describe('selector', () => {
  it('computes deterministic FNV-1a hashes and GCD', () => {
    expect(fnv1a32('pchess')).toBe(fnv1a32('pchess'));
    expect(fnv1a32('pchess')).not.toBe(fnv1a32('pchess2'));
    expect(gcd(12, 18)).toBe(6);
    expect(gcd(17, 100)).toBe(1);
  });

  it('guarantees bijective 100% coverage with zero repeats across an entire shard', () => {
    for (const length of [1, 2, 7, 12, 50, 120]) {
      const { offset, stride } = computePermutation(20260401, `r_1200:${length}`, length);
      if (length > 1) {
        expect(gcd(stride, length)).toBe(1);
      }

      const visited = new Set<number>();
      for (let cursor = 0; cursor < length; cursor += 1) {
        visited.add(permutedIndex(cursor, offset, stride, length));
      }
      expect(visited.size).toBe(length);
    }
  });

  it('persists cursor progression and skips globally seen puzzles', () => {
    const rows = makeRows(20);
    const seen = new Set<string>();
    const delivered: string[] = [];
    let cursor = 0;

    // Pre-mark 3 puzzles as already seen in another mode.
    seen.add('p0002');
    seen.add('p0007');
    seen.add('p0015');

    while (true) {
      const pick = pickNextFromBucket(rows, 123456, 'r_1200', cursor, seen);
      if (!pick) {
        break;
      }
      expect(seen.has(pick.row[0])).toBe(false);
      seen.add(pick.row[0]);
      delivered.push(pick.row[0]);
      cursor = pick.nextCursor;
    }

    expect(delivered).toHaveLength(17);
    expect(new Set(delivered).size).toBe(17);
    expect(cursor).toBeLessThanOrEqual(rows.length);
  });

  it('picks ranked buckets with 15/70/15 distribution and clamps bounds', () => {
    expect(pickBucketForRating(1250, () => 0.0)).toBe('r_1100');
    expect(pickBucketForRating(1250, () => 0.14)).toBe('r_1100');
    expect(pickBucketForRating(1250, () => 0.15)).toBe('r_1200');
    expect(pickBucketForRating(1250, () => 0.84)).toBe('r_1200');
    expect(pickBucketForRating(1250, () => 0.85)).toBe('r_1300');

    expect(pickBucketForRating(400, () => 0.0)).toBe('r_400');
    expect(pickBucketForRating(2800, () => 0.99)).toBe('r_2800');
  });

  it('orders adjacent buckets outward from center', () => {
    const adj = adjacentBuckets('r_1200');
    expect(adj).toHaveLength(24);
    expect(adj).not.toContain('r_1200');
    expect(adj.slice(0, 4)).toEqual(['r_1100', 'r_1300', 'r_1000', 'r_1400']);
  });

  it('slices rating-sorted theme shards with binary search', () => {
    const rows = makeRows(100, 500, 20); // ratings 500, 520, ..., 2480
    const slice = sliceThemeByRating(rows, 1000, 1200);

    expect(slice.length).toBeGreaterThan(0);
    expect(slice[0][3]).toBe(1000);
    expect(slice[slice.length - 1][3]).toBe(1200);
    expect(slice.every((r) => r[3] >= 1000 && r[3] <= 1200)).toBe(true);

    expect(sliceThemeByRating(rows, 3000, 3500)).toEqual([]);
    expect(sliceThemeByRating(rows, 1500, 1200)).toEqual([]);
  });
});
