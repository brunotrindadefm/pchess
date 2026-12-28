import { describe, expect, it } from 'vitest';
import {
  getDueMistakes,
  getUpcomingMistakes,
  LEITNER_INTERVALS_MS,
  promoteMistakeEntry,
  recordMistakeEntry,
} from '@/core';
import type { Puzzle } from '@/types';

const SAMPLE_PUZZLE: Puzzle = {
  id: 'm001',
  fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1',
  moves: ['a7a6', 'd1d8'],
  rating: 1250,
  rd: 75,
  themes: ['backRankMate', 'mateIn1'],
  gameUrl: 'https://lichess.org/test#1',
  playerColor: 'w',
};

describe('srs (Leitner boxes 0..4)', () => {
  it('promotes 0 -> 1 -> 2 -> 3 -> 4 -> mastered with exact day intervals', () => {
    const t0 = 1_700_000_000_000;
    let entry = recordMistakeEntry(undefined, SAMPLE_PUZZLE, t0);
    expect(entry.box).toBe(0);
    expect(entry.failCount).toBe(1);
    expect(entry.successStreak).toBe(0);
    expect(entry.mastered).toBe(false);
    expect(entry.nextReviewAt).toBe(t0);

    entry = promoteMistakeEntry(entry, t0);
    expect(entry.box).toBe(1);
    expect(entry.successStreak).toBe(1);
    expect(entry.nextReviewAt).toBe(t0 + LEITNER_INTERVALS_MS[0]);

    entry = promoteMistakeEntry(entry, t0 + 100);
    expect(entry.box).toBe(2);
    expect(entry.nextReviewAt).toBe(t0 + 100 + LEITNER_INTERVALS_MS[1]);

    entry = promoteMistakeEntry(entry, t0 + 200);
    expect(entry.box).toBe(3);
    expect(entry.nextReviewAt).toBe(t0 + 200 + LEITNER_INTERVALS_MS[2]);

    entry = promoteMistakeEntry(entry, t0 + 300);
    expect(entry.box).toBe(4);
    expect(entry.mastered).toBe(false);
    expect(entry.nextReviewAt).toBe(t0 + 300 + LEITNER_INTERVALS_MS[3]);

    entry = promoteMistakeEntry(entry, t0 + 400);
    expect(entry.box).toBe(4);
    expect(entry.mastered).toBe(true);
    expect(entry.successStreak).toBe(5);
  });

  it('demotes back to box 0 on repeated error and adds cooldown in review mode', () => {
    const t0 = 1_700_000_000_000;
    let entry = recordMistakeEntry(undefined, SAMPLE_PUZZLE, t0);
    entry = promoteMistakeEntry(entry, t0);
    entry = promoteMistakeEntry(entry, t0);
    expect(entry.box).toBe(2);

    const demoted = recordMistakeEntry(entry, SAMPLE_PUZZLE, t0 + 5000, true);
    expect(demoted.box).toBe(0);
    expect(demoted.failCount).toBe(2);
    expect(demoted.successStreak).toBe(0);
    expect(demoted.mastered).toBe(false);
    expect(demoted.nextReviewAt).toBe(t0 + 5000 + 10 * 60_000);
  });

  it('orders due mistakes by box ASC then lastFailedAt DESC and excludes mastered', () => {
    const now = 10_000_000;
    const base = recordMistakeEntry(undefined, SAMPLE_PUZZLE, now - 5000);

    const entries = [
      { ...base, puzzleId: 'box1-recent', box: 1 as const, lastFailedAt: now - 100, nextReviewAt: now - 1 },
      { ...base, puzzleId: 'box0-older', box: 0 as const, lastFailedAt: now - 3000, nextReviewAt: now - 10 },
      { ...base, puzzleId: 'box0-newer', box: 0 as const, lastFailedAt: now - 500, nextReviewAt: now - 10 },
      { ...base, puzzleId: 'future', box: 0 as const, lastFailedAt: now - 100, nextReviewAt: now + 60_000 },
      { ...base, puzzleId: 'mastered', box: 4 as const, mastered: true, lastFailedAt: now - 100, nextReviewAt: now - 1 },
    ];

    const due = getDueMistakes(entries, now);
    expect(due.map((e) => e.puzzleId)).toEqual(['box0-newer', 'box0-older', 'box1-recent']);

    const upcoming = getUpcomingMistakes(entries);
    expect(upcoming.map((e) => e.puzzleId)).not.toContain('mastered');
    expect(upcoming[upcoming.length - 1].puzzleId).toBe('future');
  });
});
