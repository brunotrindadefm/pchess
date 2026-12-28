import type { CompactPuzzleRow, MistakeEntry, Puzzle } from '@/types';
import { ratingToBucketKey } from './hydrate';

const DAY_MS = 86_400_000;
const REVIEW_FAILURE_COOLDOWN_MS = 10 * 60_000;

/**
 * Leitner review intervals after a clean solve from box 0, 1, 2, 3.
 * Solving cleanly in box 4 graduates the entry to mastered=true.
 */
export const LEITNER_INTERVALS_MS: readonly [number, number, number, number] = [
  1 * DAY_MS,
  3 * DAY_MS,
  7 * DAY_MS,
  21 * DAY_MS,
];

/**
 * Records a mistake (new or repeated), resetting Leitner progress to box 0.
 */
export function recordMistakeEntry(
  existing: MistakeEntry | undefined,
  puzzle: Puzzle,
  now: number,
  fromReviewMode: boolean = false,
  cachedRow?: CompactPuzzleRow,
): MistakeEntry {
  return {
    puzzleId: puzzle.id,
    bucketKey: ratingToBucketKey(puzzle.rating),
    puzzleRating: puzzle.rating,
    themes: [...puzzle.themes],
    failCount: (existing?.failCount ?? 0) + 1,
    successStreak: 0,
    box: 0,
    nextReviewAt: fromReviewMode ? now + REVIEW_FAILURE_COOLDOWN_MS : now,
    lastFailedAt: now,
    updatedAt: now,
    mastered: false,
    cachedRow: cachedRow ?? existing?.cachedRow,
  };
}

/**
 * Promotes a mistake entry after a clean first-try solve in review mode.
 * Box 4 -> mastered=true (leaves active due queue).
 */
export function promoteMistakeEntry(entry: MistakeEntry, now: number): MistakeEntry {
  const nextStreak = entry.successStreak + 1;
  if (entry.box === 4) {
    return {
      ...entry,
      box: 4,
      successStreak: nextStreak,
      mastered: true,
      nextReviewAt: now + LEITNER_INTERVALS_MS[3],
      updatedAt: now,
    };
  }

  const interval = LEITNER_INTERVALS_MS[entry.box];
  const nextBox = (entry.box + 1) as 0 | 1 | 2 | 3 | 4;

  return {
    ...entry,
    box: nextBox,
    successStreak: nextStreak,
    mastered: false,
    nextReviewAt: now + interval,
    updatedAt: now,
  };
}

/**
 * Returns non-mastered entries currently due for review, ordered by
 * box ASC then lastFailedAt DESC (most urgent/recent errors first).
 */
export function getDueMistakes(
  entries: readonly MistakeEntry[],
  now: number,
): MistakeEntry[] {
  return entries
    .filter((entry) => !entry.mastered && entry.nextReviewAt <= now)
    .sort((a, b) => {
      if (a.box !== b.box) {
        return a.box - b.box;
      }
      return b.lastFailedAt - a.lastFailedAt;
    });
}

/**
 * Returns all non-mastered entries sorted by nextReviewAt ASC for optional
 * early practice when no entries are currently due.
 */
export function getUpcomingMistakes(
  entries: readonly MistakeEntry[],
): MistakeEntry[] {
  return entries
    .filter((entry) => !entry.mastered)
    .sort((a, b) => {
      if (a.nextReviewAt !== b.nextReviewAt) {
        return a.nextReviewAt - b.nextReviewAt;
      }
      return a.box - b.box;
    });
}
