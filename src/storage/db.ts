import type {
  MistakeEntry,
  PlayerProfile,
  PuzzleAttempt,
  SeenPuzzleRecord,
} from '@/types';

const DB_NAME = 'pchess_db';
const DB_VERSION = 2;
const STORE_PROFILES = 'profiles';
const STORE_SEEN = 'seen_puzzles';
const STORE_MISTAKES = 'mistake_queue';
const STORE_ATTEMPTS = 'attempts';

export const MAX_ATTEMPTS_PER_PROFILE = 1000;

export interface StoredMistakeRecord extends MistakeEntry {
  profileId: string;
}

const FALLBACK_PREFIX = 'pchess:fallback:';
const FALLBACK_PROFILES_KEY = `${FALLBACK_PREFIX}profiles`;
const FALLBACK_SEEN_KEY = `${FALLBACK_PREFIX}seen_puzzles`;
const FALLBACK_MISTAKES_KEY = `${FALLBACK_PREFIX}mistake_queue`;
const FALLBACK_ATTEMPTS_KEY = `${FALLBACK_PREFIX}attempts`;

interface FallbackStore {
  profiles: Map<string, PlayerProfile>;
  seen: Map<string, SeenPuzzleRecord>;
  mistakes: Map<string, StoredMistakeRecord>;
  attempts: Map<string, PuzzleAttempt>;
  loaded: boolean;
}

const fallback: FallbackStore = {
  profiles: new Map(),
  seen: new Map(),
  mistakes: new Map(),
  attempts: new Map(),
  loaded: false,
};

let dbInstancePromise: Promise<IDBDatabase | null> | null = null;
let forceFallback = false;

function compositeKey(profileId: string, puzzleId: string): string {
  return `${profileId}::${puzzleId}`;
}

export function getLocalStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = (globalThis as { localStorage?: Storage }).localStorage;
      return storage ?? null;
    }
  } catch {
    // Restricted environments (private mode / sandboxes) may throw on access.
  }
  return null;
}

function ensureFallbackLoaded(): void {
  if (fallback.loaded) {
    return;
  }
  fallback.loaded = true;
  const ls = getLocalStorageSafe();
  if (!ls) {
    return;
  }
  try {
    const rawProfiles = ls.getItem(FALLBACK_PROFILES_KEY);
    if (rawProfiles) {
      const parsed = JSON.parse(rawProfiles) as PlayerProfile[];
      for (const p of parsed) {
        fallback.profiles.set(p.id, p);
      }
    }
    const rawSeen = ls.getItem(FALLBACK_SEEN_KEY);
    if (rawSeen) {
      const parsed = JSON.parse(rawSeen) as SeenPuzzleRecord[];
      for (const s of parsed) {
        fallback.seen.set(compositeKey(s.profileId, s.puzzleId), s);
      }
    }
    const rawMistakes = ls.getItem(FALLBACK_MISTAKES_KEY);
    if (rawMistakes) {
      const parsed = JSON.parse(rawMistakes) as StoredMistakeRecord[];
      for (const m of parsed) {
        fallback.mistakes.set(compositeKey(m.profileId, m.puzzleId), m);
      }
    }
    const rawAttempts = ls.getItem(FALLBACK_ATTEMPTS_KEY);
    if (rawAttempts) {
      const parsed = JSON.parse(rawAttempts) as PuzzleAttempt[];
      for (const a of parsed) {
        fallback.attempts.set(a.id, a);
      }
    }
  } catch {
    // Corrupted fallback data should not block startup.
  }
}

function persistFallbackKey(key: string, values: unknown[]): void {
  const ls = getLocalStorageSafe();
  if (!ls) {
    return;
  }
  try {
    ls.setItem(key, JSON.stringify(values));
  } catch {
    // Ignore quota errors gracefully; in-memory map remains usable.
  }
}

