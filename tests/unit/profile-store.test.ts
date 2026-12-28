import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyServerSyncSnapshot,
  canUseKeepalive,
  chunkSyncDeltas,
  createSyncScheduler,
  exportGuestMigrationBundle,
  getActiveProfileId,
  getDeltasSince,
  getMistakeRecord,
  getOrCreateActiveProfile,
  KEEPALIVE_MAX_BYTES,
  loadMistakes,
  loadRecentAttempts,
  loadSeenSet,
  markPuzzleSeen,
  resetStorageForTests,
  saveAttempt,
  saveProfile,
  SYNC_MAX_ITEMS_PER_PUSH,
  upsertMistake,
} from '@/storage';
import type { MistakeEntry, PlayerProfile, SyncPullResponse, SyncPushPayload } from '@/types';

const SAMPLE_MISTAKE: MistakeEntry = {
  puzzleId: 'sp002',
  bucketKey: 'r_400',
  puzzleRating: 465,
  themes: ['backRankMate'],
  failCount: 1,
  successStreak: 0,
  box: 0,
  nextReviewAt: 1000,
  lastFailedAt: 1000,
  updatedAt: 1500,
  mastered: false,
  cachedRow: [
    'sp002',
    '6k1/2p2ppp/8/8/8/8/5PPP/RR4K1 b - - 0 1',
    'c7c6 b1b8',
    465,
    72,
    [6],
    'sample002/black#42',
  ],
};

