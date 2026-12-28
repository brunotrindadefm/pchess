import { createInitialGlicko } from '@/core/glicko2';
import type {
  GuestMigrationBundle,
  MistakeEntry,
  PlayerProfile,
  PuzzleAttempt,
  SeenDelta,
  SeenPuzzleRecord,
  SyncPullResponse,
} from '@/types';
import {
  deleteProfileScopedData,
  getLocalStorageSafe,
  getProfileRecord,
  listAttemptRecords,
  listMistakeDeltasSince,
  listMistakeRecords,
  listSeenDeltasSince,
  listSeenRecords,
  putAttemptRecord,
  putMistakeRecord,
  putMistakeRecordsBulk,
  putProfileRecord,
  putSeenRecord,
  putSeenRecordsBulk,
} from './db';

export const ACTIVE_PROFILE_KEY = 'pchess:activeProfileId';

const AVATAR_COLORS = [
  '#81b64c',
  '#26784d',
  '#e5a00d',
  '#5c8ab5',
  '#b56e5c',
  '#8c72b5',
];

function generateRandomSeed(): number {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] >>> 0;
    }
  } catch {
    // Fall back to Math.random below.
  }
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}

function generateUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall back to manual UUID v4 generation.
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getActiveProfileId(): string | null {
  const ls = getLocalStorageSafe();
  if (!ls) {
    return null;
  }
  try {
    return ls.getItem(ACTIVE_PROFILE_KEY);
  } catch {
    return null;
  }
}

export function setActiveProfileId(id: string | null): void {
  const ls = getLocalStorageSafe();
  if (!ls) {
    return;
  }
  try {
    if (id === null) {
      ls.removeItem(ACTIVE_PROFILE_KEY);
    } else {
      ls.setItem(ACTIVE_PROFILE_KEY, id);
    }
  } catch {
    // Ignore write failures in private browsing.
  }
}

/**
 * Builds a clean local-only guest profile with zero network dependency.
 */
export function createGuestProfile(
  datasetVersion: string = '',
  now: number = Date.now(),
): PlayerProfile {
  const seed = generateRandomSeed();
  const avatarColor = AVATAR_COLORS[seed % AVATAR_COLORS.length];

  return {
    id: generateUuid(),
    nickname: 'Visitante',
    isGuest: true,
    avatarColor,
    seed,
    datasetVersion,
    createdAt: now,
    updatedAt: now,
    lastSyncedAt: 0,
    glicko: createInitialGlicko(1200, now),
    streak: 0,
    bestStreak: 0,
    totalSolved: 0,
    totalAttempted: 0,
    rushRecords: {
      '3m': 0,
      '5m': 0,
      survival: 0,
    },
    dailyCompleted: {},
    bucketCursors: {},
    themeCursors: {},
    preferences: {
      autoAdvance: false,
      autoAdvanceDelayMs: 900,
      boardTheme: 'clube',
      soundEnabled: true,
      showCoordinates: true,
    },
  };
}

/**
 * Loads the active profile referenced in localStorage, or creates and persists
 * a clean guest profile when none exists yet.
 */
export async function getOrCreateActiveProfile(
  datasetVersion: string = '',
): Promise<PlayerProfile> {
  const activeId = getActiveProfileId();
  if (activeId) {
    const existing = await getProfileRecord(activeId);
    if (existing) {
      if (datasetVersion && !existing.datasetVersion) {
        const updated = { ...existing, datasetVersion };
        await putProfileRecord(updated);
        return updated;
      }
      return existing;
    }
  }

  const guest = createGuestProfile(datasetVersion);
  await putProfileRecord(guest);
  setActiveProfileId(guest.id);
  return guest;
}

/**
 * Persists a profile snapshot to local storage. Updates `updatedAt` by default.
 */
export async function saveProfile(
  profile: PlayerProfile,
  touchUpdatedAt: boolean = true,
): Promise<PlayerProfile> {
  const next: PlayerProfile = touchUpdatedAt
    ? { ...profile, updatedAt: Date.now() }
    : profile;
  await putProfileRecord(next);
  setActiveProfileId(next.id);
  return next;
}

/**
 * Marks a puzzle as seen (solved or failed) with an updatedAt timestamp for delta sync.
 */
export async function markPuzzleSeen(
  profileId: string,
  puzzleId: string,
  status: 'solved' | 'failed',
  updatedAt: number = Date.now(),
): Promise<SeenPuzzleRecord> {
  const record: SeenPuzzleRecord = {
    profileId,
    puzzleId,
    status,
    updatedAt,
  };
  await putSeenRecord(record);
  return record;
}

/**
 * Loads all seen puzzle IDs for a profile into an in-memory Set<string>.
 */
export async function loadSeenSet(profileId: string): Promise<Set<string>> {
  const records = await listSeenRecords(profileId);
  const set = new Set<string>();
  for (const record of records) {
    set.add(record.puzzleId);
  }
  return set;
}

/**
 * Inserts or updates a Leitner SRS mistake entry for a profile.
 */
export async function upsertMistake(
  profileId: string,
  entry: MistakeEntry,
): Promise<MistakeEntry> {
  await putMistakeRecord(profileId, entry);
  return entry;
}

/**
 * Loads all stored mistake entries for a profile.
 */
export async function loadMistakes(profileId: string): Promise<MistakeEntry[]> {
  return listMistakeRecords(profileId);
}

/**
 * Saves a local puzzle attempt record (FIFO-pruned at 1,000 entries per profile).
 */
