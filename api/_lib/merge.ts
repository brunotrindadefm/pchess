import type { SeenDelta } from '../../src/types/auth';
import type {
  BoardTheme,
  InitialRatingOption,
  MistakeEntry,
  PlayerPreferences,
  PlayerProfile,
  RushRecords,
} from '../../src/types/profile';
import type { DbTx } from './db';

export const MAX_SYNC_BATCH_SIZE = 500;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes clock skew tolerance
export const MAX_REVIEW_HORIZON_MS = 365 * 24 * 60 * 60 * 1000; // 365 days ahead
const HEX_COLOR_PATTERN = /^#[0-9a-f]{3,8}$/i;
export const DEFAULT_DATASET_VERSION = '2026-04-v1';

const VALID_BOARD_THEMES = new Set<BoardTheme>(['clube', 'nogueira', 'ardosia']);
const VALID_INITIAL_RATINGS = new Set<InitialRatingOption>([800, 1200, 1600]);

export const DEFAULT_PREFERENCES: PlayerPreferences = {
  autoAdvance: false,
  autoAdvanceDelayMs: 900,
  boardTheme: 'clube',
  soundEnabled: true,
  showCoordinates: true,
};

export const DEFAULT_RUSH_RECORDS: RushRecords = {
  '3m': 0,
  '5m': 0,
  survival: 0,
};

export interface ProfileDbRow {
  user_id: string;
  seed: number | string;
  dataset_version: string;
  avatar_color: string;
  rating: number | string;
  rd: number | string;
  volatility: number | string;
  glicko_updated_at: number | string;
  streak: number | string;
  best_streak: number | string;
  total_solved: number | string;
  total_attempted: number | string;
  rush_records: unknown;
  daily_completed: unknown;
  bucket_cursors: unknown;
  theme_cursors: unknown;
  preferences: unknown;
  updated_at: number | string;
}

export interface SeenDbRow {
  puzzle_id: string;
  status: 'solved' | 'failed';
  updated_at: number | string;
}

export interface MistakeDbRow {
  puzzle_id: string;
  bucket_key: string;
  puzzle_rating: number | string;
  themes: unknown;
  fail_count: number | string;
  success_streak: number | string;
  box: number | string;
  mastered: boolean;
  next_review_at: number | string;
  last_failed_at: number | string;
  updated_at: number | string;
}

export interface NormalizedProfileInput {
  seed?: number;
  datasetVersion: string;
  avatarColor?: string;
  glicko: {
    rating: number;
    rd: number;
    volatility: number;
    lastUpdatedAt: number;
  };
  streak: number;
  bestStreak: number;
  totalSolved: number;
  totalAttempted: number;
  rushRecords: RushRecords;
  dailyCompleted: Record<string, 'solved' | 'failed'>;
  bucketCursors: Record<string, number>;
  themeCursors: Record<string, number>;
  preferences: PlayerPreferences;
  updatedAt: number;
}

export function isInitialRating(value: unknown): value is InitialRatingOption {
  return typeof value === 'number' && VALID_INITIAL_RATINGS.has(value as InitialRatingOption);
}

function asPlainObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function normalizeNonNegInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(Math.floor(num), fallback + MAX_FUTURE_SKEW_MS);
}

function normalizeFutureTimestamp(
  value: unknown,
  fallback: number,
  maxAheadMs: number = MAX_REVIEW_HORIZON_MS,
): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(Math.floor(num), fallback + maxAheadMs);
}

export function validateCombinedBatchSize(
  rawSeen: unknown,
  rawMistakes: unknown,
): { ok: true } | { ok: false; error: string } {
  const seenCount = Array.isArray(rawSeen) ? rawSeen.length : 0;
  const mistakesCount = Array.isArray(rawMistakes) ? rawMistakes.length : 0;
  if (seenCount + mistakesCount > MAX_SYNC_BATCH_SIZE) {
    return {
      ok: false,
      error: `Limite excedido: máximo de ${MAX_SYNC_BATCH_SIZE} itens combinados (seen + mistakes) por requisição.`,
    };
  }
  return { ok: true };
}

function normalizeCursorMap(raw: unknown): Record<string, number> {
  const obj = asPlainObject(raw);
  const result: Record<string, number> = {};
  let count = 0;
  for (const [key, val] of Object.entries(obj)) {
    if (count >= 200) break;
    if (!key || key.length > 64) continue;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) continue;
    result[key] = Math.floor(num);
    count += 1;
  }
  return result;
}

