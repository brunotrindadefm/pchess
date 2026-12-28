import { Chess } from 'chess.js';

export type UciScoreBound = 'exact' | 'lowerbound' | 'upperbound';

export interface ParsedInfoLine {
  depth: number;
  multipv: number;
  /** Centipawn score normalized to White's perspective, or null if mate. */
  scoreCp: number | null;
  /** Mate in N moves normalized to White's perspective (+N White mates, -N Black mates), or null. */
  mateIn: number | null;
  bound: UciScoreBound;
  pv: string[];
}

export interface ParsedBestMove {
  bestMove: string | null;
  ponder: string | null;
}

export interface EvalScoreInput {
  scoreCp: number | null;
  mateIn: number | null;
}

export interface ParsedUciMove {
  from: string;
  to: string;
  promotion?: 'q' | 'r' | 'b' | 'n';
}

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const BESTMOVE_RE = /^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/;

/**
 * Extracts the side to move ('w' | 'b') from a FEN string.
 * Falls back to 'w' when the FEN is missing or malformed.
 */
export function getFenTurn(fen: string): 'w' | 'b' {
  if (!fen) {
    return 'w';
  }
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

/**
 * Parses a UCI move string (e.g. "e2e4", "e7e8q") into coordinates.
 * Returns null for invalid or sentinel values such as "(none)" or "0000".
 */
export function parseUciMove(uci: string | null | undefined): ParsedUciMove | null {
  if (!uci || !UCI_MOVE_RE.test(uci)) {
    return null;
  }
  const move: ParsedUciMove = {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
  };
  if (uci.length === 5) {
    move.promotion = uci[4] as 'q' | 'r' | 'b' | 'n';
  }
  return move;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function invertBound(bound: UciScoreBound): UciScoreBound {
  if (bound === 'lowerbound') {
    return 'upperbound';
  }
  if (bound === 'upperbound') {
    return 'lowerbound';
  }
  return 'exact';
}

/**
 * Parses a Stockfish UCI `info` line and normalizes scores to White's perspective.
 * Returns null for non-search info lines (e.g. `info string ...`) or lines missing depth/score.
 */
export function parseUciInfoLine(
  line: string,
  fenTurn: 'w' | 'b' = 'w',
): ParsedInfoLine | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('info ')) {
    return null;
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens[1] === 'string') {
    return null;
  }

  let depth: number | null = null;
  let multipv = 1;
  let scoreCp: number | null = null;
  let mateIn: number | null = null;
  let bound: UciScoreBound = 'exact';
  const pv: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i];

    if (token === 'depth' && i + 1 < tokens.length) {
      const parsed = Number.parseInt(tokens[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        depth = parsed;
      }
      i += 1;
      continue;
    }

    if (token === 'multipv' && i + 1 < tokens.length) {
      const parsed = Number.parseInt(tokens[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 1) {
        multipv = parsed;
      }
      i += 1;
      continue;
    }

    if (token === 'score' && i + 2 < tokens.length) {
      const scoreType = tokens[i + 1];
      const rawValue = Number.parseInt(tokens[i + 2], 10);
      if (!Number.isFinite(rawValue)) {
        return null;
      }

      if (scoreType === 'cp') {
        scoreCp = rawValue;
        mateIn = null;
      } else if (scoreType === 'mate') {
        mateIn = rawValue;
        scoreCp = null;
      } else {
        return null;
      }

      i += 2;
      if (i + 1 < tokens.length) {
        const maybeBound = tokens[i + 1];
        if (maybeBound === 'lowerbound' || maybeBound === 'upperbound') {
          bound = maybeBound;
          i += 1;
        }
      }
      continue;
    }

    if (token === 'pv') {
      for (let j = i + 1; j < tokens.length; j++) {
        const moveToken = tokens[j];
        if (UCI_MOVE_RE.test(moveToken)) {
          pv.push(moveToken);
        } else {
          break;
        }
      }
      break;
    }
  }

  if (depth === null || (scoreCp === null && mateIn === null)) {
    return null;
  }

  const sign = fenTurn === 'b' ? -1 : 1;

  return {
    depth,
    multipv,
    scoreCp: scoreCp !== null ? normalizeZero(scoreCp * sign) : null,
    mateIn: mateIn !== null ? normalizeZero(mateIn * sign) : null,
    bound: fenTurn === 'b' ? invertBound(bound) : bound,
    pv,
  };
}

