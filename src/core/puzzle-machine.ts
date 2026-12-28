import { Chess, type Square } from 'chess.js';
import type { Puzzle, PuzzleSessionState } from '@/types';

export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type PlayerMoveOutcome =
  | 'ignored'
  | 'illegal'
  | 'correct_continue'
  | 'solved'
  | 'wrong';

export interface PlayerMoveResult {
  state: PuzzleSessionState;
  outcome: PlayerMoveOutcome;
}

export interface HintResult {
  state: PuzzleSessionState;
  hintSquare: string | null;
  hintArrow: { from: string; to: string } | null;
}

interface ParsedUci {
  from: string;
  to: string;
  promotion?: PromotionPiece;
}

function parseUci(uci: string): ParsedUci | null {
  const normalized = uci.trim().toLowerCase();
  if (normalized.length < 4 || normalized.length > 5) {
    return null;
  }
  const from = normalized.slice(0, 2);
  const to = normalized.slice(2, 4);
  const promoChar = normalized[4];
  if (promoChar && (promoChar === 'q' || promoChar === 'r' || promoChar === 'b' || promoChar === 'n')) {
    return { from, to, promotion: promoChar };
  }
  return { from, to };
}

function tryMove(
  fen: string,
  from: string,
  to: string,
  promotion?: PromotionPiece,
): { chess: Chess; uci: string } | null {
  const chess = new Chess(fen);
  try {
    const move = chess.move({
      from: from as Square,
      to: to as Square,
      promotion,
    });
    if (!move) {
      return null;
    }
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`.toLowerCase();
    return { chess, uci };
  } catch {
    return null;
  }
}

/**
 * Initializes a puzzle session positioned before moves[0] (the opponent's setup move).
 */
export function createInitialSession(
  puzzle: Puzzle,
  now: number = Date.now(),
): PuzzleSessionState {
  return {
    phase: 'opponent_setup',
    puzzle,
    fen: puzzle.fen,
    moveIndex: 0,
    lastMove: null,
    wrongMove: null,
    hintLevel: 0,
    hadError: false,
    startedAt: now,
    historyFens: [puzzle.fen],
    historyMoves: [],
    viewPly: 0,
  };
}

/**
 * Applies moves[0] (opponent's setup move) and transitions to player_turn.
 */
export function applyOpponentSetup(state: PuzzleSessionState): PuzzleSessionState {
  if (!state.puzzle || state.phase !== 'opponent_setup') {
    return state;
  }
  const setupUci = state.puzzle.moves[0];
  if (!setupUci) {
    return state;
  }
  const parsed = parseUci(setupUci);
  if (!parsed) {
    return state;
  }
  const moved = tryMove(state.fen, parsed.from, parsed.to, parsed.promotion);
  if (!moved) {
    return state;
  }
  const nextFen = moved.chess.fen();
  const historyFens = [state.puzzle.fen, nextFen];

  return {
    ...state,
    phase: 'player_turn',
    fen: nextFen,
    moveIndex: 1,
    lastMove: { from: parsed.from, to: parsed.to },
    wrongMove: null,
    historyFens,
    historyMoves: [setupUci],
    viewPly: 1,
  };
}

/**
 * Returns true if moving from `from` to `to` is a legal pawn promotion.
 */
export function isPromotionMove(fen: string, from: string, to: string): boolean {
  try {
    const chess = new Chess(fen);
    const moves = chess.moves({ square: from as Square, verbose: true });
    return moves.some((m) => m.to === to && Boolean(m.promotion));
  } catch {
    return false;
  }
}

/**
 * Lists unique legal destination squares for the piece currently on `square`.
 */
export function getLegalTargets(fen: string, square: string): string[] {
  try {
    const chess = new Chess(fen);
    const moves = chess.moves({ square: square as Square, verbose: true });
    const targets = new Set<string>();
    for (const m of moves) {
      targets.add(m.to);
    }
    return Array.from(targets);
  } catch {
    return [];
  }
}

/**
 * Validates and applies a player move. Implements the official Lichess rule:
 * ANY legal move delivering immediate checkmate is accepted as 'solved'.
 */
export function applyPlayerMove(
  state: PuzzleSessionState,
  from: string,
  to: string,
  promotion?: PromotionPiece,
): PlayerMoveResult {
  if (!state.puzzle || state.phase !== 'player_turn') {
    return { state, outcome: 'ignored' };
  }

  const moved = tryMove(state.fen, from, to, promotion);
  if (!moved) {
    return { state, outcome: 'illegal' };
  }

  const expectedUci = state.puzzle.moves[state.moveIndex]?.toLowerCase();
  const isCheckmate = moved.chess.isCheckmate();
  const isMainline = moved.uci === expectedUci;

  if (isMainline || isCheckmate) {
    const nextFen = moved.chess.fen();
    const nextMoveIndex = state.moveIndex + 1;
    const historyFens = [...state.historyFens.slice(0, state.moveIndex + 1), nextFen];
    const historyMoves = [...(state.historyMoves ?? []).slice(0, state.moveIndex), moved.uci];
    const isComplete = isCheckmate || nextMoveIndex >= state.puzzle.moves.length;

    return {
      outcome: isComplete ? 'solved' : 'correct_continue',
      state: {
        ...state,
        phase: isComplete ? 'solved' : 'opponent_reply',
        fen: nextFen,
        moveIndex: nextMoveIndex,
        lastMove: { from, to },
        wrongMove: null,
        historyFens,
        historyMoves,
        viewPly: historyFens.length - 1,
      },
    };
  }

  // Wrong legal move: keep pre-wrong position and moveIndex so retry is lossless.
  return {
    outcome: 'wrong',
    state: {
      ...state,
      phase: 'failed',
      wrongMove: { from, to },
      hadError: true,
    },
  };
}

/**
 * Applies the opponent's scripted reply move and returns turn to the player.
 */
export function applyOpponentReply(state: PuzzleSessionState): PuzzleSessionState {
  if (!state.puzzle || state.phase !== 'opponent_reply') {
    return state;
  }
  const replyUci = state.puzzle.moves[state.moveIndex];
  if (!replyUci) {
    return { ...state, phase: 'solved' };
  }
  const parsed = parseUci(replyUci);
  if (!parsed) {
    return state;
  }
  const moved = tryMove(state.fen, parsed.from, parsed.to, parsed.promotion);
  if (!moved) {
    return state;
  }

  const nextFen = moved.chess.fen();
  const nextMoveIndex = state.moveIndex + 1;
  const historyFens = [...state.historyFens.slice(0, state.moveIndex + 1), nextFen];
  const historyMoves = [...(state.historyMoves ?? []).slice(0, state.moveIndex), replyUci];

  return {
    ...state,
    phase: nextMoveIndex >= state.puzzle.moves.length ? 'solved' : 'player_turn',
    fen: nextFen,
    moveIndex: nextMoveIndex,
    lastMove: { from: parsed.from, to: parsed.to },
    wrongMove: null,
    historyFens,
    historyMoves,
    viewPly: historyFens.length - 1,
  };
}

/**
 * Clears the wrong move highlight and returns to player_turn with hadError=true.
 */
export function retryAfterWrong(state: PuzzleSessionState): PuzzleSessionState {
  if (!state.puzzle || state.phase !== 'failed') {
    return state;
  }
  return {
    ...state,
    phase: 'player_turn',
    wrongMove: null,
    hadError: true,
  };
}

/**
 * Escalates hintLevel (0 -> 1 -> 2) and marks hadError=true so rated score is 0.
 */
export function requestHint(state: PuzzleSessionState): HintResult {
  if (!state.puzzle || state.phase !== 'player_turn') {
    return { state, hintSquare: null, hintArrow: null };
  }
  const expectedUci = state.puzzle.moves[state.moveIndex];
  if (!expectedUci) {
    return { state, hintSquare: null, hintArrow: null };
  }
  const parsed = parseUci(expectedUci);
  if (!parsed) {
    return { state, hintSquare: null, hintArrow: null };
  }

  const nextLevel: 1 | 2 = state.hintLevel === 0 ? 1 : 2;
  const nextState: PuzzleSessionState = {
    ...state,
    hintLevel: nextLevel,
    hadError: true,
  };

  return {
    state: nextState,
    hintSquare: parsed.from,
    hintArrow: nextLevel === 2 ? { from: parsed.from, to: parsed.to } : null,
  };
}

/**
 * Advances one mainline solution ply and marks the session as assisted (hadError=true).
 */
export function revealSolutionStep(state: PuzzleSessionState): PuzzleSessionState {
  if (!state.puzzle) {
    return state;
  }
  const nextUci = state.puzzle.moves[state.moveIndex];
  if (!nextUci) {
    return { ...state, phase: 'analyzing', wrongMove: null, hadError: true };
  }
  const parsed = parseUci(nextUci);
  if (!parsed) {
    return state;
  }
  const moved = tryMove(state.fen, parsed.from, parsed.to, parsed.promotion);
  if (!moved) {
    return state;
  }

  const nextFen = moved.chess.fen();
  const nextMoveIndex = state.moveIndex + 1;
  const historyFens = [...state.historyFens.slice(0, state.moveIndex + 1), nextFen];
  const historyMoves = [...(state.historyMoves ?? []).slice(0, state.moveIndex), nextUci];
  const isFinished = nextMoveIndex >= state.puzzle.moves.length || moved.chess.isCheckmate();

  return {
    ...state,
    phase: isFinished ? 'analyzing' : nextMoveIndex % 2 === 0 ? 'opponent_reply' : 'player_turn',
    fen: nextFen,
    moveIndex: nextMoveIndex,
    lastMove: { from: parsed.from, to: parsed.to },
    wrongMove: null,
    hadError: true,
    historyFens,
    historyMoves,
    viewPly: historyFens.length - 1,
  };
}

/**
 * Moves the board view to a recorded ply in historyFens for post-puzzle review.
 */
export function enterReviewPosition(
  state: PuzzleSessionState,
  viewPly: number,
): PuzzleSessionState {
  if (!state.puzzle || state.historyFens.length === 0) {
    return state;
  }
  const clampedPly = Math.max(0, Math.min(state.historyFens.length - 1, viewPly));
  const fen = state.historyFens[clampedPly];
  const moveUci =
    clampedPly > 0
      ? (state.historyMoves?.[clampedPly - 1] ?? state.puzzle.moves[clampedPly - 1])
      : undefined;
  const parsed = moveUci ? parseUci(moveUci) : null;

  return {
    ...state,
    phase: 'analyzing',
    fen,
    viewPly: clampedPly,
    lastMove: parsed ? { from: parsed.from, to: parsed.to } : null,
    wrongMove: null,
  };
}