function normalizeDailyMap(raw: unknown): Record<string, 'solved' | 'failed'> {
  const obj = asPlainObject(raw);
  const result: Record<string, 'solved' | 'failed'> = {};
  let count = 0;
  for (const [key, val] of Object.entries(obj)) {
    if (count >= 1500) break;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    if (val === 'solved' || val === 'failed') {
      result[key] = val;
      count += 1;
    }
  }
  return result;
}

function normalizeRushRecords(raw: unknown): RushRecords {
  const obj = asPlainObject(raw);
  return {
    '3m': normalizeNonNegInt(obj['3m'], 0),
    '5m': normalizeNonNegInt(obj['5m'], 0),
    survival: normalizeNonNegInt(obj.survival, 0),
  };
}

function normalizePreferences(raw: unknown): PlayerPreferences {
  const obj = asPlainObject(raw);
  const boardTheme =
    typeof obj.boardTheme === 'string' && VALID_BOARD_THEMES.has(obj.boardTheme as BoardTheme)
      ? (obj.boardTheme as BoardTheme)
      : DEFAULT_PREFERENCES.boardTheme;

  const delayNum = Number(obj.autoAdvanceDelayMs);
  const autoAdvanceDelayMs = Number.isFinite(delayNum)
    ? Math.min(5000, Math.max(0, Math.round(delayNum)))
    : DEFAULT_PREFERENCES.autoAdvanceDelayMs;

  return {
    autoAdvance:
      typeof obj.autoAdvance === 'boolean' ? obj.autoAdvance : DEFAULT_PREFERENCES.autoAdvance,
    autoAdvanceDelayMs,
    boardTheme,
    soundEnabled:
      typeof obj.soundEnabled === 'boolean' ? obj.soundEnabled : DEFAULT_PREFERENCES.soundEnabled,
    showCoordinates:
      typeof obj.showCoordinates === 'boolean'
        ? obj.showCoordinates
        : DEFAULT_PREFERENCES.showCoordinates,
  };
}

function normalizeThemesArray(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 64) continue;
    out.push(trimmed);
    if (out.length >= 32) break;
  }
  return out;
}

export function validateProfileInput(
  raw: unknown,
  fallbackNow: number,
): { ok: true; profile: NormalizedProfileInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Perfil inválido.' };
  }
  const obj = raw as Record<string, unknown>;
  const glickoObj = asPlainObject(obj.glicko);

  const rating = Number(glickoObj.rating);
  if (!Number.isFinite(rating) || rating < 100 || rating > 4000) {
    return { ok: false, error: 'Rating fora do intervalo permitido (100–4000).' };
  }

  const rd = Number(glickoObj.rd);
  if (!Number.isFinite(rd) || rd < 30 || rd > 400) {
    return { ok: false, error: 'Desvio de rating (RD) fora do intervalo permitido (30–400).' };
  }

  const volatilityRaw = glickoObj.volatility === undefined ? 0.06 : Number(glickoObj.volatility);
  if (!Number.isFinite(volatilityRaw) || volatilityRaw <= 0 || volatilityRaw > 1) {
    return { ok: false, error: 'Volatilidade Glicko inválida.' };
  }

  const seedNum = Number(obj.seed);
  const seed =
    Number.isInteger(seedNum) && seedNum >= 0 && seedNum <= 0xffffffff ? seedNum : undefined;

  const datasetVersion =
    typeof obj.datasetVersion === 'string' && obj.datasetVersion.trim().length > 0
      ? obj.datasetVersion.trim().slice(0, 64)
      : DEFAULT_DATASET_VERSION;

  const rawAvatarColor =
    typeof obj.avatarColor === 'string' ? obj.avatarColor.trim() : '';
  const avatarColor = HEX_COLOR_PATTERN.test(rawAvatarColor) ? rawAvatarColor : undefined;

  const totalSolved = normalizeNonNegInt(obj.totalSolved, 0);
  const totalAttempted = Math.max(totalSolved, normalizeNonNegInt(obj.totalAttempted, 0));
  const streak = normalizeNonNegInt(obj.streak, 0);
  const bestStreak = Math.max(streak, normalizeNonNegInt(obj.bestStreak, 0));

  return {
    ok: true,
    profile: {
      seed,
      datasetVersion,
      avatarColor,
      glicko: {
        rating,
        rd,
        volatility: volatilityRaw,
        lastUpdatedAt: normalizeTimestamp(glickoObj.lastUpdatedAt, fallbackNow),
      },
      streak,
      bestStreak,
      totalSolved,
      totalAttempted,
      rushRecords: normalizeRushRecords(obj.rushRecords),
      dailyCompleted: normalizeDailyMap(obj.dailyCompleted),
      bucketCursors: normalizeCursorMap(obj.bucketCursors),
      themeCursors: normalizeCursorMap(obj.themeCursors),
      preferences: normalizePreferences(obj.preferences),
      updatedAt: normalizeTimestamp(obj.updatedAt, fallbackNow),
    },
  };
}

