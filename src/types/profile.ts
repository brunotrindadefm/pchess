import type { CompactPuzzleRow } from './puzzle';

export type BoardTheme = 'clube' | 'nogueira' | 'ardosia';

export type InitialRatingOption = 800 | 1200 | 1600;

export const NICKNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
export const PASSWORD_MIN_LENGTH = 4;
export const PASSWORD_MAX_LENGTH = 128;

export interface GlickoRating {
  /** Player rating (clamped to minimum 400). */
  rating: number;
  /** Rating deviation (clamped to [45, 350]). */
  rd: number;
  /** Rating volatility (default 0.06). */
  volatility: number;
  /** Last rating update timestamp in epoch ms. */
  lastUpdatedAt: number;
}

export interface RushRecords {
  '3m': number;
  '5m': number;
  survival: number;
}

export interface PlayerPreferences {
  autoAdvance: boolean;
  autoAdvanceDelayMs: number;
  boardTheme: BoardTheme;
  soundEnabled: boolean;
  showCoordinates: boolean;
}

export interface MistakeEntry {
  puzzleId: string;
  bucketKey: string;
  puzzleRating: number;
  themes: string[];
  failCount: number;
  successStreak: number;
  box: 0 | 1 | 2 | 3 | 4;
  nextReviewAt: number;
  lastFailedAt: number;
  updatedAt: number;
  mastered?: boolean;
  cachedRow?: CompactPuzzleRow;
}

export interface PlayerProfile {
  id: string;
  nickname: string;
  isGuest: boolean;
  avatarColor: string;
  /** Immutable uint32 seed used for deterministic bijective anti-repetition. */
  seed: number;
  datasetVersion: string;
  createdAt: number;
  updatedAt: number;
  /** Last successful cloud sync watermark in epoch ms (0 if never synced). */
  lastSyncedAt: number;
  glicko: GlickoRating;
  streak: number;
  bestStreak: number;
  totalSolved: number;
  totalAttempted: number;
  rushRecords: RushRecords;
  /** Map of local date "YYYY-MM-DD" to completion status. */
  dailyCompleted: Record<string, 'solved' | 'failed'>;
  bucketCursors: Record<string, number>;
  themeCursors: Record<string, number>;
  preferences: PlayerPreferences;
}

export interface SeenPuzzleRecord {
  profileId: string;
  puzzleId: string;
  status: 'solved' | 'failed';
  updatedAt: number;
}
