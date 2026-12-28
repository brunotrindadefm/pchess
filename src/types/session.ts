import type { Puzzle, PuzzleMode } from './puzzle';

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
  movesPlayed: string[];
  timeMs: number;
  puzzleRating: number;
  ratingBefore?: number;
  ratingAfter?: number;
  createdAt: number;
}

export interface PuzzleSessionState {
  phase: PuzzlePhase;
  puzzle: Puzzle | null;
  fen: string;
  /** Index of the next expected move in puzzle.moves */
  moveIndex: number;
  lastMove: { from: string; to: string } | null;
  wrongMove: { from: string; to: string } | null;
  /** 0 = none, 1 = source square hint, 2 = full arrow hint */
  hintLevel: 0 | 1 | 2;
  /** True after first mistake or hint (prevents rating gain on retry) */
  hadError: boolean;
  startedAt: number;
  /** FEN snapshots at each ply for navigating in 'analyzing' mode */
  historyFens: string[];
  /** Played UCI moves matching historyFens[1..N] (preserves alternative checkmates) */
  historyMoves?: string[];
  /** Currently viewed ply index in 'analyzing' mode */
  viewPly: number;
}

export type RushVariant = '3m' | '5m' | 'survival';

export interface RushConfig {
  variant: RushVariant;
  /** Duration in ms, or null for survival (unlimited time). */
  durationMs: number | null;
  maxLives: number;
}

export interface RushRunSummary {
  variant: RushVariant;
  score: number;
  bestBefore: number;
  isNewRecord: boolean;
  livesRemaining: number;
  elapsedMs: number;
  highestPuzzleRating: number;
  puzzleResults: Array<{
    puzzleId: string;
    rating: number;
    solved: boolean;
  }>;
}
