export type Side = 'w' | 'b';

export type PuzzleMode = 'ranked' | 'rush' | 'theme' | 'daily' | 'review';

/**
 * Compact positional tuple stored in static JSON shards.
 * [id, fenBeforeOpponentMove, uciMovesSpaceSeparated, rating, rd, themeIds, gameRef]
 */
export type CompactPuzzleRow = [
  id: string,
  fen: string,
  moves: string,
  rating: number,
  rd: number,
  themeIds: number[],
  gameRef: string,
];

export interface Puzzle {
  id: string;
  /** FEN position BEFORE moves[0] (the opponent's setup move). */
  fen: string;
  /** UCI moves: [opp0, player1, opp2, player3, ...] */
  moves: string[];
  rating: number;
  rd: number;
  /** Decoded Lichess theme slugs mapped via manifest.themes */
  themes: string[];
  /** Full Lichess game reference URL ("https://lichess.org/" + gameRef) */
  gameUrl: string;
  /** Color to move for the player (opposite of initial FEN side to move). */
  playerColor: Side;
}

export interface BucketMeta {
  min: number;
  max: number;
  count: number;
  bytes: number;
  sha8: string;
}

export interface ThemeShardMeta {
  count: number;
  minRating: number;
  maxRating: number;
  bytes: number;
  sha8?: string;
}

export interface DatasetManifest {
  version: string;
  generatedAt: string;
  totalPuzzles: number;
  /** Ordered list of all 73 official Lichess theme slugs (index 0..72). */
  themes: string[];
  buckets: Record<string, BucketMeta>;
  themeShards: Record<string, ThemeShardMeta>;
  daily: {
    epochDate: string;
    count: number;
    bytes: number;
    sha8?: string;
  };
}

export interface BucketShard {
  v: string;
  bucket: string;
  rows: CompactPuzzleRow[];
}

export interface ThemeShard {
  v: string;
  theme: string;
  rows: CompactPuzzleRow[];
}

export interface DailyShard {
  v: string;
  epochDate: string;
  rows: CompactPuzzleRow[];
}

export type ThemeCategoryId =
  | 'tactics'
  | 'mates'
  | 'phases'
  | 'endgames'
  | 'goals'
  | 'special'
  | 'lengthOrigin';

export interface ThemeCatalogEntry {
  slug: string;
  category: ThemeCategoryId;
  namePt: string;
  descriptionPt: string;
}