/**
 * Parses a UCI `bestmove` line.
 * Returns null if the line is not a valid `bestmove` response.
 */
export function parseUciBestMoveLine(line: string): ParsedBestMove | null {
  const match = BESTMOVE_RE.exec(line.trim());
  if (!match) {
    return null;
  }
  const rawMove = match[1];
  const rawPonder = match[2];

  return {
    bestMove: parseUciMove(rawMove) ? rawMove : null,
    ponder: rawPonder && parseUciMove(rawPonder) ? rawPonder : null,
  };
}

/**
 * Formats an engine evaluation (already normalized to White's perspective)
 * into a concise badge string: "+1.4", "-0.8", "0.0", "M3", "-M2".
 */
export function formatEvalLabel(score: EvalScoreInput): string {
  if (score.mateIn !== null) {
    if (score.mateIn === 0) {
      return 'M0';
    }
    return score.mateIn > 0 ? `M${score.mateIn}` : `-M${Math.abs(score.mateIn)}`;
  }

  if (score.scoreCp !== null) {
    const pawns = score.scoreCp / 100;
    if (Math.abs(pawns) < 0.05) {
      return '0.0';
    }
    return pawns > 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1);
  }

  return '0.0';
}

/**
 * Converts a White-perspective evaluation to a visual bar fill percentage.
 * Forced mates map to 100 (White winning) or 0 (Black winning).
 * Centipawn scores use a smooth tanh curve clamped to [5, 95].
 */
export function scoreToWhitePercent(score: EvalScoreInput): number {
  if (score.mateIn !== null) {
    if (score.mateIn > 0) {
      return 100;
    }
    if (score.mateIn < 0) {
      return 0;
    }
    return 50;
  }

  if (score.scoreCp !== null) {
    const raw = 50 + 45 * Math.tanh(score.scoreCp / 400);
    return Math.min(95, Math.max(5, Math.round(raw * 10) / 10));
  }

  return 50;
}

/**
 * Converts a sequence of UCI moves from `fen` into a readable numbered SAN line
 * (e.g. "1... Nf6 2. Qh5"). Safely stops on invalid moves and never throws.
 */
export function uciPvToSan(fen: string, uciMoves: string[], maxPlies = 6): string {
  if (!fen || !uciMoves.length || maxPlies <= 0) {
    return '';
  }

  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return '';
  }

  const parts: string[] = [];
  const limit = Math.min(uciMoves.length, maxPlies);

  for (let i = 0; i < limit; i++) {
    const parsed = parseUciMove(uciMoves[i]);
    if (!parsed) {
      break;
    }

    const turnBefore = chess.turn();
    const moveNum = chess.moveNumber();

    try {
      const moved = chess.move(parsed);
      if (!moved) {
        break;
      }

      if (turnBefore === 'w') {
        parts.push(`${moveNum}. ${moved.san}`);
      } else if (i === 0) {
        parts.push(`${moveNum}... ${moved.san}`);
      } else {
        parts.push(moved.san);
      }
    } catch {
      break;
    }
  }

  return parts.join(' ');
}

/**
 * Converts a sequence of UCI moves into an array of SAN tokens without move numbers.
 * Safely stops on invalid moves and never throws.
 */
export function uciPvToSanMoves(fen: string, uciMoves: string[], maxPlies = 6): string[] {
  if (!fen || !uciMoves.length || maxPlies <= 0) {
    return [];
  }

  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }

  const sanMoves: string[] = [];
  const limit = Math.min(uciMoves.length, maxPlies);

  for (let i = 0; i < limit; i++) {
    const parsed = parseUciMove(uciMoves[i]);
    if (!parsed) {
      break;
    }

    try {
      const moved = chess.move(parsed);
      if (!moved) {
        break;
      }
      sanMoves.push(moved.san);
    } catch {
      break;
    }
  }

  return sanMoves;
}
