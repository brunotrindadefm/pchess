import type { CompactPuzzleRow, Puzzle, Side } from '@/types';

const LICHESS_BASE_URL = 'https://lichess.org/';

/**
 * Returns the side to move for the player, which is the opposite of the active
 * turn in the raw puzzle FEN (because moves[0] is the opponent's setup move).
 */
function resolvePlayerColor(fen: string): Side {
  const fields = fen.trim().split(/\s+/);
  const fenTurn = fields[1];
  return fenTurn === 'w' ? 'b' : 'w';
}

/**
 * Hydrates a compact positional shard tuple into a typed Puzzle object.
 */
export function hydratePuzzle(
  row: CompactPuzzleRow,
  manifestThemes: readonly string[],
): Puzzle {
  const [id, fen, movesRaw, rating, rd, themeIds, gameRef] = row;
  const moves = movesRaw
    .trim()
    .split(/\s+/)
    .filter((m) => m.length > 0);
  const themes: string[] = [];
  for (const themeId of themeIds) {
    const slug = manifestThemes[themeId];
    if (slug !== undefined) {
      themes.push(slug);
    }
  }

  return {
    id,
    fen,
    moves,
    rating,
    rd,
    themes,
    gameUrl: gameRef.startsWith('http') ? gameRef : `${LICHESS_BASE_URL}${gameRef}`,
    playerColor: resolvePlayerColor(fen),
  };
}

/**
 * Maps a numeric rating to its canonical 100-point shard bucket key (r_400..r_2800).
 */
export function ratingToBucketKey(rating: number): string {
  const floored = Math.floor(rating / 100) * 100;
  const clamped = Math.min(2800, Math.max(400, floored));
  return `r_${clamped}`;
}