function hasIndexedDb(): boolean {
  if (forceFallback) {
    return false;
  }
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    ensureFallbackLoaded();
    return Promise.resolve(null);
  }
  if (dbInstancePromise) {
    return dbInstancePromise;
  }

  dbInstancePromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;

        if (!db.objectStoreNames.contains(STORE_PROFILES)) {
          db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORE_SEEN)) {
          const seenStore = db.createObjectStore(STORE_SEEN, {
            keyPath: ['profileId', 'puzzleId'],
          });
          seenStore.createIndex('by_profile', 'profileId', { unique: false });
          seenStore.createIndex('by_profile_updated', ['profileId', 'updatedAt'], {
            unique: false,
          });
        }

        if (!db.objectStoreNames.contains(STORE_MISTAKES)) {
          const mistakeStore = db.createObjectStore(STORE_MISTAKES, {
            keyPath: ['profileId', 'puzzleId'],
          });
          mistakeStore.createIndex('by_profile', 'profileId', { unique: false });
          mistakeStore.createIndex(
            'by_profile_updated',
            ['profileId', 'updatedAt'],
            { unique: false },
          );
        } else if (req.transaction) {
          const mistakeStore = req.transaction.objectStore(STORE_MISTAKES);
          if (mistakeStore.indexNames.contains('by_profile_due')) {
            mistakeStore.deleteIndex('by_profile_due');
          }
        }

        if (!db.objectStoreNames.contains(STORE_ATTEMPTS)) {
          const attemptStore = db.createObjectStore(STORE_ATTEMPTS, {
            keyPath: 'id',
          });
          attemptStore.createIndex('by_profile_ts', ['profileId', 'createdAt'], {
            unique: false,
          });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbInstancePromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        forceFallback = true;
        ensureFallbackLoaded();
        resolve(null);
      };

      req.onblocked = () => {
        forceFallback = true;
        ensureFallbackLoaded();
        resolve(null);
      };
    } catch {
      forceFallback = true;
      ensureFallbackLoaded();
      resolve(null);
    }
  });

  return dbInstancePromise;
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function stripProfileId(record: StoredMistakeRecord): MistakeEntry {
  const { profileId: _profileId, ...entry } = record;
  return entry;
}

export async function getProfileRecord(id: string): Promise<PlayerProfile | null> {
  const db = await openDatabase();
  if (!db) {
    return fallback.profiles.get(id) ?? null;
  }
  const tx = db.transaction(STORE_PROFILES, 'readonly');
  const result = await idbRequestToPromise(
    tx.objectStore(STORE_PROFILES).get(id) as IDBRequest<PlayerProfile | undefined>,
  );
  return result ?? null;
}

export async function putProfileRecord(profile: PlayerProfile): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    fallback.profiles.set(profile.id, profile);
    persistFallbackKey(FALLBACK_PROFILES_KEY, Array.from(fallback.profiles.values()));
    return;
  }
  const tx = db.transaction(STORE_PROFILES, 'readwrite');
  tx.objectStore(STORE_PROFILES).put(profile);
  await idbTransactionDone(tx);
}

export async function putSeenRecord(record: SeenPuzzleRecord): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    fallback.seen.set(compositeKey(record.profileId, record.puzzleId), record);
    persistFallbackKey(FALLBACK_SEEN_KEY, Array.from(fallback.seen.values()));
    return;
  }
  const tx = db.transaction(STORE_SEEN, 'readwrite');
  tx.objectStore(STORE_SEEN).put(record);
  await idbTransactionDone(tx);
}

export async function putSeenRecordsBulk(records: readonly SeenPuzzleRecord[]): Promise<void> {
  if (records.length === 0) {
    return;
  }
  const db = await openDatabase();
  if (!db) {
    for (const record of records) {
      fallback.seen.set(compositeKey(record.profileId, record.puzzleId), record);
    }
    persistFallbackKey(FALLBACK_SEEN_KEY, Array.from(fallback.seen.values()));
    return;
  }
  const tx = db.transaction(STORE_SEEN, 'readwrite');
  const store = tx.objectStore(STORE_SEEN);
  for (const record of records) {
    store.put(record);
  }
  await idbTransactionDone(tx);
}

