import { describe, expect, it } from 'vitest';
import {
  getDailyIndex,
  getLocalDateKey,
  getRecentDateKeys,
  getRushTargetRating,
  getThemeLabelPt,
  getThemesByCategory,
  RUSH_CONFIGS,
  shouldCountRushSolve,
  THEME_CATALOG,
} from '@/core';
import manifest from '../fixtures/sample-data/manifest.json';

describe('rush-engine', () => {
  it('defines the 3 canonical Rush configurations', () => {
    expect(RUSH_CONFIGS['3m']).toEqual({ variant: '3m', durationMs: 180_000, maxLives: 3 });
    expect(RUSH_CONFIGS['5m']).toEqual({ variant: '5m', durationMs: 300_000, maxLives: 3 });
    expect(RUSH_CONFIGS.survival).toEqual({ variant: 'survival', durationMs: null, maxLives: 3 });
  });

  it('produces a monotonically increasing Rush difficulty curve capped at 2850', () => {
    expect(getRushTargetRating(0)).toBe(500);
    expect(getRushTargetRating(10)).toBe(500 + Math.round(10 * 45 + Math.pow(10, 1.15) * 4));
    expect(getRushTargetRating(20)).toBe(500 + Math.round(20 * 45 + Math.pow(20, 1.15) * 4));
    expect(getRushTargetRating(30)).toBe(500 + Math.round(30 * 45 + Math.pow(30, 1.15) * 4));
    expect(getRushTargetRating(40)).toBe(500 + Math.round(40 * 45 + Math.pow(40, 1.15) * 4));
    expect(getRushTargetRating(100)).toBe(2850);

    let prev = getRushTargetRating(0);
    for (let k = 1; k <= 60; k += 1) {
      const current = getRushTargetRating(k);
      expect(current).toBeGreaterThanOrEqual(prev);
      prev = current;
    }
  });

  it('rejects non-clean or inactive solves in Rush scoring guard', () => {
    expect(
      shouldCountRushSolve({ clean: true }, { isPlaying: true, isEnding: false, lives: 3 }),
    ).toBe(true);
    expect(
      shouldCountRushSolve({ clean: false }, { isPlaying: true, isEnding: false, lives: 3 }),
    ).toBe(false);
    expect(
      shouldCountRushSolve({ clean: true }, { isPlaying: false, isEnding: false, lives: 3 }),
    ).toBe(false);
    expect(
      shouldCountRushSolve({ clean: true }, { isPlaying: true, isEnding: true, lives: 3 }),
    ).toBe(false);
    expect(
      shouldCountRushSolve({ clean: true }, { isPlaying: true, isEnding: false, lives: 0 }),
    ).toBe(false);
  });
});

describe('daily', () => {
  it('formats local date keys as YYYY-MM-DD and produces recent date lists', () => {
    const sample = new Date(2026, 3, 5, 14, 30); // April 5, 2026 local
    expect(getLocalDateKey(sample)).toBe('2026-04-05');
    expect(getRecentDateKeys(3, sample)).toEqual([
      '2026-04-05',
      '2026-04-04',
      '2026-04-03',
    ]);
  });

  it('maps dates deterministically with safe positive modulo even before epoch', () => {
    expect(getDailyIndex('2026-01-01', '2026-01-01', 730)).toBe(0);
    expect(getDailyIndex('2026-01-01', '2026-01-02', 730)).toBe(1);
    expect(getDailyIndex('2026-01-01', '2025-12-31', 730)).toBe(729);
    expect(getDailyIndex('2026-01-01', '2026-01-21', 20)).toBe(0);
    expect(getDailyIndex('2026-01-01', '2026-01-01', 0)).toBe(0);
  });
});

describe('themes catalog', () => {
  it('contains exactly 73 unique official Lichess slugs matching manifest.json with PT-BR labels', () => {
    expect(THEME_CATALOG).toHaveLength(73);

    const uniqueSlugs = new Set(THEME_CATALOG.map((t) => t.slug));
    expect(uniqueSlugs.size).toBe(73);

    for (const slug of manifest.themes) {
      expect(uniqueSlugs.has(slug)).toBe(true);
      expect(getThemeLabelPt(slug)).not.toBe(slug);
    }

    const grouped = getThemesByCategory();
    expect(grouped.tactics).toHaveLength(23);
    expect(grouped.mates).toHaveLength(25);
    expect(grouped.phases).toHaveLength(3);
    expect(grouped.endgames).toHaveLength(6);
    expect(grouped.goals).toHaveLength(5);
    expect(grouped.special).toHaveLength(4);
    expect(grouped.lengthOrigin).toHaveLength(7);

    expect(getThemeLabelPt('fork')).toBe('Garfo');
    expect(getThemeLabelPt('backRankMate')).toBe('Mate do Corredor');
    expect(getThemeLabelPt('unknownSlug')).toBe('unknownSlug');
  });
});