export function validateSeenBatch(
  raw: unknown,
  fallbackNow: number,
): { ok: true; seen: SeenDelta[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, seen: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Campo seen deve ser um array.' };
  }
  if (raw.length > MAX_SYNC_BATCH_SIZE) {
    return {
      ok: false,
      error: `Limite excedido: máximo de ${MAX_SYNC_BATCH_SIZE} itens em seen por requisição.`,
    };
  }

  const dedup = new Map<string, SeenDelta>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Item inválido em seen.' };
    }
    const obj = item as Record<string, unknown>;
    const puzzleId = typeof obj.puzzleId === 'string' ? obj.puzzleId.trim() : '';
    if (!puzzleId || puzzleId.length > 64) {
      return { ok: false, error: 'puzzleId inválido em seen.' };
    }
    if (obj.status !== 'solved' && obj.status !== 'failed') {
      return { ok: false, error: 'status inválido em seen.' };
    }
    const updatedAt = normalizeTimestamp(obj.updatedAt, fallbackNow);

    const prev = dedup.get(puzzleId);
    if (
      !prev ||
      updatedAt > prev.updatedAt ||
      (updatedAt === prev.updatedAt && obj.status === 'solved')
    ) {
      dedup.set(puzzleId, { puzzleId, status: obj.status, updatedAt });
    }
  }

  return { ok: true, seen: Array.from(dedup.values()) };
}

export function validateMistakesBatch(
  raw: unknown,
  fallbackNow: number,
): { ok: true; mistakes: MistakeEntry[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, mistakes: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Campo mistakes deve ser um array.' };
  }
  if (raw.length > MAX_SYNC_BATCH_SIZE) {
    return {
      ok: false,
      error: `Limite excedido: máximo de ${MAX_SYNC_BATCH_SIZE} itens em mistakes por requisição.`,
    };
  }

  const dedup = new Map<string, MistakeEntry>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Item inválido em mistakes.' };
    }
    const obj = item as Record<string, unknown>;
    const puzzleId = typeof obj.puzzleId === 'string' ? obj.puzzleId.trim() : '';
    if (!puzzleId || puzzleId.length > 64) {
      return { ok: false, error: 'puzzleId inválido em mistakes.' };
    }
    const bucketKey = typeof obj.bucketKey === 'string' ? obj.bucketKey.trim() : '';
    if (!bucketKey || bucketKey.length > 32) {
      return { ok: false, error: 'bucketKey inválido em mistakes.' };
    }
    const puzzleRating = Number(obj.puzzleRating);
    if (!Number.isFinite(puzzleRating) || puzzleRating < 0 || puzzleRating > 5000) {
      return { ok: false, error: 'puzzleRating inválido em mistakes.' };
    }
    const box = Number(obj.box);
    if (!Number.isInteger(box) || box < 0 || box > 4) {
      return { ok: false, error: 'box fora do intervalo permitido (0–4).' };
    }

    const failCount = Math.max(1, normalizeNonNegInt(obj.failCount, 1));
    const successStreak = normalizeNonNegInt(obj.successStreak, 0);
    const mastered = Boolean(obj.mastered);
    const nextReviewAt = normalizeFutureTimestamp(
      obj.nextReviewAt,
      fallbackNow,
      MAX_REVIEW_HORIZON_MS,
    );
    const lastFailedAt = normalizeTimestamp(obj.lastFailedAt, fallbackNow);
    const updatedAt = normalizeTimestamp(obj.updatedAt, fallbackNow);
    const themes = normalizeThemesArray(obj.themes);

    const candidate: MistakeEntry = {
      puzzleId,
      bucketKey,
      puzzleRating: Math.round(puzzleRating),
      themes,
      failCount,
      successStreak,
      box: box as 0 | 1 | 2 | 3 | 4,
      mastered,
      nextReviewAt,
      lastFailedAt,
      updatedAt,
    };

    const prev = dedup.get(puzzleId);
    if (!prev) {
      dedup.set(puzzleId, candidate);
    } else if (candidate.updatedAt >= prev.updatedAt) {
      dedup.set(puzzleId, {
        ...candidate,
        failCount: Math.max(prev.failCount, candidate.failCount),
        lastFailedAt: Math.max(prev.lastFailedAt, candidate.lastFailedAt),
      });
    } else {
      dedup.set(puzzleId, {
        ...prev,
        failCount: Math.max(prev.failCount, candidate.failCount),
        lastFailedAt: Math.max(prev.lastFailedAt, candidate.lastFailedAt),
      });
    }
  }

  return { ok: true, mistakes: Array.from(dedup.values()) };
}

