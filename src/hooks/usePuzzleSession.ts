import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { playSound } from '@/audio/sound-manager';
import {
  applyOpponentReply,
  applyOpponentSetup,
  applyPlayerMove,
  createInitialSession,
  enterReviewPosition,
  isPromotionMove,
  requestHint,
  retryAfterWrong,
  revealSolutionStep,
  type PlayerMoveOutcome,
  type PromotionPiece,
} from '@/core';
import type { Puzzle, PuzzleMode, PuzzleSessionState } from '@/types';

export interface PendingPromotion {
  from: string;
  to: string;
  color: 'w' | 'b';
}

export interface FirstErrorInfo {
  reason: 'failed' | 'hint_used';
  elapsedMs: number;
  movesPlayed: string[];
}

export interface PuzzleSessionCallbacks {
  onFirstError?: (puzzle: Puzzle, info: FirstErrorInfo) => void;
  onSolved?: (puzzle: Puzzle, info: { clean: boolean; elapsedMs: number; movesPlayed: string[] }) => void;
  onWrong?: (puzzle: Puzzle, info: { elapsedMs: number; movesPlayed: string[] }) => void;
}

export interface LoadPuzzleOptions {
  instantSetup?: boolean;
}

const SETUP_DELAY_MS = 280;
const REPLY_DELAY_MS = 320;

function playMoveSound(prevFen: string, from: string, to: string, promotion?: PromotionPiece): void {
  try {
    const chess = new Chess(prevFen);
    const move = chess.move({ from: from as Square, to: to as Square, promotion });
    if (!move) {
      return;
    }
    if (chess.isCheck()) {
      playSound('check');
    } else if (move.captured) {
      playSound('capture');
    } else {
      playSound('move');
    }
  } catch {
    playSound('move');
  }
}

