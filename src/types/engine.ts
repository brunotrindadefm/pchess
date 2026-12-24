export interface EngineLine {
  multipv: number;
  depth: number;
  /** Centipawn score from White's perspective, or null if forced mate. */
  scoreCp: number | null;
  /** Mate in N moves from White's perspective (+N = White mates, -N = Black mates), or null. */
  mateIn: number | null;
  /** Principal variation moves in UCI notation. */
  pv: string[];
  /** Optional principal variation in SAN notation. */
  sanPv?: string[];
}

export interface EngineEval {
  fen: string;
  depth: number;
  bestMove: string | null;
  lines: EngineLine[];
  isComplete: boolean;
}

export interface StockfishState {
  status: 'idle' | 'loading' | 'ready' | 'analyzing' | 'error';
  evaluation: EngineEval | null;
  error: string | null;
}