function mergeCursorMaps(
  base: Record<string, number>,
  incoming: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...base };
  for (const [key, val] of Object.entries(incoming)) {
    merged[key] = Math.max(merged[key] ?? 0, val);
  }
  return merged;
}

function mergeDailyMaps(
  base: Record<string, 'solved' | 'failed'>,
  incoming: Record<string, 'solved' | 'failed'>,
): Record<string, 'solved' | 'failed'> {
  const merged: Record<string, 'solved' | 'failed'> = { ...base };
  for (const [date, status] of Object.entries(incoming)) {
    const existing = merged[date];
    if (!existing || status === 'solved') {
      merged[date] = status;
    }
  }
  return merged;
}

export function mergeProfile(
  existing: PlayerProfile,
  incoming: NormalizedProfileInput,
): PlayerProfile {
  const incomingIsNewer = incoming.updatedAt >= existing.updatedAt;
  const glicko =
    incoming.glicko.lastUpdatedAt >= existing.glicko.lastUpdatedAt
      ? incoming.glicko
      : existing.glicko;

  const rushRecords: RushRecords = {
    '3m': Math.max(existing.rushRecords['3m'], incoming.rushRecords['3m']),
    '5m': Math.max(existing.rushRecords['5m'], incoming.rushRecords['5m']),
    survival: Math.max(existing.rushRecords.survival, incoming.rushRecords.survival),
  };

  const totalSolved = Math.max(existing.totalSolved, incoming.totalSolved);
  const totalAttempted = Math.max(
    totalSolved,
    Math.max(existing.totalAttempted, incoming.totalAttempted),
  );
  const bestStreak = Math.max(existing.bestStreak, incoming.bestStreak);
  const streak = incomingIsNewer ? incoming.streak : existing.streak;

  const preferences = incomingIsNewer ? incoming.preferences : existing.preferences;
  const datasetVersion = incomingIsNewer ? incoming.datasetVersion : existing.datasetVersion;
  const updatedAt = Math.max(existing.updatedAt, incoming.updatedAt);

  return {
    id: existing.id,
    nickname: existing.nickname,
    isGuest: false,
    avatarColor: existing.avatarColor,
    seed: existing.seed,
    datasetVersion,
    createdAt: existing.createdAt,
    updatedAt,
    lastSyncedAt: existing.lastSyncedAt,
    glicko: {
      rating: glicko.rating,
      rd: glicko.rd,
      volatility: glicko.volatility,
      lastUpdatedAt: glicko.lastUpdatedAt,
    },
    streak,
    bestStreak: Math.max(bestStreak, streak),
    totalSolved,
    totalAttempted,
    rushRecords,
    dailyCompleted: mergeDailyMaps(existing.dailyCompleted, incoming.dailyCompleted),
    bucketCursors: mergeCursorMaps(existing.bucketCursors, incoming.bucketCursors),
    themeCursors: mergeCursorMaps(existing.themeCursors, incoming.themeCursors),
    preferences,
  };
}