export async function listSeenRecords(profileId: string): Promise<SeenPuzzleRecord[]> {
  const db = await openDatabase();
  if (!db) {
    const out: SeenPuzzleRecord[] = [];
    for (const record of fallback.seen.values()) {
      if (record.profileId === profileId) {
        out.push(record);
      }
    }
    return out;
  }
  const tx = db.transaction(STORE_SEEN, 'readonly');
  const index = tx.objectStore(STORE_SEEN).index('by_profile');
  return idbRequestToPromise(
    index.getAll(profileId) as IDBRequest<SeenPuzzleRecord[]>,
  );
}

export async function listSeenDeltasSince(
  profileId: string,
  sinceMs: number,
): Promise<SeenPuzzleRecord[]> {
  const db = await openDatabase();
  if (!db) {
    const out: SeenPuzzleRecord[] = [];
    for (const record of fallback.seen.values()) {
      if (record.profileId === profileId && record.updatedAt > sinceMs) {
        out.push(record);
      }
    }
    return out;
  }
  const tx = db.transaction(STORE_SEEN, 'readonly');
  const index = tx.objectStore(STORE_SEEN).index('by_profile_updated');
  const range = IDBKeyRange.bound(
    [profileId, sinceMs],
    [profileId, Number.MAX_SAFE_INTEGER],
    true,
    false,
  );
  return idbRequestToPromise(
    index.getAll(range) as IDBRequest<SeenPuzzleRecord[]>,
  );
}

export async function putMistakeRecord(
  profileId: string,
  entry: MistakeEntry,
): Promise<void> {
  const stored: StoredMistakeRecord = {
    ...entry,
    mastered: Boolean(entry.mastered),
    profileId,
  };
  const db = await openDatabase();
  if (!db) {
    fallback.mistakes.set(compositeKey(profileId, entry.puzzleId), stored);
    persistFallbackKey(FALLBACK_MISTAKES_KEY, Array.from(fallback.mistakes.values()));
    return;
  }
  const tx = db.transaction(STORE_MISTAKES, 'readwrite');
  tx.objectStore(STORE_MISTAKES).put(stored);
  await idbTransactionDone(tx);
}

export async function putMistakeRecordsBulk(
  profileId: string,
  entries: readonly MistakeEntry[],
): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  const db = await openDatabase();
  if (!db) {
    for (const entry of entries) {
      const stored: StoredMistakeRecord = {
        ...entry,
        mastered: Boolean(entry.mastered),
        profileId,
      };
      fallback.mistakes.set(compositeKey(profileId, entry.puzzleId), stored);
    }
    persistFallbackKey(FALLBACK_MISTAKES_KEY, Array.from(fallback.mistakes.values()));
    return;
  }
  const tx = db.transaction(STORE_MISTAKES, 'readwrite');
  const store = tx.objectStore(STORE_MISTAKES);
  for (const entry of entries) {
    const stored: StoredMistakeRecord = {
      ...entry,
      mastered: Boolean(entry.mastered),
      profileId,
    };
    store.put(stored);
  }
  await idbTransactionDone(tx);
}

export async function getMistakeRecord(
  profileId: string,
  puzzleId: string,
): Promise<MistakeEntry | null> {
  const db = await openDatabase();
  if (!db) {
    const record = fallback.mistakes.get(compositeKey(profileId, puzzleId));
    return record ? stripProfileId(record) : null;
  }
  const tx = db.transaction(STORE_MISTAKES, 'readonly');
  const result = await idbRequestToPromise(
    tx.objectStore(STORE_MISTAKES).get([profileId, puzzleId]) as IDBRequest<
      StoredMistakeRecord | undefined
    >,
  );
  return result ? stripProfileId(result) : null;
}

