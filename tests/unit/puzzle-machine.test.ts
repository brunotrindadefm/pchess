import { describe, expect, it } from 'vitest';
import {
  applyOpponentReply,
  applyOpponentSetup,
  applyPlayerMove,
  createInitialSession,
  enterReviewPosition,
  getLegalTargets,
  hydratePuzzle,
  isPromotionMove,
  ratingToBucketKey,
  requestHint,
  retryAfterWrong,
  revealSolutionStep,
} from '@/core';
import type { CompactPuzzleRow } from '@/types';
import manifest from '../fixtures/sample-data/manifest.json';

const SP002_DUAL_MATE: CompactPuzzleRow = [
  'sp002',
  '6k1/2p2ppp/8/8/8/8/5PPP/RR4K1 b - - 0 1',
  'c7c6 b1b8',
  465,
  72,
  [6, 25, 40, 41, 48, 59],
  'sample002/black#42',
];

const SP013_PROMOTION: CompactPuzzleRow = [
  'sp013',
  '6k1/p3Pppp/8/8/8/8/5PPP/6K1 b - - 0 1',
  'a7a6 e7e8q',
  1020,
  72,
  [0, 6, 25, 40, 41, 48, 51, 54],
  'sample013/black#52',
];

const SP017_OPERA_MATE: CompactPuzzleRow = [
  'sp017',
  '1n2kb1r/p2B1ppp/4q3/6B1/4P3/1Q6/PPP2PPP/2KR4 b k - 0 16',
  'b8d7 b3b8 d7b8 d1d8',
  1220,
  71,
  [40, 42, 49, 50, 60, 61],
  'sample017/black#32',
];

describe('hydratePuzzle & ratingToBucketKey', () => {
  it('decodes compact row into Puzzle with opposite playerColor and gameUrl', () => {
    const puzzle = hydratePuzzle(SP002_DUAL_MATE, manifest.themes);
    expect(puzzle.id).toBe('sp002');
    expect(puzzle.playerColor).toBe('w');
    expect(puzzle.moves).toEqual(['c7c6', 'b1b8']);
    expect(puzzle.gameUrl).toBe('https://lichess.org/sample002/black#42');
    expect(puzzle.themes).toContain('backRankMate');
    expect(puzzle.themes).toContain('mateIn1');
  });

  it('clamps rating bucket keys to r_400..r_2800', () => {
    expect(ratingToBucketKey(100)).toBe('r_400');
    expect(ratingToBucketKey(499)).toBe('r_400');
    expect(ratingToBucketKey(1249)).toBe('r_1200');
    expect(ratingToBucketKey(2800)).toBe('r_2800');
    expect(ratingToBucketKey(3400)).toBe('r_2800');
  });
});