export function profileRowToPlayerProfile(
  row: ProfileDbRow,
  user: { id: string; nickname: string; createdAt: number },
  lastSyncedAt: number,
): PlayerProfile {
  return {
    id: user.id,
    nickname: user.nickname,
    isGuest: false,
    avatarColor: row.avatar_color,
    seed: Number(row.seed),
    datasetVersion: row.dataset_version,
    createdAt: user.createdAt,
    updatedAt: Number(row.updated_at),
    lastSyncedAt,
    glicko: {
      rating: Number(row.rating),
      rd: Number(row.rd),
      volatility: Number(row.volatility),
      lastUpdatedAt: Number(row.glicko_updated_at),
    },
    streak: Number(row.streak),
    bestStreak: Number(row.best_streak),
    totalSolved: Number(row.total_solved),
    totalAttempted: Number(row.total_attempted),
    rushRecords: normalizeRushRecords(row.rush_records),
    dailyCompleted: normalizeDailyMap(row.daily_completed),
    bucketCursors: normalizeCursorMap(row.bucket_cursors),
    themeCursors: normalizeCursorMap(row.theme_cursors),
    preferences: normalizePreferences(row.preferences),
  };
}

export function seenRowToDelta(row: SeenDbRow): SeenDelta {
  return {
    puzzleId: row.puzzle_id,
    status: row.status === 'solved' ? 'solved' : 'failed',
    updatedAt: Number(row.updated_at),
  };
}