export async function listMistakeRecords(profileId: string): Promise<MistakeEntry[]> {
  const db = await openDatabase();
  if (!db) {
    const out: MistakeEntry[] = [];
    for (const record of fallback.mistakes.values()) {
      if (record.profileId === profileId) {
        out.push(stripProfileId(record));
      }
    }
    return out;
  }
  const tx = db.transaction(STORE_MISTAKES, 'readonly');
  const index = tx.objectStore(STORE_MISTAKES).index('by_profile');
  const rows = await idbRequestToPromise(
    index.getAll(profileId) as IDBRequest<StoredMistakeRecord[]>,
  );
  return rows.map(stripProfileId);
}

export async function listMistakeDeltasSince(
  profileId: string,
  sinceMs: number,
): Promise<MistakeEntry[]> {
  const db = await openDatabase();
  if (!db) {
    const out: MistakeEntry[] = [];
    for (const record of fallback.mistakes.values()) {
      if (record.profileId === profileId && record.updatedAt > sinceMs) {
        out.push(stripProfileId(record));
      }
    }
    return out;
  }
  const tx = db.transaction(STORE_MISTAKES, 'readonly');
  const index = tx.objectStore(STORE_MISTAKES).index('by_profile_updated');
  const range = IDBKeyRange.bound(
    [profileId, sinceMs],
    [profileId, Number.MAX_SAFE_INTEGER],
    true,
    false,
  );
  const rows = await idbRequestToPromise(
    index.getAll(range) as IDBRequest<StoredMistakeRecord[]>,
  );
  return rows.map(stripProfileId);
}

export async function putAttemptRecord(attempt: PuzzleAttempt): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    fallback.attempts.set(attempt.id, attempt);
    // Prune FIFO over MAX_ATTEMPTS_PER_PROFILE for this profile.
    const profileAttempts = Array.from(fallback.attempts.values())
      .filter((a) => a.profileId === attempt.profileId)
      .sort((a, b) => a.createdAt - b.createdAt);
    if (profileAttempts.length > MAX_ATTEMPTS_PER_PROFILE) {
      const toRemove = profileAttempts.length - MAX_ATTEMPTS_PER_PROFILE;
      for (let i = 0; i < toRemove; i += 1) {
        fallback.attempts.delete(profileAttempts[i].id);
      }
    }
    persistFallbackKey(FALLBACK_ATTEMPTS_KEY, Array.from(fallback.attempts.values()));
    return;
  }

  const tx = db.transaction(STORE_ATTEMPTS, 'readwrite');
  const store = tx.objectStore(STORE_ATTEMPTS);
  store.put(attempt);

  const index = store.index('by_profile_ts');
  const range = IDBKeyRange.bound(
    [attempt.profileId, 0],
    [attempt.profileId, Number.MAX_SAFE_INTEGER],
  );
  const keys = await idbRequestToPromise(index.getAllKeys(range));
  if (keys.length > MAX_ATTEMPTS_PER_PROFILE) {
    const excess = keys.length - MAX_ATTEMPTS_PER_PROFILE;
    for (let i = 0; i < excess; i += 1) {
      store.delete(keys[i]);
    }
  }
  await idbTransactionDone(tx);
}

export async function listAttemptRecords(
  profileId: string,
  limit: number = 100,
): Promise<PuzzleAttempt[]> {
  const safeLimit = Math.max(0, limit);
  if (safeLimit === 0) {
    return [];
  }
  const db = await openDatabase();
  if (!db) {
    return Array.from(fallback.attempts.values())
      .filter((a) => a.profileId === profileId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, safeLimit);
  }
  const tx = db.transaction(STORE_ATTEMPTS, 'readonly');
  const index = tx.objectStore(STORE_ATTEMPTS).index('by_profile_ts');
  const range = IDBKeyRange.bound(
    [profileId, 0],
    [profileId, Number.MAX_SAFE_INTEGER],
  );
  const rows = await idbRequestToPromise(
    index.getAll(range) as IDBRequest<PuzzleAttempt[]>,
  );
  rows.sort((a, b) => b.createdAt - a.createdAt);
  return rows.slice(0, safeLimit);
}