describe('profile-store & delta sync', () => {
  beforeEach(async () => {
    await resetStorageForTests();
  });

  it('creates a clean guest profile with defaults and persists it', async () => {
    const profile = await getOrCreateActiveProfile('2026-04-v1');
    expect(profile.nickname).toBe('Visitante');
    expect(profile.isGuest).toBe(true);
    expect(profile.lastSyncedAt).toBe(0);
    expect(profile.datasetVersion).toBe('2026-04-v1');
    expect(profile.preferences.boardTheme).toBe('clube');
    expect(profile.preferences.autoAdvance).toBe(false);
    expect(profile.preferences.soundEnabled).toBe(true);
    expect(profile.preferences.showCoordinates).toBe(true);
    expect(getActiveProfileId()).toBe(profile.id);

    const reloaded = await getOrCreateActiveProfile();
    expect(reloaded.id).toBe(profile.id);
    expect(reloaded.seed).toBe(profile.seed);
  });

  it('tracks seen puzzles, mistakes, attempts, and timestamp deltas (updatedAt > lastSyncedAt)', async () => {
    const profile = await getOrCreateActiveProfile('2026-04-v1');

    await markPuzzleSeen(profile.id, 'old_puzzle', 'solved', 1000);
    await markPuzzleSeen(profile.id, 'new_puzzle', 'failed', 2500);
    await upsertMistake(profile.id, { ...SAMPLE_MISTAKE, puzzleId: 'm_old', updatedAt: 900 });
    await upsertMistake(profile.id, { ...SAMPLE_MISTAKE, puzzleId: 'm_new', updatedAt: 2600 });

    const seenSet = await loadSeenSet(profile.id);
    expect(seenSet.has('old_puzzle')).toBe(true);
    expect(seenSet.has('new_puzzle')).toBe(true);

    const deltas = await getDeltasSince(profile.id, 1500);
    expect(deltas.seen.map((s) => s.puzzleId)).toEqual(['new_puzzle']);
    expect(deltas.mistakes.map((m) => m.puzzleId)).toEqual(['m_new']);

    await saveAttempt({
      id: 'att1',
      profileId: profile.id,
      puzzleId: 'new_puzzle',
      mode: 'ranked',
      result: 'failed',
      movesPlayed: ['b1b2'],
      timeMs: 1200,
      puzzleRating: 465,
      createdAt: 2500,
    });
    const attempts = await loadRecentAttempts(profile.id, 10);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].id).toBe('att1');
  });

  it('exports guest migration bundle without local cachedRow payload bloat', async () => {
    const guest = await getOrCreateActiveProfile('2026-04-v1');
    await markPuzzleSeen(guest.id, 'sp001', 'solved', 500);
    await upsertMistake(guest.id, SAMPLE_MISTAKE);

    const bundle = await exportGuestMigrationBundle(guest.id);
    expect(bundle).not.toBeNull();
    expect(bundle!.profile.id).toBe(guest.id);
    expect(bundle!.seen).toHaveLength(1);
    expect(bundle!.mistakes).toHaveLength(1);
    expect(bundle!.mistakes[0].cachedRow).toBeUndefined();
  });

  it('applies server sync snapshot, preserves local cachedRow, and advances lastSyncedAt', async () => {
    const guest = await getOrCreateActiveProfile('2026-04-v1');
    await upsertMistake(guest.id, SAMPLE_MISTAKE);

    const serverData: SyncPullResponse = {
      profile: {
        ...guest,
        id: 'server-user-123',
        nickname: 'ChessPlayer',
        isGuest: false,
        glicko: { ...guest.glicko, rating: 1450 },
        lastSyncedAt: 0,
      },
      seen: [{ puzzleId: 'sp017', status: 'solved', updatedAt: 5000 }],
      mistakes: [
        {
          ...SAMPLE_MISTAKE,
          cachedRow: undefined,
          failCount: 2,
          updatedAt: 5100,
        },
      ],
      serverTime: 6000,
    };

    const synced = await applyServerSyncSnapshot(serverData, guest.id);
    expect(synced.id).toBe('server-user-123');
    expect(synced.isGuest).toBe(false);
    expect(synced.lastSyncedAt).toBe(6000);
    expect(getActiveProfileId()).toBe('server-user-123');

    const mistakes = await loadMistakes('server-user-123');
    expect(mistakes).toHaveLength(1);
    expect(mistakes[0].failCount).toBe(2);
    expect(mistakes[0].cachedRow).toEqual(SAMPLE_MISTAKE.cachedRow);

    const seenSet = await loadSeenSet('server-user-123');
    expect(seenSet.has('sp017')).toBe(true);

    // Ensure profile edits don't lose watermark.
    const saved = await saveProfile({ ...synced, streak: 5 });
    expect(saved.lastSyncedAt).toBe(6000);
    expect(saved.streak).toBe(5);
  });

  it('chunks sync deltas strictly under the 500-item server cap', () => {
    const seen = Array.from({ length: 620 }, (_, i) => ({
      puzzleId: `p${i}`,
      status: 'solved' as const,
      updatedAt: i + 1,
    }));
    const mistakes = Array.from({ length: 130 }, (_, i) => ({
      ...SAMPLE_MISTAKE,
      puzzleId: `m${i}`,
    }));

    const batches = chunkSyncDeltas(seen, mistakes, 500);
    expect(batches).toHaveLength(2);
    expect(batches[0].seen.length + batches[0].mistakes.length).toBe(500);
    expect(batches[1].seen.length + batches[1].mistakes.length).toBe(250);
  });

  it('migrates >500 guest puzzles in batches while retaining pending local rows with lastSyncedAt = 0', async () => {
    const guest = await getOrCreateActiveProfile('2026-04-v1');
    for (let i = 0; i < 510; i += 1) {
      await markPuzzleSeen(guest.id, `gp_${i}`, 'solved', 1000 + i);
    }
    await upsertMistake(guest.id, { ...SAMPLE_MISTAKE, puzzleId: 'gm_1', updatedAt: 2000 });

    const bundle = await exportGuestMigrationBundle(guest.id);
    expect(bundle).not.toBeNull();
    const batches = chunkSyncDeltas(bundle!.seen, bundle!.mistakes, SYNC_MAX_ITEMS_PER_PUSH);
    expect(batches).toHaveLength(2);
    expect(batches[0].seen.length + batches[0].mistakes.length).toBe(500);
    expect(batches[1].seen.length + batches[1].mistakes.length).toBe(11);

    // Server accepted batch 0 during registration; batch 1 stays migrated locally with lastSyncedAt = 0.
    const synced = await applyServerSyncSnapshot(
      {
        profile: { ...guest, id: 'registered-user-99', nickname: 'Migrated', isGuest: false },
        seen: batches[0].seen,
        mistakes: batches[0].mistakes,
        serverTime: 9000,
      },
      guest.id,
      {
        pendingSeen: batches[1].seen,
        pendingMistakes: batches[1].mistakes,
        overrideLastSyncedAt: 0,
      },
    );

    expect(synced.lastSyncedAt).toBe(0);
    const seenSet = await loadSeenSet('registered-user-99');
    expect(seenSet.size).toBe(510);

    const directMistake = await getMistakeRecord('registered-user-99', 'gm_1');
    expect(directMistake).not.toBeNull();
    expect(directMistake?.cachedRow).toEqual(SAMPLE_MISTAKE.cachedRow);

    // Because lastSyncedAt is 0, delta sync still finds all rows for retry if batch 1 push failed.
    const retryDeltas = await getDeltasSince('registered-user-99', synced.lastSyncedAt);
    expect(retryDeltas.seen).toHaveLength(510);
    expect(retryDeltas.mistakes).toHaveLength(1);
  });

  it('looks up individual mistake records directly by composite key', async () => {
    const profile = await getOrCreateActiveProfile('2026-04-v1');
    expect(await getMistakeRecord(profile.id, 'sp002')).toBeNull();

    await upsertMistake(profile.id, SAMPLE_MISTAKE);
    const found = await getMistakeRecord(profile.id, 'sp002');
    expect(found).toEqual(SAMPLE_MISTAKE);
    expect(await getMistakeRecord('other-profile', 'sp002')).toBeNull();
  });

  it('guards keepalive requests strictly below the 60 KB payload cap', () => {
    expect(canUseKeepalive('{"ok":true}')).toBe(true);
    expect(canUseKeepalive('a'.repeat(KEEPALIVE_MAX_BYTES - 1))).toBe(true);
    expect(canUseKeepalive('a'.repeat(KEEPALIVE_MAX_BYTES))).toBe(false);
  });

  it('accumulates remote seen and mistakes across multi-batch flushNow() responses without dropping batch 0 deltas', async () => {
    const guest = await getOrCreateActiveProfile('2026-04-v1');
    let activeProfile: PlayerProfile = await saveProfile(
      {
        ...guest,
        id: 'auth-user-multi',
        nickname: 'MultiBatch',
        isGuest: false,
        lastSyncedAt: 1000,
        updatedAt: 2000,
      },
      false,
    );

    for (let i = 0; i < 510; i += 1) {
      await markPuzzleSeen(activeProfile.id, `offline_${i}`, 'solved', 2001 + i);
    }

    const receivedPayloads: SyncPushPayload[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as SyncPushPayload;
      receivedPayloads.push(payload);

      const batchIdx = receivedPayloads.length - 1;
      const responseBody: SyncPullResponse =
        batchIdx === 0
          ? {
              profile: { ...activeProfile, updatedAt: 5000 },
              seen: [
                { puzzleId: 'remote_only_b0', status: 'solved', updatedAt: 4000 },
                { puzzleId: 'remote_shared', status: 'failed', updatedAt: 4100 },
              ],
              mistakes: [
                {
                  ...SAMPLE_MISTAKE,
                  cachedRow: undefined,
                  puzzleId: 'remote_mistake_b0',
                  failCount: 1,
                  updatedAt: 4200,
                },
                {
                  ...SAMPLE_MISTAKE,
                  cachedRow: undefined,
                  puzzleId: 'remote_mistake_shared',
                  failCount: 1,
                  updatedAt: 4300,
                },
              ],
              serverTime: 5000,
            }
          : {
              profile: { ...activeProfile, updatedAt: 6000 },
              seen: [
                { puzzleId: 'remote_shared', status: 'solved', updatedAt: 5500 },
                { puzzleId: 'remote_only_b1', status: 'solved', updatedAt: 5600 },
              ],
              mistakes: [
                {
                  ...SAMPLE_MISTAKE,
                  cachedRow: undefined,
                  puzzleId: 'remote_mistake_shared',
                  failCount: 3,
                  updatedAt: 5700,
                },
              ],
              serverTime: 6000,
            };

      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const syncedProfiles: PlayerProfile[] = [];
      const scheduler = createSyncScheduler({
        getProfile: () => activeProfile,
        onProfileSynced: (synced) => {
          activeProfile = synced;
          syncedProfiles.push(synced);
        },
      });

      await scheduler.flushNow();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(receivedPayloads[0].since).toBe(1000);
      expect(receivedPayloads[0].seen).toHaveLength(500);
      expect(receivedPayloads[1].since).toBe(5000);
      expect(receivedPayloads[1].seen).toHaveLength(10);

      expect(syncedProfiles).toHaveLength(1);
      expect(syncedProfiles[0].lastSyncedAt).toBe(6000);

      const seenSet = await loadSeenSet(activeProfile.id);
      expect(seenSet.has('remote_only_b0')).toBe(true);
      expect(seenSet.has('remote_shared')).toBe(true);
      expect(seenSet.has('remote_only_b1')).toBe(true);

      const allDeltas = await getDeltasSince(activeProfile.id, 0);
      const sharedSeen = allDeltas.seen.find((s) => s.puzzleId === 'remote_shared');
      expect(sharedSeen).toEqual({
        puzzleId: 'remote_shared',
        status: 'solved',
        updatedAt: 5500,
      });

      const batch0Mistake = await getMistakeRecord(activeProfile.id, 'remote_mistake_b0');
      expect(batch0Mistake).not.toBeNull();
      expect(batch0Mistake?.failCount).toBe(1);

      const sharedMistake = await getMistakeRecord(activeProfile.id, 'remote_mistake_shared');
      expect(sharedMistake).not.toBeNull();
      expect(sharedMistake?.failCount).toBe(3);
      expect(sharedMistake?.updatedAt).toBe(5700);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