export async function saveAttempt(attempt: PuzzleAttempt): Promise<PuzzleAttempt> {
  await putAttemptRecord(attempt);
  return attempt;
}

/**
 * Returns the most recent attempts for a profile (newest first).
 */
export async function loadRecentAttempts(
  profileId: string,
  limit: number = 100,
): Promise<PuzzleAttempt[]> {
  return listAttemptRecords(profileId, limit);
}

/**
 * Queries seen_puzzles and mistake_queue rows modified strictly after `sinceMs`.
 * Replaces the separate sync_queue store with timestamp-based delta sync.
 */
export async function getDeltasSince(
  profileId: string,
  sinceMs: number,
): Promise<{ seen: SeenDelta[]; mistakes: MistakeEntry[] }> {
  const [seenRecords, mistakes] = await Promise.all([
    listSeenDeltasSince(profileId, sinceMs),
    listMistakeDeltasSince(profileId, sinceMs),
  ]);

  const seen: SeenDelta[] = seenRecords.map((r) => ({
    puzzleId: r.puzzleId,
    status: r.status,
    updatedAt: r.updatedAt,
  }));

  return { seen, mistakes };
}

/**
 * Exports a complete guest snapshot for seamless migration during account registration.
 */
export async function exportGuestMigrationBundle(
  profileId: string,
): Promise<GuestMigrationBundle | null> {
  const profile = await getProfileRecord(profileId);
  if (!profile) {
    return null;
  }
  const [seenRecords, mistakes] = await Promise.all([
    listSeenRecords(profileId),
    listMistakeRecords(profileId),
  ]);

  return {
    profile,
    seen: seenRecords.map((r) => ({
      puzzleId: r.puzzleId,
      status: r.status,
      updatedAt: r.updatedAt,
    })),
    mistakes: mistakes.map(({ cachedRow: _cachedRow, ...rest }) => rest),
  };
}

export interface ApplySyncSnapshotOptions {
  /** Extra local seen rows (e.g. remaining guest migration batches) to retain under the target profile ID. */
  pendingSeen?: readonly SeenDelta[];
  /** Extra local mistake rows (e.g. remaining guest migration batches) to retain under the target profile ID. */
  pendingMistakes?: readonly MistakeEntry[];
  /** Overrides persisted `lastSyncedAt` (e.g. `0` when additional batches remain to be pushed). */
  overrideLastSyncedAt?: number;
}

/**
 * Applies a consolidated server sync snapshot into IndexedDB, preserving any
 * local-only cachedRow snapshots for offline mistake review, and advances
 * `lastSyncedAt = serverData.serverTime` (unless overridden).
 */
export async function applyServerSyncSnapshot(
  serverData: SyncPullResponse,
  existingGuestId?: string,
  options?: ApplySyncSnapshotOptions,
): Promise<PlayerProfile> {
  const targetId = serverData.profile.id;
  const cachedRows = new Map<string, MistakeEntry['cachedRow']>();

  const existingMistakes = await listMistakeRecords(targetId);
  for (const m of existingMistakes) {
    if (m.cachedRow) {
      cachedRows.set(m.puzzleId, m.cachedRow);
    }
  }

  if (existingGuestId && existingGuestId !== targetId) {
    const guestMistakes = await listMistakeRecords(existingGuestId);
    for (const m of guestMistakes) {
      if (m.cachedRow && !cachedRows.has(m.puzzleId)) {
        cachedRows.set(m.puzzleId, m.cachedRow);
      }
    }
  }

  const syncedProfile: PlayerProfile = {
    ...serverData.profile,
    isGuest: false,
    lastSyncedAt: options?.overrideLastSyncedAt ?? serverData.serverTime,
  };

  await putProfileRecord(syncedProfile);

  const seenMap = new Map<string, SeenPuzzleRecord>();
  if (options?.pendingSeen) {
    for (const s of options.pendingSeen) {
      seenMap.set(s.puzzleId, {
        profileId: targetId,
        puzzleId: s.puzzleId,
        status: s.status,
        updatedAt: Math.max(1, s.updatedAt),
      });
    }
  }
  for (const s of serverData.seen) {
    seenMap.set(s.puzzleId, {
      profileId: targetId,
      puzzleId: s.puzzleId,
      status: s.status,
      updatedAt: s.updatedAt,
    });
  }
  if (seenMap.size > 0) {
    await putSeenRecordsBulk(Array.from(seenMap.values()));
  }

  const mistakeMap = new Map<string, MistakeEntry>();
  if (options?.pendingMistakes) {
    for (const m of options.pendingMistakes) {
      const preservedRow = m.cachedRow ?? cachedRows.get(m.puzzleId);
      const normalized = { ...m, updatedAt: Math.max(1, m.updatedAt) };
      mistakeMap.set(
        m.puzzleId,
        preservedRow ? { ...normalized, cachedRow: preservedRow } : normalized,
      );
    }
  }
  for (const m of serverData.mistakes) {
    const preservedRow = m.cachedRow ?? cachedRows.get(m.puzzleId);
    mistakeMap.set(m.puzzleId, preservedRow ? { ...m, cachedRow: preservedRow } : { ...m });
  }
  if (mistakeMap.size > 0) {
    await putMistakeRecordsBulk(targetId, Array.from(mistakeMap.values()));
  }

  if (existingGuestId && existingGuestId !== targetId) {
    await deleteProfileScopedData(existingGuestId);
  }

  setActiveProfileId(targetId);
  return syncedProfile;
}
