import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ANALYSIS_DEPTH,
  DEFAULT_ANALYSIS_MOVETIME_MS,
  DEFAULT_MULTI_PV,
  parseUciMove,
  StockfishClient,
} from '@/engine';
import type { StockfishState } from '@/types';

export interface UseStockfishAnalysisOptions {
  /** Currently displayed FEN (follows `viewPly` when stepping moves). */
  fen: string;
  /** Anti-spoiler gate: must only be true when the puzzle is finished. */
  enabled: boolean;
  /** Active puzzle identifier; resets analysis when changed. */
  puzzleId?: string | null;
  /** Optional injected client (for testing). */
  client?: StockfishClient;
}

export interface UseStockfishAnalysisResult extends StockfishState {
  isActive: boolean;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  retry: () => void;
  engineArrow: { from: string; to: string } | null;
}

const INITIAL_STATE: StockfishState = {
  status: 'idle',
  evaluation: null,
  error: null,
};

/**
 * Manages lazy-loaded post-puzzle Stockfish 19 WASM analysis.
 * Never spawns the Web Worker until the user explicitly activates analysis.
 * Automatically stops and clears results whenever the puzzle changes or leaves
 * the finished state so puzzle answers can never leak.
 */
export function useStockfishAnalysis({
  fen,
  enabled,
  puzzleId = null,
  client: injectedClient,
}: UseStockfishAnalysisOptions): UseStockfishAnalysisResult {
  const [isActive, setIsActive] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [state, setState] = useState<StockfishState>(INITIAL_STATE);

  const clientRef = useRef<StockfishClient | null>(injectedClient ?? null);
  const ownsClientRef = useRef<boolean>(!injectedClient);
  const lastPuzzleIdRef = useRef<string | null>(puzzleId);
  const needsNewGameRef = useRef<boolean>(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (ownsClientRef.current && clientRef.current) {
        clientRef.current.dispose();
        clientRef.current = null;
      } else {
        clientRef.current?.stop();
      }
    };
  }, []);

  const getOrCreateClient = useCallback((): StockfishClient => {
    if (!clientRef.current) {
      clientRef.current = new StockfishClient({ multipv: DEFAULT_MULTI_PV });
      ownsClientRef.current = true;
    }
    return clientRef.current;
  }, []);

  const stop = useCallback(() => {
    clientRef.current?.stop();
    setIsActive(false);
    setState(INITIAL_STATE);
  }, []);

  const start = useCallback(() => {
    if (!enabled || !fen) {
      return;
    }
    setIsActive(true);
  }, [enabled, fen]);

  const toggle = useCallback(() => {
    if (!enabled) {
      return;
    }
    if (isActive) {
      stop();
    } else {
      start();
    }
  }, [enabled, isActive, start, stop]);

  const retry = useCallback(() => {
    if (!enabled || !fen) {
      return;
    }
    setIsActive(true);
    setRetryCount((c) => c + 1);
  }, [enabled, fen]);

  // Anti-spoiler: whenever analysis is disabled or puzzle changes, stop and hide immediately.
  useEffect(() => {
    const puzzleChanged = lastPuzzleIdRef.current !== puzzleId;
    if (!enabled || puzzleChanged) {
      if (puzzleChanged) {
        needsNewGameRef.current = true;
      }
      lastPuzzleIdRef.current = puzzleId;
      clientRef.current?.stop();
      setIsActive(false);
      setState(INITIAL_STATE);
    }
  }, [enabled, puzzleId]);

  // Trigger / re-trigger analysis whenever active and displayed FEN changes.
  useEffect(() => {
    if (!isActive || !enabled || !fen) {
      return;
    }

    const client = getOrCreateClient();
    let cancelled = false;
    const newGame = needsNewGameRef.current;
    needsNewGameRef.current = false;

    setState((prev) => ({
      status: prev.status === 'idle' || prev.status === 'error' ? 'loading' : 'analyzing',
      evaluation: null,
      error: null,
    }));

    void client
      .analyze(
        fen,
        {
          depth: DEFAULT_ANALYSIS_DEPTH,
          movetime: DEFAULT_ANALYSIS_MOVETIME_MS,
          multipv: DEFAULT_MULTI_PV,
          newGame,
        },
        (evaluation) => {
          if (cancelled || !mountedRef.current) {
            return;
          }
          setState({
            status: evaluation.isComplete ? 'ready' : 'analyzing',
            evaluation,
            error: null,
          });
        },
        (message) => {
          if (cancelled || !mountedRef.current) {
            return;
          }
          setState({
            status: 'error',
            evaluation: null,
            error: message,
          });
        },
      )
      .catch(() => {
        // Error already reported through callback.
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, fen, getOrCreateClient, isActive, retryCount]);

  const engineArrow = useMemo<{ from: string; to: string } | null>(() => {
    if (!isActive || !enabled || !state.evaluation || state.evaluation.fen !== fen) {
      return null;
    }
    const candidate = state.evaluation.lines[0]?.pv[0] ?? state.evaluation.bestMove;
    const parsed = parseUciMove(candidate);
    return parsed ? { from: parsed.from, to: parsed.to } : null;
  }, [enabled, fen, isActive, state.evaluation]);

  return {
    ...state,
    isActive,
    start,
    stop,
    toggle,
    retry,
    engineArrow,
  };
}
