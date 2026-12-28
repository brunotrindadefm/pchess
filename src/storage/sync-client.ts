import type {
  AuthResponse,
  LoginRequest,
  MistakeEntry,
  PlayerProfile,
  RegisterRequest,
  SeenDelta,
  SyncPullResponse,
  SyncPushPayload,
  SyncStatus,
} from '@/types';
import { applyServerSyncSnapshot, getDeltasSince } from './profile-store';

export const SYNC_DEBOUNCE_MS = 20_000;
export const SYNC_BATCH_PUZZLE_THRESHOLD = 5;
export const SYNC_MAX_ITEMS_PER_PUSH = 500;
export const KEEPALIVE_MAX_BYTES = 60_000;

/**
 * Checks whether a serialized request body stays safely under the 64 KB browser keepalive cap.
 */
export function canUseKeepalive(body: string): boolean {
  return new TextEncoder().encode(body).length < KEEPALIVE_MAX_BYTES;
}

export class SyncApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SyncApiError';
    this.status = status;
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('json')) {
      const data = (await res.json()) as { error?: string; message?: string };
      return data.error || data.message || `HTTP ${res.status}`;
    }
    const text = await res.text();
    return text || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

async function apiRequest<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    throw new SyncApiError(await parseErrorMessage(res), res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export async function authRegister(req: RegisterRequest): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function authLogin(req: LoginRequest): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function authLogout(): Promise<void> {
  await apiRequest<void>('/api/auth/logout', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function authMe(): Promise<AuthResponse | null> {
  try {
    const data = await apiRequest<
      AuthResponse | { authenticated: false; user: null; profile: null }
    >('/api/auth/me', {
      method: 'GET',
    });
    if (!data || ('authenticated' in data && !data.authenticated) || !data.user || !data.profile) {
      return null;
    }
    return data;
  } catch (err) {
    if (err instanceof SyncApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export async function syncPull(since: number = 0): Promise<SyncPullResponse> {
  const qs = since > 0 ? `?since=${encodeURIComponent(String(Math.floor(since)))}` : '';
  return apiRequest<SyncPullResponse>(`/api/sync/pull${qs}`, {
    method: 'GET',
  });
}

export async function syncPush(
  payload: SyncPushPayload,
  options?: { keepalive?: boolean },
): Promise<SyncPullResponse> {
  const body = JSON.stringify(payload);
  const keepalive = options?.keepalive ? canUseKeepalive(body) : undefined;
  return apiRequest<SyncPullResponse>('/api/sync/push', {
    method: 'POST',
    body,
    keepalive,
  });
}

/**
 * Splits seen and mistake deltas into batches where seen.length + mistakes.length <= maxItems.
 */
export function chunkSyncDeltas(
  seen: readonly SeenDelta[],
  mistakes: readonly MistakeEntry[],
  maxItems: number = SYNC_MAX_ITEMS_PER_PUSH,
): Array<{ seen: SeenDelta[]; mistakes: MistakeEntry[] }> {
  const cap = Math.max(1, maxItems);
  const batches: Array<{ seen: SeenDelta[]; mistakes: MistakeEntry[] }> = [];

  let seenIdx = 0;
  let mistakeIdx = 0;

  while (seenIdx < seen.length || mistakeIdx < mistakes.length) {
    const seenSlice = seen.slice(seenIdx, seenIdx + cap);
    seenIdx += seenSlice.length;

    const remaining = cap - seenSlice.length;
    const mistakeSlice =
      remaining > 0 ? mistakes.slice(mistakeIdx, mistakeIdx + remaining) : [];
    mistakeIdx += mistakeSlice.length;

    batches.push({
      seen: [...seenSlice],
      mistakes: mistakeSlice.map(({ cachedRow: _cachedRow, ...rest }) => rest),
    });
  }

  return batches;
}

export interface SyncSchedulerOptions {
  getProfile: () => PlayerProfile | null;
  onProfileSynced?: (profile: PlayerProfile) => void;
  onStatusChange?: (status: SyncStatus) => void;
  debounceMs?: number;
  puzzleThreshold?: number;
}

export interface SyncScheduler {
  start: () => void;
  stop: () => void;
  notifyActivity: (puzzlesCompletedDelta?: number) => void;
  flushNow: (options?: { keepalive?: boolean }) => Promise<void>;
}

/**
 * Neon CU-hour-friendly debounced delta sync scheduler.
 * - No-ops for guest profiles.
 * - Debounces pushes by 20s OR flushes immediately after 5 completed puzzles.
 * - Flushes on visibilitychange (hidden), pagehide (keepalive), and online reconnect.
 * - Never blocks gameplay when offline; lastSyncedAt only advances after success.
 */
export function createSyncScheduler(options: SyncSchedulerOptions): SyncScheduler {
  const debounceMs = options.debounceMs ?? SYNC_DEBOUNCE_MS;
  const puzzleThreshold = options.puzzleThreshold ?? SYNC_BATCH_PUZZLE_THRESHOLD;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingPuzzles = 0;
  let inFlight = false;
  let dirtyDuringFlush = false;
  let started = false;

  const setStatus = (status: SyncStatus) => {
    options.onStatusChange?.(status);
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const isOffline = (): boolean => {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  };

  const flushNow = async (flushOpts?: { keepalive?: boolean }): Promise<void> => {
    clearTimer();
    const profile = options.getProfile();
    if (!profile || profile.isGuest) {
      pendingPuzzles = 0;
      return;
    }
    if (isOffline()) {
      setStatus('offline');
      return;
    }
    if (inFlight) {
      dirtyDuringFlush = true;
      return;
    }

    inFlight = true;
    pendingPuzzles = 0;
    setStatus('syncing');

    try {
      const deltas = await getDeltasSince(profile.id, profile.lastSyncedAt);
      const batches = chunkSyncDeltas(deltas.seen, deltas.mistakes, SYNC_MAX_ITEMS_PER_PUSH);
      const clientSyncAt = Date.now();

      let latestResponse: SyncPullResponse | null = null;
      let activeProfileSnapshot: PlayerProfile = profile;
      const mergedSeenById = new Map<string, SeenDelta>();
      const mergedMistakesById = new Map<string, MistakeEntry>();

      const recordResponseDeltas = (response: SyncPullResponse) => {
        for (const item of response.seen) {
          mergedSeenById.set(item.puzzleId, item);
        }
        for (const item of response.mistakes) {
          mergedMistakesById.set(item.puzzleId, item);
        }
      };

      if (batches.length === 0) {
        // Push profile metadata updates (rating, cursors, preferences) cleanly.
        latestResponse = await syncPush(
          {
            profile: activeProfileSnapshot,
            seen: [],
            mistakes: [],
            clientSyncAt,
            since: activeProfileSnapshot.lastSyncedAt,
          },
          flushOpts,
        );
        recordResponseDeltas(latestResponse);
      } else {
        for (const batch of batches) {
          latestResponse = await syncPush(
            {
              profile: activeProfileSnapshot,
              seen: batch.seen,
              mistakes: batch.mistakes,
              clientSyncAt,
              since: activeProfileSnapshot.lastSyncedAt,
            },
            flushOpts,
          );
          recordResponseDeltas(latestResponse);
          activeProfileSnapshot = {
            ...latestResponse.profile,
            isGuest: false,
            lastSyncedAt: latestResponse.serverTime,
          };
        }
      }

      if (latestResponse) {
        const latestLocal = options.getProfile();
        const localChangedInFlight =
          latestLocal !== null &&
          latestLocal.id === profile.id &&
          latestLocal.updatedAt > profile.updatedAt;
        if (localChangedInFlight) {
          // Avoid overwriting newer local progress with a snapshot merged before the move;
          // advance the next flush cycle instead.
          dirtyDuringFlush = true;
        } else {
          const synced = await applyServerSyncSnapshot({
            profile: latestResponse.profile,
            seen: Array.from(mergedSeenById.values()),
            mistakes: Array.from(mergedMistakesById.values()),
            serverTime: latestResponse.serverTime,
          });
          options.onProfileSynced?.(synced);
        }
      }

      setStatus('synced');
    } catch {
      setStatus(isOffline() ? 'offline' : 'error');
    } finally {
      inFlight = false;
      if (dirtyDuringFlush) {
        dirtyDuringFlush = false;
        scheduleDebounce();
      }
    }
  };

  const scheduleDebounce = () => {
    clearTimer();
    timer = setTimeout(() => {
      void flushNow();
    }, debounceMs);
  };

  const notifyActivity = (puzzlesCompletedDelta: number = 0) => {
    const profile = options.getProfile();
    if (!profile || profile.isGuest) {
      return;
    }
    pendingPuzzles += Math.max(0, puzzlesCompletedDelta);
    if (pendingPuzzles >= puzzleThreshold) {
      void flushNow();
      return;
    }
    scheduleDebounce();
  };

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      void flushNow({ keepalive: true });
    }
  };

  const handlePageHide = () => {
    void flushNow({ keepalive: true });
  };

  const handleOnline = () => {
    const profile = options.getProfile();
    if (!profile || profile.isGuest) {
      setStatus('idle');
      return;
    }
    void flushNow();
  };

  const start = () => {
    if (started || typeof window === 'undefined') {
      return;
    }
    started = true;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
  };

  const stop = () => {
    if (!started) {
      return;
    }
    started = false;
    clearTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    }
  };

  return {
    start,
    stop,
    notifyActivity,
    flushNow,
  };
}