export function mistakeRowToEntry(row: MistakeDbRow): MistakeEntry {
  return {
    puzzleId: row.puzzle_id,
    bucketKey: row.bucket_key,
    puzzleRating: Number(row.puzzle_rating),
    themes: normalizeThemesArray(row.themes),
    failCount: Number(row.fail_count),
    successStreak: Number(row.success_streak),
    box: Number(row.box) as 0 | 1 | 2 | 3 | 4,
    mastered: Boolean(row.mastered),
    nextReviewAt: Number(row.next_review_at),
    lastFailedAt: Number(row.last_failed_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function saveProfile(tx: DbTx, profile: PlayerProfile): Promise<void> {
  await tx.query(
    `INSERT INTO profiles (
      user_id, seed, dataset_version, avatar_color,
      rating, rd, volatility, glicko_updated_at,
      streak, best_streak, total_solved, total_attempted,
      rush_records, daily_completed, bucket_cursors, theme_cursors,
      preferences, updated_at
    ) VALUES (
      $1, $2, $3, $4,
      $5, $6, $7, $8,
      $9, $10, $11, $12,
      $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb,
      $17::jsonb, $18
    )
    ON CONFLICT (user_id) DO UPDATE SET
      dataset_version = EXCLUDED.dataset_version,
      avatar_color = EXCLUDED.avatar_color,
      rating = EXCLUDED.rating,
      rd = EXCLUDED.rd,
      volatility = EXCLUDED.volatility,
      glicko_updated_at = EXCLUDED.glicko_updated_at,
      streak = EXCLUDED.streak,
      best_streak = EXCLUDED.best_streak,
      total_solved = EXCLUDED.total_solved,
      total_attempted = EXCLUDED.total_attempted,
      rush_records = EXCLUDED.rush_records,
      daily_completed = EXCLUDED.daily_completed,
      bucket_cursors = EXCLUDED.bucket_cursors,
      theme_cursors = EXCLUDED.theme_cursors,
      preferences = EXCLUDED.preferences,
      updated_at = EXCLUDED.updated_at`,
    [
      profile.id,
      profile.seed,
      profile.datasetVersion,
      profile.avatarColor,
      profile.glicko.rating,
      profile.glicko.rd,
      profile.glicko.volatility,
      profile.glicko.lastUpdatedAt,
      profile.streak,
      profile.bestStreak,
      profile.totalSolved,
      profile.totalAttempted,
      JSON.stringify(profile.rushRecords),
      JSON.stringify(profile.dailyCompleted),
      JSON.stringify(profile.bucketCursors),
      JSON.stringify(profile.themeCursors),
      JSON.stringify(profile.preferences),
      profile.updatedAt,
    ],
  );
}

export async function batchUpsertSeen(
  tx: DbTx,
  userId: string,
  seen: SeenDelta[],
  serverNow: number,
): Promise<void> {
  if (seen.length === 0) return;

  const puzzleIds = seen.map((s) => s.puzzleId);
  const statuses = seen.map((s) => s.status);
  const updatedAts = seen.map((s) => s.updatedAt);

  await tx.query(
    `INSERT INTO seen_puzzles (user_id, puzzle_id, status, updated_at, server_updated_at)
     SELECT $1, puzzle_id, status, updated_at, $5
     FROM UNNEST($2::text[], $3::text[], $4::bigint[]) AS t(puzzle_id, status, updated_at)
     ON CONFLICT (user_id, puzzle_id) DO UPDATE SET
       status = CASE
         WHEN EXCLUDED.updated_at > seen_puzzles.updated_at THEN EXCLUDED.status
         WHEN EXCLUDED.updated_at = seen_puzzles.updated_at AND EXCLUDED.status = 'solved' THEN 'solved'
         ELSE seen_puzzles.status
       END,
       updated_at = GREATEST(seen_puzzles.updated_at, EXCLUDED.updated_at),
       server_updated_at = CASE
         WHEN EXCLUDED.updated_at > seen_puzzles.updated_at
           OR (
             EXCLUDED.updated_at = seen_puzzles.updated_at
             AND EXCLUDED.status = 'solved'
             AND seen_puzzles.status <> 'solved'
           )
         THEN $5
         ELSE seen_puzzles.server_updated_at
       END`,
    [userId, puzzleIds, statuses, updatedAts, serverNow],
  );
}

export async function batchUpsertMistakes(
  tx: DbTx,
  userId: string,
  mistakes: MistakeEntry[],
  serverNow: number,
): Promise<void> {
  if (mistakes.length === 0) return;

  const puzzleIds = mistakes.map((m) => m.puzzleId);
  const bucketKeys = mistakes.map((m) => m.bucketKey);
  const puzzleRatings = mistakes.map((m) => m.puzzleRating);
  const themesJson = mistakes.map((m) => JSON.stringify(m.themes));
  const failCounts = mistakes.map((m) => m.failCount);
  const successStreaks = mistakes.map((m) => m.successStreak);
  const boxes = mistakes.map((m) => m.box);
  const masteredFlags = mistakes.map((m) => Boolean(m.mastered));
  const nextReviewAts = mistakes.map((m) => m.nextReviewAt);
  const lastFailedAts = mistakes.map((m) => m.lastFailedAt);
  const updatedAts = mistakes.map((m) => m.updatedAt);

  await tx.query(
    `INSERT INTO mistake_queue (
       user_id, puzzle_id, bucket_key, puzzle_rating, themes,
       fail_count, success_streak, box, mastered,
       next_review_at, last_failed_at, updated_at, server_updated_at
     )
     SELECT
       $1, puzzle_id, bucket_key, puzzle_rating, themes,
       fail_count, success_streak, box, mastered,
       next_review_at, last_failed_at, updated_at, $13
     FROM UNNEST(
       $2::text[], $3::text[], $4::int[], $5::jsonb[],
       $6::int[], $7::int[], $8::smallint[], $9::boolean[],
       $10::bigint[], $11::bigint[], $12::bigint[]
     ) AS t(
       puzzle_id, bucket_key, puzzle_rating, themes,
       fail_count, success_streak, box, mastered,
       next_review_at, last_failed_at, updated_at
     )
     ON CONFLICT (user_id, puzzle_id) DO UPDATE SET
       bucket_key        = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.bucket_key ELSE mistake_queue.bucket_key END,
       puzzle_rating     = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.puzzle_rating ELSE mistake_queue.puzzle_rating END,
       themes            = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.themes ELSE mistake_queue.themes END,
       fail_count        = GREATEST(mistake_queue.fail_count, EXCLUDED.fail_count),
       success_streak    = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.success_streak ELSE mistake_queue.success_streak END,
       box               = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.box ELSE mistake_queue.box END,
       mastered          = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.mastered ELSE mistake_queue.mastered END,
       next_review_at    = CASE WHEN EXCLUDED.updated_at >= mistake_queue.updated_at THEN EXCLUDED.next_review_at ELSE mistake_queue.next_review_at END,
       last_failed_at    = GREATEST(mistake_queue.last_failed_at, EXCLUDED.last_failed_at),
       updated_at        = GREATEST(mistake_queue.updated_at, EXCLUDED.updated_at),
       server_updated_at = CASE
         WHEN EXCLUDED.updated_at >= mistake_queue.updated_at
           OR EXCLUDED.fail_count > mistake_queue.fail_count
           OR EXCLUDED.last_failed_at > mistake_queue.last_failed_at
         THEN $13
         ELSE mistake_queue.server_updated_at
       END`,
    [
      userId,
      puzzleIds,
      bucketKeys,
      puzzleRatings,
      themesJson,
      failCounts,
      successStreaks,
      boxes,
      masteredFlags,
      nextReviewAts,
      lastFailedAts,
      updatedAts,
      serverNow,
    ],
  );
}
