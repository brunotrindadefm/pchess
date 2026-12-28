import type { RushConfig, RushVariant } from '@/types';

export const RUSH_CONFIGS: Record<RushVariant, RushConfig> = {
  '3m': {
    variant: '3m',
    durationMs: 180_000,
    maxLives: 3,
  },
  '5m': {
    variant: '5m',
    durationMs: 300_000,
    maxLives: 3,
  },
  survival: {
    variant: 'survival',
    durationMs: null,
    maxLives: 3,
  },
};

/**
 * Monotonically increasing target puzzle rating curve for Puzzle Rush / Survival.
 * Examples: k=0 -> 500, k=10 -> 1006, k=20 -> 1525, k=30 -> 2050, k=40 -> 2580.
 */
export function getRushTargetRating(solvedCount: number): number {
  const k = Math.max(0, solvedCount);
  return Math.min(2850, 500 + Math.round(k * 45 + Math.pow(k, 1.15) * 4));
}

/**
 * Guards Puzzle Rush scoring so only clean (error-free) solves during an active run count.
 */
export function shouldCountRushSolve(
  info: { clean: boolean },
  run: { isPlaying: boolean; isEnding: boolean; lives: number },
): boolean {
  return info.clean && run.isPlaying && !run.isEnding && run.lives > 0;
}