export function usePuzzleSession(_mode: PuzzleMode, callbacks: PuzzleSessionCallbacks = {}) {
  const [session, setSession] = useState<PuzzleSessionState>({
    phase: 'loading',
    puzzle: null,
    fen: 'start',
    moveIndex: 0,
    lastMove: null,
    wrongMove: null,
    hintLevel: 0,
    hadError: false,
    startedAt: 0,
    historyFens: [],
    historyMoves: [],
    viewPly: 0,
  });

  const [hintSquare, setHintSquare] = useState<string | null>(null);
  const [hintArrow, setHintArrow] = useState<{ from: string; to: string } | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const movesPlayedRef = useRef<string[]>([]);
  const errorNotifiedRef = useRef(false);
  const solvedNotifiedRef = useRef(false);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  const loadPuzzle = useCallback(
    (puzzle: Puzzle, options: LoadPuzzleOptions = {}) => {
      clearTimers();
      setHintSquare(null);
      setHintArrow(null);
      setPendingPromotion(null);
      movesPlayedRef.current = [];
      errorNotifiedRef.current = false;
      solvedNotifiedRef.current = false;

      const initial = createInitialSession(puzzle, Date.now());
      if (options.instantSetup) {
        const afterSetup = applyOpponentSetup(initial);
        sessionRef.current = afterSetup;
        setSession(afterSetup);
        return;
      }

      sessionRef.current = initial;
      setSession(initial);

      scheduleTimer(() => {
        const curr = sessionRef.current;
        if (curr.puzzle?.id !== puzzle.id || curr.phase !== 'opponent_setup') {
          return;
        }
        const setupUci = puzzle.moves[0];
        if (setupUci && setupUci.length >= 4) {
          playMoveSound(
            curr.fen,
            setupUci.slice(0, 2),
            setupUci.slice(2, 4),
            setupUci[4] as PromotionPiece | undefined,
          );
        }
        const afterSetup = applyOpponentSetup(curr);
        sessionRef.current = afterSetup;
        setSession(afterSetup);
      }, SETUP_DELAY_MS);
    },
    [clearTimers, scheduleTimer],
  );

  const commitMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): PlayerMoveOutcome => {
      const current = sessionRef.current;
      if (!current.puzzle || current.phase !== 'player_turn') {
        return 'ignored';
      }

      const prevFen = current.fen;
      const result = applyPlayerMove(current, from, to, promotion);
      if (result.outcome === 'ignored' || result.outcome === 'illegal') {
        return result.outcome;
      }

      movesPlayedRef.current.push(`${from}${to}${promotion ?? ''}`);
      setHintSquare(null);
      setHintArrow(null);
      setPendingPromotion(null);
      sessionRef.current = result.state;
      setSession(result.state);

      if (result.outcome === 'wrong') {
        playSound('wrong');
        const errorInfo = {
          elapsedMs: Date.now() - current.startedAt,
          movesPlayed: [...movesPlayedRef.current],
        };
        if (!errorNotifiedRef.current) {
          errorNotifiedRef.current = true;
          callbacksRef.current.onFirstError?.(current.puzzle, {
            reason: 'failed',
            ...errorInfo,
          });
        }
        callbacksRef.current.onWrong?.(current.puzzle, errorInfo);
        return 'wrong';
      }

      if (result.outcome === 'solved') {
        playSound('correct');
        if (!solvedNotifiedRef.current) {
          solvedNotifiedRef.current = true;
          callbacksRef.current.onSolved?.(current.puzzle, {
            clean: !result.state.hadError,
            elapsedMs: Date.now() - current.startedAt,
            movesPlayed: [...movesPlayedRef.current],
          });
        }
        return 'solved';
      }

      // correct_continue -> play opponent reply after short beat
      playMoveSound(prevFen, from, to, promotion);
      const puzzleId = current.puzzle.id;
      scheduleTimer(() => {
        const latest = sessionRef.current;
        if (latest.puzzle?.id !== puzzleId || latest.phase !== 'opponent_reply') {
          return;
        }
        const replyUci = latest.puzzle.moves[latest.moveIndex];
        if (replyUci && replyUci.length >= 4) {
          playMoveSound(
            latest.fen,
            replyUci.slice(0, 2),
            replyUci.slice(2, 4),
            replyUci[4] as PromotionPiece | undefined,
          );
        }
        const afterReply = applyOpponentReply(latest);
        sessionRef.current = afterReply;
        setSession(afterReply);

        if (afterReply.phase === 'solved' && !solvedNotifiedRef.current) {
          solvedNotifiedRef.current = true;
          playSound('correct');
          callbacksRef.current.onSolved?.(latest.puzzle, {
            clean: !afterReply.hadError,
            elapsedMs: Date.now() - afterReply.startedAt,
            movesPlayed: [...movesPlayedRef.current],
          });
        }
      }, REPLY_DELAY_MS);

      return 'correct_continue';
    },
    [scheduleTimer],
  );

  const attemptMove = useCallback(
    (from: string, to: string, explicitPromotion?: PromotionPiece): boolean => {
      const current = sessionRef.current;
      if (!current.puzzle || current.phase !== 'player_turn') {
        return false;
      }

      if (!explicitPromotion && isPromotionMove(current.fen, from, to)) {
        setPendingPromotion({
          from,
          to,
          color: current.puzzle.playerColor,
        });
        return false;
      }

      const outcome = commitMove(from, to, explicitPromotion);
      return outcome === 'correct_continue' || outcome === 'solved';
    },
    [commitMove],
  );

  const submitPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pendingPromotion) {
        return;
      }
      commitMove(pendingPromotion.from, pendingPromotion.to, piece);
    },
    [commitMove, pendingPromotion],
  );

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
  }, []);

  const handleHint = useCallback(() => {
    const current = sessionRef.current;
    if (!current.puzzle || current.phase !== 'player_turn') {
      return;
    }
    const hint = requestHint(current);
    sessionRef.current = hint.state;
    setSession(hint.state);
    setHintSquare(hint.hintSquare);
    setHintArrow(hint.hintArrow);
    if (!errorNotifiedRef.current) {
      errorNotifiedRef.current = true;
      callbacksRef.current.onFirstError?.(current.puzzle, {
        reason: 'hint_used',
        elapsedMs: Date.now() - current.startedAt,
        movesPlayed: [...movesPlayedRef.current],
      });
    }
  }, []);

  const handleRetry = useCallback(() => {
    const current = sessionRef.current;
    if (!current.puzzle) {
      return;
    }
    if (current.phase === 'failed') {
      const retried = retryAfterWrong(current);
      sessionRef.current = retried;
      setSession(retried);
      setHintSquare(null);
      setHintArrow(null);
      return;
    }
    // Replay same puzzle from setup move without resetting hadError when already finished
    clearTimers();
    setHintSquare(null);
    setHintArrow(null);
    setPendingPromotion(null);
    const fresh = applyOpponentSetup(createInitialSession(current.puzzle, Date.now()));
    const withError =
      current.phase === 'solved' || current.phase === 'analyzing'
        ? { ...fresh, hadError: true }
        : fresh;
    sessionRef.current = withError;
    setSession(withError);
  }, [clearTimers]);

  const handleRevealSolution = useCallback(() => {
    const current = sessionRef.current;
    if (!current.puzzle) {
      return;
    }
    clearTimers();
    setHintSquare(null);
    setHintArrow(null);
    setPendingPromotion(null);

    if (!errorNotifiedRef.current && current.phase !== 'solved' && current.phase !== 'analyzing') {
      errorNotifiedRef.current = true;
      callbacksRef.current.onFirstError?.(current.puzzle, {
        reason: 'hint_used',
        elapsedMs: Date.now() - current.startedAt,
        movesPlayed: [...movesPlayedRef.current],
      });
    }

    let next = current;
    if (next.phase === 'failed') {
      next = retryAfterWrong(next);
    } else if (next.phase === 'opponent_setup') {
      next = applyOpponentSetup(next);
    } else if (next.phase === 'analyzing' && next.viewPly < next.historyFens.length - 1) {
      next = enterReviewPosition(next, next.historyFens.length - 1);
    }

    let guard = 0;
    while (next.puzzle && next.moveIndex < next.puzzle.moves.length && guard < 24) {
      const stepped = revealSolutionStep(next);
      if (stepped.moveIndex === next.moveIndex) {
        break;
      }
      next = stepped;
      guard += 1;
    }

    const finalState: PuzzleSessionState = {
      ...next,
      phase: 'analyzing',
      wrongMove: null,
      hadError: true,
    };
    sessionRef.current = finalState;
    setSession(finalState);
  }, [clearTimers]);

  const handleGoToPly = useCallback((ply: number) => {
    const current = sessionRef.current;
    if (!current.puzzle || current.historyFens.length === 0) {
      return;
    }
    const next = enterReviewPosition(current, ply);
    sessionRef.current = next;
    setSession(next);
  }, []);

  const handleStepBack = useCallback(() => {
    const current = sessionRef.current;
    handleGoToPly(current.viewPly - 1);
  }, [handleGoToPly]);

  const handleStepForward = useCallback(() => {
    const current = sessionRef.current;
    handleGoToPly(current.viewPly + 1);
  }, [handleGoToPly]);

  return {
    session,
    hintSquare,
    hintArrow,
    pendingPromotion,
    loadPuzzle,
    attemptMove,
    submitPromotion,
    cancelPromotion,
    handleHint,
    handleRetry,
    handleRevealSolution,
    handleStepBack,
    handleStepForward,
    handleGoToPly,
  };
}
