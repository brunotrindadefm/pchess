import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseUciMove } from '@/engine/uci-parser';
import type { StockfishClient } from '@/engine/stockfish-client';
import type { StockfishState } from '@/types';

const DEFAULT_ANALYSIS_DEPTH = 14;
const DEFAULT_ANALYSIS_MOVETIME_MS = 1500;
const DEFAULT_MULTI_PV = 2;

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
 * Never spawns the Web Worker or loads the engine client until the user explicitly activates analysis.
 * Tracks `activePuzzleId` state so switching between two finished puzzles immediately deactivates
 * analysis at render time without triggering a stray search.
 */
export function useStockfishAnalysis({
  fen,
  enabled,
  puzzleId = null,
  client: injectedClient,
}: UseStockfishAnalysisOptions): UseStockfishAnalysisResult {
  const [activePuzzleId, setActivePuzzleId] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [state, setState] = useState<StockfishState>(INITIAL_STATE);

  const clientRef = useRef<StockfishClient | null>(injectedClient ?? null);
  const ownsClientRef = useRef<boolean>(!injectedClient);
  const lastAnalyzedPuzzleIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const isActive = enabled && Boolean(puzzleId) && activePuzzleId === puzzleId;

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

  const getOrCreateClient = useCallback(async (): Promise<StockfishClient> => {
    if (!clientRef.current) {
      const { StockfishClient: ClientCtor } = await import('@/engine/stockfish-client');
      if (!clientRef.current) {
        clientRef.current = new ClientCtor({ multipv: DEFAULT_MULTI_PV });
        ownsClientRef.current = true;
      }
    }
    return clientRef.current;
  }, []);

  const stop = useCallback(() => {
    clientRef.current?.stop();
    setActivePuzzleId(null);
    setState(INITIAL_STATE);
  }, []);

  const start = useCallback(() => {
    if (!enabled || !fen || !puzzleId) {
      return;
    }
    setActivePuzzleId(puzzleId);
  }, [enabled, fen, puzzleId]);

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
    if (!enabled || !fen || !puzzleId) {
      return;
    }
    setActivePuzzleId(puzzleId);
    setRetryCount((c) => c + 1);
  }, [enabled, fen, puzzleId]);

  // Trigger / re-trigger analysis whenever active and displayed FEN changes.
  useEffect(() => {
    if (!isActive || !fen || !puzzleId) {
      clientRef.current?.stop();
      return;
    }

    let cancelled = false;
    const newGame = lastAnalyzedPuzzleIdRef.current !== puzzleId;
    lastAnalyzedPuzzleIdRef.current = puzzleId;

    setState((prev) => ({
      status: prev.status === 'idle' || prev.status === 'error' ? 'loading' : 'analyzing',
      evaluation: null,
      error: null,
    }));

    void (async () => {
      try {
        const client = await getOrCreateClient();
        if (cancelled || !mountedRef.current) {
          return;
        }
        await client.analyze(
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
        );
      } catch {
        // Error already reported through callback.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fen, getOrCreateClient, isActive, puzzleId, retryCount]);

  const displayedState = isActive ? state : INITIAL_STATE;

  const engineArrow = useMemo<{ from: string; to: string } | null>(() => {
    if (!isActive || !displayedState.evaluation || displayedState.evaluation.fen !== fen) {
      return null;
    }
    const candidate = displayedState.evaluation.lines[0]?.pv[0] ?? displayedState.evaluation.bestMove;
    const parsed = parseUciMove(candidate);
    return parsed ? { from: parsed.from, to: parsed.to } : null;
  }, [displayedState.evaluation, fen, isActive]);

  return {
    ...displayedState,
    isActive,
    start,
    stop,
    toggle,
    retry,
    engineArrow,
  };
}