describe('puzzle-machine', () => {
  it('applies opponent setup and accepts official alternative mate-in-1 (sp002 Ra8# vs Rb8#)', () => {
    const puzzle = hydratePuzzle(SP002_DUAL_MATE, manifest.themes);
    const initial = createInitialSession(puzzle, 1000);
    expect(initial.phase).toBe('opponent_setup');
    expect(initial.moveIndex).toBe(0);
    expect(initial.historyFens).toHaveLength(1);

    const ready = applyOpponentSetup(initial);
    expect(ready.phase).toBe('player_turn');
    expect(ready.moveIndex).toBe(1);
    expect(ready.lastMove).toEqual({ from: 'c7', to: 'c6' });
    expect(ready.historyFens).toHaveLength(2);

    // Alternative checkmate in 1: a1a8# instead of mainline b1b8#
    const altResult = applyPlayerMove(ready, 'a1', 'a8');
    expect(altResult.outcome).toBe('solved');
    expect(altResult.state.phase).toBe('solved');
    expect(altResult.state.hadError).toBe(false);
    expect(altResult.state.lastMove).toEqual({ from: 'a1', to: 'a8' });

    // Review position preserves the played alternative checkmate highlight instead of mainline b1b8.
    const altReviewAtEnd = enterReviewPosition(enterReviewPosition(altResult.state, 1), 2);
    expect(altReviewAtEnd.lastMove).toEqual({ from: 'a1', to: 'a8' });

    // Mainline mate in 1 also solves cleanly.
    const mainResult = applyPlayerMove(ready, 'b1', 'b8');
    expect(mainResult.outcome).toBe('solved');
    expect(mainResult.state.phase).toBe('solved');
  });

  it('plays through a multi-move puzzle (sp017 Opera Mate)', () => {
    const puzzle = hydratePuzzle(SP017_OPERA_MATE, manifest.themes);
    let state = applyOpponentSetup(createInitialSession(puzzle, 100));
    expect(state.phase).toBe('player_turn');

    const step1 = applyPlayerMove(state, 'b3', 'b8');
    expect(step1.outcome).toBe('correct_continue');
    expect(step1.state.phase).toBe('opponent_reply');
    expect(step1.state.moveIndex).toBe(2);

    state = applyOpponentReply(step1.state);
    expect(state.phase).toBe('player_turn');
    expect(state.moveIndex).toBe(3);
    expect(state.lastMove).toEqual({ from: 'd7', to: 'b8' });

    const step2 = applyPlayerMove(state, 'd1', 'd8');
    expect(step2.outcome).toBe('solved');
    expect(step2.state.phase).toBe('solved');
    expect(step2.state.historyFens).toHaveLength(5);

    // Review navigation through recorded plies.
    const reviewed = enterReviewPosition(step2.state, 1);
    expect(reviewed.phase).toBe('analyzing');
    expect(reviewed.viewPly).toBe(1);
    expect(reviewed.fen).toBe(step2.state.historyFens[1]);
    expect(reviewed.lastMove).toEqual({ from: 'b8', to: 'd7' });
  });

  it('ignores moves outside player_turn and rejects illegal moves silently', () => {
    const puzzle = hydratePuzzle(SP002_DUAL_MATE, manifest.themes);
    const initial = createInitialSession(puzzle);

    const ignored = applyPlayerMove(initial, 'b1', 'b8');
    expect(ignored.outcome).toBe('ignored');

    const ready = applyOpponentSetup(initial);
    const illegal = applyPlayerMove(ready, 'b1', 'c3');
    expect(illegal.outcome).toBe('illegal');
    expect(illegal.state).toBe(ready);
  });

  it('handles wrong moves and retry cleanly while keeping hadError = true', () => {
    const puzzle = hydratePuzzle(SP002_DUAL_MATE, manifest.themes);
    const ready = applyOpponentSetup(createInitialSession(puzzle));
    const fenBefore = ready.fen;

    const wrong = applyPlayerMove(ready, 'b1', 'b2');
    expect(wrong.outcome).toBe('wrong');
    expect(wrong.state.phase).toBe('failed');
    expect(wrong.state.hadError).toBe(true);
    expect(wrong.state.wrongMove).toEqual({ from: 'b1', to: 'b2' });
    expect(wrong.state.moveIndex).toBe(1);
    expect(wrong.state.fen).toBe(fenBefore);

    const retried = retryAfterWrong(wrong.state);
    expect(retried.phase).toBe('player_turn');
    expect(retried.wrongMove).toBeNull();
    expect(retried.hadError).toBe(true);
    expect(retried.fen).toBe(fenBefore);

    const solvedOnRetry = applyPlayerMove(retried, 'b1', 'b8');
    expect(solvedOnRetry.outcome).toBe('solved');
    expect(solvedOnRetry.state.hadError).toBe(true);
  });

  it('escalates hints 0 -> 1 -> 2 and marks hadError = true', () => {
    const puzzle = hydratePuzzle(SP017_OPERA_MATE, manifest.themes);
    const ready = applyOpponentSetup(createInitialSession(puzzle));

    const hint1 = requestHint(ready);
    expect(hint1.state.hintLevel).toBe(1);
    expect(hint1.state.hadError).toBe(true);
    expect(hint1.hintSquare).toBe('b3');
    expect(hint1.hintArrow).toBeNull();

    const hint2 = requestHint(hint1.state);
    expect(hint2.state.hintLevel).toBe(2);
    expect(hint2.state.hadError).toBe(true);
    expect(hint2.hintSquare).toBe('b3');
    expect(hint2.hintArrow).toEqual({ from: 'b3', to: 'b8' });
  });

  it('detects promotion moves, legal targets, and solution reveal steps', () => {
    const puzzle = hydratePuzzle(SP013_PROMOTION, manifest.themes);
    const ready = applyOpponentSetup(createInitialSession(puzzle));

    expect(isPromotionMove(ready.fen, 'e7', 'e8')).toBe(true);
    expect(isPromotionMove(ready.fen, 'f2', 'f3')).toBe(false);
    expect(getLegalTargets(ready.fen, 'e7')).toEqual(['e8']);
    expect(getLegalTargets(ready.fen, 'invalid')).toEqual([]);

    const promoResult = applyPlayerMove(ready, 'e7', 'e8', 'q');
    expect(promoResult.outcome).toBe('solved');

    const revealed = revealSolutionStep(ready);
    expect(revealed.phase).toBe('analyzing');
    expect(revealed.hadError).toBe(true);
    expect(revealed.lastMove).toEqual({ from: 'e7', to: 'e8' });
  });
});