/**
 * Deletes all stored data associated with a profile ID (e.g. after migrating a guest).
 */
export async function deleteProfileScopedData(profileId: string): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    fallback.profiles.delete(profileId);
    for (const [key, val] of fallback.seen.entries()) {
      if (val.profileId === profileId) {
        fallback.seen.delete(key);
      }
    }
    for (const [key, val] of fallback.mistakes.entries()) {
      if (val.profileId === profileId) {
        fallback.mistakes.delete(key);
      }
    }
    for (const [key, val] of fallback.attempts.entries()) {
      if (val.profileId === profileId) {
        fallback.attempts.delete(key);
      }
    }
    persistFallbackKey(FALLBACK_PROFILES_KEY, Array.from(fallback.profiles.values()));
    persistFallbackKey(FALLBACK_SEEN_KEY, Array.from(fallback.seen.values()));
    persistFallbackKey(FALLBACK_MISTAKES_KEY, Array.from(fallback.mistakes.values()));
    persistFallbackKey(FALLBACK_ATTEMPTS_KEY, Array.from(fallback.attempts.values()));
    return;
  }

  const tx = db.transaction(
    [STORE_PROFILES, STORE_SEEN, STORE_MISTAKES, STORE_ATTEMPTS],
    'readwrite',
  );
  tx.objectStore(STORE_PROFILES).delete(profileId);

  const seenIdx = tx.objectStore(STORE_SEEN).index('by_profile');
  const seenKeys = await idbRequestToPromise(seenIdx.getAllKeys(profileId));
  for (const k of seenKeys) {
    tx.objectStore(STORE_SEEN).delete(k);
  }

  const mistakeIdx = tx.objectStore(STORE_MISTAKES).index('by_profile');
  const mistakeKeys = await idbRequestToPromise(mistakeIdx.getAllKeys(profileId));
  for (const k of mistakeKeys) {
    tx.objectStore(STORE_MISTAKES).delete(k);
  }

  const attemptIdx = tx.objectStore(STORE_ATTEMPTS).index('by_profile_ts');
  const attemptRange = IDBKeyRange.bound(
    [profileId, 0],
    [profileId, Number.MAX_SAFE_INTEGER],
  );
  const attemptKeys = await idbRequestToPromise(attemptIdx.getAllKeys(attemptRange));
  for (const k of attemptKeys) {
    tx.objectStore(STORE_ATTEMPTS).delete(k);
  }

  await idbTransactionDone(tx);
}

/**
 * Resets both IndexedDB and fallback stores cleanly for isolated Vitest runs.
 */
export async function resetStorageForTests(): Promise<void> {
  if (dbInstancePromise) {
    const db = await dbInstancePromise;
    db?.close();
    dbInstancePromise = null;
  }
  forceFallback = false;

  fallback.profiles.clear();
  fallback.seen.clear();
  fallback.mistakes.clear();
  fallback.attempts.clear();
  fallback.loaded = false;

  const ls = getLocalStorageSafe();
  if (ls) {
    ls.removeItem(FALLBACK_PROFILES_KEY);
    ls.removeItem(FALLBACK_SEEN_KEY);
    ls.removeItem(FALLBACK_MISTAKES_KEY);
    ls.removeItem(FALLBACK_ATTEMPTS_KEY);
    ls.removeItem('pchess:activeProfileId');
  }

  try {
    if (typeof indexedDB !== 'undefined' && indexedDB !== null) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  } catch {
    // Ignore cleanup errors in restricted environments.
  }
}
