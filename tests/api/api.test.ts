import { scrypt as scryptCallback } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApiRequest } from '../../api/index';
import { extractClientIp, hashPassword, verifyPassword } from '../../api/_lib/auth';
import {
  buildPgPoolConfig,
  createMemoryTestDb,
  type DbClient,
  type DbTx,
  ensureSchema,
  isReadOnlyQuery,
  setDbOverrideForTests,
} from '../../api/_lib/db';
import { MAX_REVIEW_HORIZON_MS } from '../../api/_lib/merge';
import {
  pruneStaleAuthAttempts,
  RATE_LIMIT_WINDOW_MS,
} from '../../api/_lib/rate-limit';
import type {
  AuthResponse,
  SeenDelta,
  SyncPullResponse,
} from '../../src/types/auth';
import type { MistakeEntry, PlayerProfile } from '../../src/types/profile';

const BASE_URL = 'http://localhost:5173';

let activeDb: DbClient | null = null;

function extractCookiePair(res: Response): string | null {
  const setCookies =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const raw = setCookies[0] ?? res.headers.get('set-cookie');
  if (!raw) return null;
  return raw.split(';')[0] ?? null;
}

function makeRequest(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'OPTIONS';
    body?: unknown;
    cookie?: string | null;
    headers?: Record<string, string>;
    rawBody?: string;
    url?: string;
  } = {},
): Request {
  const method =
    options.method ?? (options.body !== undefined || options.rawBody !== undefined ? 'POST' : 'GET');
  const headers = new Headers(options.headers);

  if (options.cookie) {
    headers.set('Cookie', options.cookie);
  }

  let body: BodyInit | undefined;
  if (options.rawBody !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    body = options.rawBody;
  } else if (options.body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    body = JSON.stringify(options.body);
  }

  return new Request(options.url ?? `${BASE_URL}${path}`, {
    method,
    headers,
    body,
  });
}

function createSampleProfile(overrides: Partial<PlayerProfile> = {}): PlayerProfile {
  const now = Date.now();
  return {
    id: 'guest-local-id',
    nickname: 'Visitante',
    isGuest: true,
    avatarColor: '#81b64c',
    seed: 123456789,
    datasetVersion: '2026-04-v1',
    createdAt: now - 10_000,
    updatedAt: now,
    lastSyncedAt: 0,
    glicko: {
      rating: 1200,
      rd: 200,
      volatility: 0.06,
      lastUpdatedAt: now,
    },
    streak: 3,
    bestStreak: 7,
    totalSolved: 15,
    totalAttempted: 20,
    rushRecords: {
      '3m': 12,
      '5m': 18,
      survival: 22,
    },
    dailyCompleted: {
      '2026-04-01': 'solved',
      '2026-04-02': 'failed',
    },
    bucketCursors: {
      r_1200: 14,
    },
    themeCursors: {
      fork: 5,
    },
    preferences: {
      autoAdvance: true,
      autoAdvanceDelayMs: 900,
      boardTheme: 'nogueira',
      soundEnabled: false,
      showCoordinates: true,
    },
    ...overrides,
  };
}

function createSampleMistake(overrides: Partial<MistakeEntry> = {}): MistakeEntry {
  const now = Date.now();
  return {
    puzzleId: 'm_001',
    bucketKey: 'r_1200',
    puzzleRating: 1245,
    themes: ['fork', 'short'],
    failCount: 1,
    successStreak: 0,
    box: 0,
    mastered: false,
    nextReviewAt: now,
    lastFailedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

beforeEach(async () => {
  if (activeDb?.close) {
    await activeDb.close();
  }
  activeDb = await createMemoryTestDb();
  setDbOverrideForTests(activeDb);
});

afterAll(async () => {
  setDbOverrideForTests(null);
  if (activeDb?.close) {
    await activeDb.close();
    activeDb = null;
  }
});

describe('pchess API (PGlite integration)', () => {
  it('exposes GET /api/health with Cache-Control: no-store', async () => {
    const res = await handleApiRequest(makeRequest('/api/health'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as { ok: boolean; db: string };
    expect(json).toEqual({ ok: true, db: 'pglite' });
  });

  it('registers a fresh account with initialRating and sets HttpOnly session cookie', async () => {
    const res = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: {
          nickname: 'Capablanca_01',
          password: 'secret-password',
          initialRating: 1600,
          rememberMe: true,
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('pchess_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=2592000');

    const data = (await res.json()) as AuthResponse;
    expect(data.user.nickname).toBe('Capablanca_01');
    expect(data.profile.isGuest).toBe(false);
    expect(data.profile.glicko.rating).toBe(1600);
    expect(data.profile.seed).toBeGreaterThanOrEqual(0);
    expect(data.serverTime).toBeGreaterThan(0);
  });

  it('omits Max-Age when rememberMe is false (session cookie)', async () => {
    const res = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: {
          nickname: 'TempUser',
          password: 'pin-1234',
          rememberMe: false,
        },
      }),
    );
    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('pchess_session=');
    expect(setCookie).not.toContain('Max-Age=');
  });

  it('migrates guestData seamlessly on registration', async () => {
    const now = Date.now();
    const guestProfile = createSampleProfile({
      glicko: { rating: 1475, rd: 110, volatility: 0.06, lastUpdatedAt: now },
      streak: 6,
      bestStreak: 11,
      totalSolved: 42,
      totalAttempted: 50,
    });
    const guestSeen: SeenDelta[] = [
      { puzzleId: 'p001', status: 'solved', updatedAt: now - 500 },
      { puzzleId: 'p002', status: 'failed', updatedAt: now - 200 },
    ];
    const guestMistakes: MistakeEntry[] = [
      createSampleMistake({ puzzleId: 'p002', failCount: 2, box: 1, updatedAt: now - 200 }),
    ];

    const res = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: {
          nickname: 'MigratedPlayer',
          password: 'strong-password',
          initialRating: 800,
          guestData: {
            profile: guestProfile,
            seen: guestSeen,
            mistakes: guestMistakes,
          },
        },
      }),
    );

    expect(res.status).toBe(201);
    const cookie = extractCookiePair(res);
    const data = (await res.json()) as AuthResponse;
    expect(data.profile.glicko.rating).toBe(1475);
    expect(data.profile.seed).toBe(guestProfile.seed);
    expect(data.profile.bestStreak).toBe(11);
    expect(data.profile.bucketCursors).toEqual({ r_1200: 14 });
    expect(data.profile.rushRecords).toEqual({ '3m': 12, '5m': 18, survival: 22 });
    expect(data.profile.dailyCompleted).toEqual(guestProfile.dailyCompleted);
    expect(data.seen).toHaveLength(2);
    expect(data.mistakes).toHaveLength(1);

    const pullRes = await handleApiRequest(makeRequest('/api/sync/pull?since=0', { cookie }));
    expect(pullRes.status).toBe(200);
    const pulled = (await pullRes.json()) as SyncPullResponse;
    expect(pulled.seen).toHaveLength(2);
    expect(pulled.mistakes).toHaveLength(1);
    expect(pulled.mistakes[0].failCount).toBe(2);
  });

  it('rejects duplicate nickname (case-insensitive) with 409 and invalid inputs with 400', async () => {
    const first = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'Alice_BR', password: 'password123' },
      }),
    );
    expect(first.status).toBe(201);

    const dup = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'alice_br', password: 'otherpassword' },
      }),
    );
    expect(dup.status).toBe(409);

    const badNick = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'a!', password: 'password123' },
      }),
    );
    expect(badNick.status).toBe(400);

    const shortPass = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ValidNick', password: '123' },
      }),
    );
    expect(shortPass.status).toBe(400);

    const longPass = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ValidNick', password: 'x'.repeat(129) },
      }),
    );
    expect(longPass.status).toBe(400);

    const badRating = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ValidNick', password: 'password123', initialRating: 1000 },
      }),
    );
    expect(badRating.status).toBe(400);
  });

  it('supports login, rejects wrong password with 401, and triggers 429 rate limit after 8 failures', async () => {
    await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'BobChess', password: 'correct-pin' },
        headers: { 'x-forwarded-for': '203.0.113.10' },
      }),
    );

    const okLogin = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'bobchess', password: 'correct-pin' },
        headers: { 'x-forwarded-for': '203.0.113.10' },
      }),
    );
    expect(okLogin.status).toBe(200);
    const loginData = (await okLogin.json()) as AuthResponse;
    expect(loginData.user.nickname).toBe('BobChess');

    for (let i = 0; i < 8; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'bobchess', password: 'wrong-pin' },
          headers: { 'x-forwarded-for': '203.0.113.11' },
        }),
      );
      expect(bad.status).toBe(401);
    }

    const blocked = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'bobchess', password: 'correct-pin' },
        headers: { 'x-forwarded-for': '203.0.113.11' },
      }),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const blockedBody = (await blocked.json()) as { error: string };
    expect(blockedBody.error.length).toBeGreaterThan(0);
  });

  it('handles /api/auth/me for guest and authenticated users and revokes session on logout', async () => {
    const guestMe = await handleApiRequest(makeRequest('/api/auth/me'));
    expect(guestMe.status).toBe(200);
    expect(await guestMe.json()).toEqual({
      authenticated: false,
      user: null,
      profile: null,
    });

    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'SessionUser', password: 'secret-pass' },
      }),
    );
    const cookie = extractCookiePair(reg);
    expect(cookie).toBeTruthy();

    const authMe = await handleApiRequest(makeRequest('/api/auth/me', { cookie }));
    expect(authMe.status).toBe(200);
    const authMeData = (await authMe.json()) as {
      authenticated: boolean;
      user: { nickname: string };
    };
    expect(authMeData.authenticated).toBe(true);
    expect(authMeData.user.nickname).toBe('SessionUser');

    const logout = await handleApiRequest(
      makeRequest('/api/auth/logout', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');

    const afterLogoutMe = await handleApiRequest(makeRequest('/api/auth/me', { cookie }));
    expect(afterLogoutMe.status).toBe(200);
    expect(await afterLogoutMe.json()).toEqual({
      authenticated: false,
      user: null,
      profile: null,
    });

    const unauthPull = await handleApiRequest(makeRequest('/api/sync/pull', { cookie }));
    expect(unauthPull.status).toBe(401);
  });

  it('merges multi-device conflicts deterministically on /api/sync/push & /api/sync/pull', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'MultiDevice', password: 'password-123', initialRating: 1200 },
      }),
    );
    const cookie = extractCookiePair(reg);
    const regData = (await reg.json()) as AuthResponse;
    const baseTime = regData.serverTime;

    // Device A pushes progress
    const deviceAProfile = createSampleProfile({
      id: regData.user.id,
      nickname: regData.user.nickname,
      isGuest: false,
      updatedAt: baseTime + 1000,
      glicko: { rating: 1320, rd: 150, volatility: 0.06, lastUpdatedAt: baseTime + 1000 },
      streak: 4,
      bestStreak: 8,
      totalSolved: 30,
      totalAttempted: 40,
      rushRecords: { '3m': 15, '5m': 10, survival: 12 },
      dailyCompleted: {
        '2026-04-01': 'failed',
        '2026-04-02': 'solved',
      },
      bucketCursors: { r_1200: 20, r_1300: 5 },
      themeCursors: { fork: 12 },
      preferences: {
        autoAdvance: true,
        autoAdvanceDelayMs: 700,
        boardTheme: 'ardosia',
        soundEnabled: true,
        showCoordinates: false,
      },
    });

    const pushA = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: deviceAProfile,
          seen: [
            { puzzleId: 'shared_1', status: 'failed', updatedAt: baseTime + 1000 },
            { puzzleId: 'only_a', status: 'solved', updatedAt: baseTime + 1000 },
          ],
          mistakes: [
            createSampleMistake({
              puzzleId: 'shared_m',
              failCount: 3,
              successStreak: 0,
              box: 0,
              mastered: false,
              lastFailedAt: baseTime + 1000,
              updatedAt: baseTime + 1000,
            }),
          ],
          clientSyncAt: baseTime + 1000,
        },
      }),
    );
    expect(pushA.status).toBe(200);
    const pushAData = (await pushA.json()) as SyncPullResponse;

    // Ensure pushB receives a strictly newer server_updated_at watermark than pushA
    await new Promise((r) => setTimeout(r, 10));

    // Device B pushes concurrent offline progress with different cursors, records, and newer glicko
    const deviceBProfile = createSampleProfile({
      id: regData.user.id,
      nickname: regData.user.nickname,
      isGuest: false,
      updatedAt: baseTime + 2000,
      glicko: { rating: 1355, rd: 140, volatility: 0.06, lastUpdatedAt: baseTime + 2000 },
      streak: 1,
      bestStreak: 6,
      totalSolved: 28,
      totalAttempted: 45,
      rushRecords: { '3m': 11, '5m': 21, survival: 19 },
      dailyCompleted: {
        '2026-04-01': 'solved', // solved wins tie/merge over failed!
        '2026-04-03': 'failed',
      },
      bucketCursors: { r_1200: 12, r_1400: 9 },
      themeCursors: { fork: 7, pin: 4 },
      preferences: {
        autoAdvance: false,
        autoAdvanceDelayMs: 900,
        boardTheme: 'clube',
        soundEnabled: true,
        showCoordinates: true,
      },
    });

    const pushB = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: deviceBProfile,
          seen: [
            { puzzleId: 'shared_1', status: 'solved', updatedAt: baseTime + 1000 }, // tie -> solved wins
            { puzzleId: 'only_b', status: 'solved', updatedAt: baseTime + 2000 },
          ],
          mistakes: [
            createSampleMistake({
              puzzleId: 'shared_m',
              failCount: 1,
              successStreak: 2,
              box: 2,
              mastered: false,
              lastFailedAt: baseTime + 500,
              updatedAt: baseTime + 2000,
            }),
            createSampleMistake({
              puzzleId: 'only_b_m',
              box: 1,
              updatedAt: baseTime + 2000,
            }),
          ],
          clientSyncAt: baseTime + 2000,
        },
      }),
    );

    expect(pushB.status).toBe(200);
    const merged = (await pushB.json()) as SyncPullResponse;

    expect(merged.profile.glicko.rating).toBe(1355);
    expect(merged.profile.streak).toBe(1); // newer updatedAt
    expect(merged.profile.bestStreak).toBe(8); // Math.max
    expect(merged.profile.totalSolved).toBe(30); // Math.max
    expect(merged.profile.totalAttempted).toBe(45); // Math.max
    expect(merged.profile.rushRecords).toEqual({ '3m': 15, '5m': 21, survival: 19 });
    expect(merged.profile.bucketCursors).toEqual({ r_1200: 20, r_1300: 5, r_1400: 9 });
    expect(merged.profile.themeCursors).toEqual({ fork: 12, pin: 4 });
    expect(merged.profile.dailyCompleted).toEqual({
      '2026-04-01': 'solved',
      '2026-04-02': 'solved',
      '2026-04-03': 'failed',
    });
    expect(merged.profile.preferences.boardTheme).toBe('clube');

    const seenMap = new Map(merged.seen.map((s) => [s.puzzleId, s]));
    expect(seenMap.size).toBe(3);
    expect(seenMap.get('shared_1')?.status).toBe('solved');
    expect(seenMap.get('only_a')?.status).toBe('solved');
    expect(seenMap.get('only_b')?.status).toBe('solved');

    const mistakeMap = new Map(merged.mistakes.map((m) => [m.puzzleId, m]));
    expect(mistakeMap.size).toBe(2);
    expect(mistakeMap.get('shared_m')?.box).toBe(2); // newer updatedAt wins
    expect(mistakeMap.get('shared_m')?.successStreak).toBe(2);
    expect(mistakeMap.get('shared_m')?.failCount).toBe(3); // GREATEST preserved!
    expect(mistakeMap.get('shared_m')?.lastFailedAt).toBe(baseTime + 1000); // GREATEST preserved!

    // Pull with pushA's serverTime watermark returns only rows written/updated after pushA
    const pullDelta = await handleApiRequest(
      makeRequest(`/api/sync/pull?since=${pushAData.serverTime}`, { cookie }),
    );
    expect(pullDelta.status).toBe(200);
    const delta = (await pullDelta.json()) as SyncPullResponse;
    expect(delta.seen.map((s) => s.puzzleId).sort()).toEqual(['only_b', 'shared_1']);
    expect(delta.mistakes.map((m) => m.puzzleId).sort()).toEqual(['only_b_m', 'shared_m']);
  });

  it('rejects payloads > 500 items, Origin mismatch (403), bad Content-Type (415), and sets Cache-Control: no-store', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'SecurityUser', password: 'password-123' },
      }),
    );
    const cookie = extractCookiePair(reg);
    const regData = (await reg.json()) as AuthResponse;

    // Origin mismatch -> 403
    const crossOrigin = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        headers: { Origin: 'https://evil.example.com' },
        body: { profile: regData.profile, seen: [], mistakes: [], clientSyncAt: Date.now() },
      }),
    );
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.get('cache-control')).toBe('no-store');

    // Wrong Content-Type -> 415
    const wrongCt = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        headers: { 'Content-Type': 'text/plain' },
        rawBody: '{}',
      }),
    );
    expect(wrongCt.status).toBe(415);
    expect(wrongCt.headers.get('cache-control')).toBe('no-store');

    // > 500 seen items -> 400
    const tooManySeen = Array.from({ length: 501 }, (_, idx) => ({
      puzzleId: `p_${idx}`,
      status: 'solved' as const,
      updatedAt: Date.now(),
    }));
    const capSeenRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: tooManySeen,
          mistakes: [],
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(capSeenRes.status).toBe(400);

    // > 500 mistakes items -> 400
    const tooManyMistakes = Array.from({ length: 501 }, (_, idx) =>
      createSampleMistake({ puzzleId: `m_${idx}` }),
    );
    const capMistakesRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: [],
          mistakes: tooManyMistakes,
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(capMistakesRes.status).toBe(400);

    // Out-of-range rating -> 400
    const badProfileRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: {
            ...regData.profile,
            glicko: { ...regData.profile.glicko, rating: 9999 },
          },
          seen: [],
          mistakes: [],
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(badProfileRes.status).toBe(400);

    // Out-of-range mistake box -> 400
    const badBoxRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: [],
          mistakes: [createSampleMistake({ box: 5 as unknown as 0 })],
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(badBoxRes.status).toBe(400);

    // Oversized body (> 512 KB) -> 413
    const oversizedRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        rawBody: JSON.stringify({ pad: 'a'.repeat(513 * 1024) }),
      }),
    );
    expect(oversizedRes.status).toBe(413);
    expect(oversizedRes.headers.get('cache-control')).toBe('no-store');

    // Invalid since param -> 400
    const badSinceRes = await handleApiRequest(
      makeRequest('/api/sync/pull?since=-5', { cookie }),
    );
    expect(badSinceRes.status).toBe(400);
  });

  it('clears nickname failure counter after successful login without clearing IP counter', async () => {
    await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ResetUser', password: 'good-password' },
        headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
      }),
    );

    for (let i = 0; i < 6; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'ResetUser', password: 'wrong-password' },
          headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
        }),
      );
      expect(bad.status).toBe(401);
    }

    const ok = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'ResetUser', password: 'good-password' },
        headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
      }),
    );
    expect(ok.status).toBe(200);

    // Nickname counter was cleared: 6 wrong attempts from a different IP still get 401 (not 429)
    for (let i = 0; i < 6; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'ResetUser', password: 'wrong-password' },
          headers: { 'x-vercel-forwarded-for': '203.0.113.51' },
        }),
      );
      expect(bad.status).toBe(401);
    }

    // Original IP counter was NOT cleared: 2 more failures from 203.0.113.50 reach 8 and lock the IP
    for (let i = 0; i < 2; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'ResetUser', password: 'wrong-password' },
          headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
        }),
      );
      expect(bad.status).toBe(401);
    }
    const locked = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'ResetUser', password: 'good-password' },
        headers: { 'x-vercel-forwarded-for': '203.0.113.50' },
      }),
    );
    expect(locked.status).toBe(429);
  });

  it('fails fast with generic 500 when VERCEL is set without DATABASE_URL or POSTGRES_URL', async () => {
    setDbOverrideForTests(null);
    const prevVercel = process.env.VERCEL;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPgUrl = process.env.POSTGRES_URL;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      process.env.VERCEL = '1';
      delete process.env.DATABASE_URL;
      delete process.env.POSTGRES_URL;

      const res = await handleApiRequest(makeRequest('/api/health'));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Serviço temporariamente indisponível.');
      expect(body.error).not.toContain('Vercel');
      expect(body.error).not.toContain('Database not configured');
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevPgUrl === undefined) delete process.env.POSTGRES_URL;
      else process.env.POSTGRES_URL = prevPgUrl;
      setDbOverrideForTests(activeDb);
    }
  });

  it('H1: preserves Leitner 21-day nextReviewAt across push/pull and caps distant future (> 365 days)', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'LeitnerUser', password: 'password-123' },
      }),
    );
    const cookie = extractCookiePair(reg);
    const regData = (await reg.json()) as AuthResponse;

    const now = Date.now();
    const twentyOneDaysMs = 21 * 24 * 60 * 60 * 1000;
    const expectedNextReview = now + twentyOneDaysMs;
    const absurdFuture = now + 5000 * 24 * 60 * 60 * 1000;

    const pushRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: [],
          mistakes: [
            createSampleMistake({
              puzzleId: 'm_leitner_21d',
              box: 4,
              successStreak: 4,
              nextReviewAt: expectedNextReview,
              lastFailedAt: now - 10_000,
              updatedAt: now,
            }),
            createSampleMistake({
              puzzleId: 'm_absurd_future',
              box: 3,
              successStreak: 3,
              nextReviewAt: absurdFuture,
              lastFailedAt: absurdFuture,
              updatedAt: absurdFuture,
            }),
          ],
          clientSyncAt: now,
        },
      }),
    );
    expect(pushRes.status).toBe(200);
    const pushed = (await pushRes.json()) as SyncPullResponse;

    const pullRes = await handleApiRequest(makeRequest('/api/sync/pull?since=0', { cookie }));
    expect(pullRes.status).toBe(200);
    const pulled = (await pullRes.json()) as SyncPullResponse;

    const byId = new Map(pulled.mistakes.map((m) => [m.puzzleId, m]));
    expect(byId.get('m_leitner_21d')?.nextReviewAt).toBe(expectedNextReview);

    const capped = byId.get('m_absurd_future');
    expect(capped).toBeDefined();
    expect(capped!.nextReviewAt).toBeLessThanOrEqual(pushed.serverTime + MAX_REVIEW_HORIZON_MS);
    expect(capped!.nextReviewAt).toBeGreaterThan(pushed.serverTime + 360 * 24 * 60 * 60 * 1000);
    // Past/event timestamps remain capped to +5 minutes future skew
    expect(capped!.updatedAt).toBeLessThanOrEqual(pushed.serverTime + 5 * 60 * 1000);
    expect(capped!.lastFailedAt).toBeLessThanOrEqual(pushed.serverTime + 5 * 60 * 1000);
  });

  it('H5 (Clock Skew): Device B pulling with since=tBeforePush receives rows pushed with client clocks 60s behind', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'SkewUser', password: 'password-123' },
      }),
    );
    const cookie = extractCookiePair(reg);
    const regData = (await reg.json()) as AuthResponse;

    const tBeforePush = regData.serverTime;
    await new Promise((r) => setTimeout(r, 10));

    const skewedClientTs = Date.now() - 60_000; // Device A clock is 60s in the past
    const pushRes = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: {
            ...regData.profile,
            updatedAt: skewedClientTs,
          },
          seen: [{ puzzleId: 'skew_seen_1', status: 'solved', updatedAt: skewedClientTs }],
          mistakes: [
            createSampleMistake({
              puzzleId: 'skew_mistake_1',
              lastFailedAt: skewedClientTs,
              updatedAt: skewedClientTs,
              nextReviewAt: skewedClientTs + 86_400_000,
            }),
          ],
          clientSyncAt: skewedClientTs,
        },
      }),
    );
    expect(pushRes.status).toBe(200);

    // Device B pulls since tBeforePush -> must still receive both rows via server_updated_at
    const pullRes = await handleApiRequest(
      makeRequest(`/api/sync/pull?since=${tBeforePush}`, { cookie }),
    );
    expect(pullRes.status).toBe(200);
    const pulled = (await pullRes.json()) as SyncPullResponse;

    expect(pulled.seen).toEqual([
      { puzzleId: 'skew_seen_1', status: 'solved', updatedAt: skewedClientTs },
    ]);
    expect(pulled.mistakes.map((m) => m.puzzleId)).toEqual(['skew_mistake_1']);
    expect(pulled.mistakes[0].updatedAt).toBe(skewedClientTs);
  });

  it('H5 (Delta Push Response): POST /api/sync/push with since returns only rows with server_updated_at > since', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'DeltaPushUser', password: 'password-123' },
      }),
    );
    const cookie = extractCookiePair(reg);
    const regData = (await reg.json()) as AuthResponse;

    const t1 = Date.now();
    const push1 = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: [{ puzzleId: 'old_seen', status: 'solved', updatedAt: t1 }],
          mistakes: [createSampleMistake({ puzzleId: 'old_mistake', updatedAt: t1 })],
          clientSyncAt: t1,
        },
      }),
    );
    expect(push1.status).toBe(200);
    const push1Data = (await push1.json()) as SyncPullResponse;

    await new Promise((r) => setTimeout(r, 10));

    const t2 = Date.now();
    const push2 = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: { ...push1Data.profile, updatedAt: t2 },
          seen: [{ puzzleId: 'new_seen', status: 'failed', updatedAt: t2 }],
          mistakes: [createSampleMistake({ puzzleId: 'new_mistake', updatedAt: t2 })],
          since: push1Data.serverTime,
          clientSyncAt: t2,
        },
      }),
    );
    expect(push2.status).toBe(200);
    const push2Data = (await push2.json()) as SyncPullResponse;
    expect(push2Data.seen.map((s) => s.puzzleId)).toEqual(['new_seen']);
    expect(push2Data.mistakes.map((m) => m.puzzleId)).toEqual(['new_mistake']);

    // Backward compatibility: omitting since returns full rows
    const pushFull = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: push2Data.profile,
          seen: [],
          mistakes: [],
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(pushFull.status).toBe(200);
    const pushFullData = (await pushFull.json()) as SyncPullResponse;
    expect(pushFullData.seen.map((s) => s.puzzleId).sort()).toEqual(['new_seen', 'old_seen']);
    expect(pushFullData.mistakes.map((m) => m.puzzleId).sort()).toEqual([
      'new_mistake',
      'old_mistake',
    ]);

    // Invalid since in push body -> 400
    const badSincePush = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: push2Data.profile,
          seen: [],
          mistakes: [],
          since: -1,
          clientSyncAt: Date.now(),
        },
      }),
    );
    expect(badSincePush.status).toBe(400);
  });

  it('H5 (Zero-downtime Migration): backfills server_updated_at on legacy tables without the column', async () => {
    const rawPg = await PGlite.create();
    const legacyClient: DbClient = {
      kind: 'pglite',
      async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
        const result = await rawPg.query<T>(sql, params);
        return { rows: result.rows };
      },
      async transaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
        return rawPg.transaction(async (rawTx) =>
          fn({
            async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
              const result = await rawTx.query<R>(sql, params);
              return { rows: result.rows };
            },
          }),
        );
      },
      async close() {
        await rawPg.close();
      },
    };

    try {
      await legacyClient.query(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          nickname TEXT NOT NULL,
          nickname_norm TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at BIGINT NOT NULL
        )
      `);
      await legacyClient.query(`
        CREATE TABLE seen_puzzles (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          puzzle_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('solved', 'failed')),
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (user_id, puzzle_id)
        )
      `);
      await legacyClient.query(`
        CREATE TABLE mistake_queue (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          puzzle_id TEXT NOT NULL,
          bucket_key TEXT NOT NULL,
          puzzle_rating INTEGER NOT NULL,
          themes JSONB NOT NULL DEFAULT '[]'::jsonb,
          fail_count INTEGER NOT NULL DEFAULT 1,
          success_streak INTEGER NOT NULL DEFAULT 0,
          box SMALLINT NOT NULL DEFAULT 0 CHECK (box BETWEEN 0 AND 4),
          mastered BOOLEAN NOT NULL DEFAULT FALSE,
          next_review_at BIGINT NOT NULL,
          last_failed_at BIGINT NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (user_id, puzzle_id)
        )
      `);

      const legacyTs = 1_710_000_000_000;
      await legacyClient.query(
        `INSERT INTO users (id, nickname, nickname_norm, password_hash, created_at)
         VALUES ('u1', 'Legacy', 'legacy', 'scrypt$00$00', $1)`,
        [legacyTs],
      );
      await legacyClient.query(
        `INSERT INTO seen_puzzles (user_id, puzzle_id, status, updated_at)
         VALUES ('u1', 'p_legacy', 'solved', $1)`,
        [legacyTs],
      );
      await legacyClient.query(
        `INSERT INTO mistake_queue (
           user_id, puzzle_id, bucket_key, puzzle_rating, themes,
           fail_count, success_streak, box, mastered,
           next_review_at, last_failed_at, updated_at
         ) VALUES ('u1', 'm_legacy', 'r_1200', 1200, '[]'::jsonb, 1, 0, 0, FALSE, $1, $1, $1)`,
        [legacyTs],
      );

      await ensureSchema(legacyClient);
      // Calling ensureSchema again is idempotent
      await ensureSchema(legacyClient);

      const seenRow = await legacyClient.query<{ server_updated_at: number | string }>(
        `SELECT server_updated_at FROM seen_puzzles WHERE user_id = 'u1' AND puzzle_id = 'p_legacy'`,
      );
      const mistakeRow = await legacyClient.query<{ server_updated_at: number | string }>(
        `SELECT server_updated_at FROM mistake_queue WHERE user_id = 'u1' AND puzzle_id = 'm_legacy'`,
      );
      expect(Number(seenRow.rows[0].server_updated_at)).toBe(legacyTs);
      expect(Number(mistakeRow.rows[0].server_updated_at)).toBe(legacyTs);
    } finally {
      await legacyClient.close?.();
    }
  });

  it('H6 (IP Rate Limit): throwaway account login does NOT reset IP failure counter', async () => {
    const attackerIp = '198.51.100.77';

    // Register target account A and throwaway account B
    const regA = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'TargetAccount', password: 'target-secret' },
        headers: { 'x-vercel-forwarded-for': '198.51.100.10' },
      }),
    );
    expect(regA.status).toBe(201);

    const regB = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ThrowawayAcct', password: 'throwaway-secret' },
        headers: { 'x-vercel-forwarded-for': '198.51.100.11' },
      }),
    );
    expect(regB.status).toBe(201);

    // 7 failed login attempts from attackerIp against TargetAccount
    for (let i = 0; i < 7; i += 1) {
      const fail = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'TargetAccount', password: `wrong-guess-${i}` },
          headers: { 'x-vercel-forwarded-for': attackerIp },
        }),
      );
      expect(fail.status).toBe(401);
    }

    // Attacker logs into their own throwaway account from the same IP to try resetting IP rate limit
    const throwawayLogin = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'ThrowawayAcct', password: 'throwaway-secret' },
        headers: { 'x-vercel-forwarded-for': attackerIp },
      }),
    );
    expect(throwawayLogin.status).toBe(200);

    // 8th failure from attackerIp against TargetAccount locks attackerIp
    const eighthFail = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'TargetAccount', password: 'wrong-guess-8' },
        headers: { 'x-vercel-forwarded-for': attackerIp },
      }),
    );
    expect(eighthFail.status).toBe(401);

    // Next attempt from attackerIp is blocked with HTTP 429
    const blocked = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'TargetAccount', password: 'target-secret' },
        headers: { 'x-vercel-forwarded-for': attackerIp },
      }),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('H6 (Trusted IP Extraction): prefers x-vercel-forwarded-for, x-real-ip, cf-connecting-ip, then rightmost x-forwarded-for', () => {
    const withVercel = makeRequest('/api/health', {
      headers: {
        'x-vercel-forwarded-for': '198.51.100.1',
        'x-real-ip': '198.51.100.2',
        'cf-connecting-ip': '198.51.100.3',
        'x-forwarded-for': '203.0.113.99, 198.51.100.4',
      },
    });
    expect(extractClientIp(withVercel)).toBe('198.51.100.1');

    const withRealIp = makeRequest('/api/health', {
      headers: {
        'x-real-ip': '198.51.100.2',
        'cf-connecting-ip': '198.51.100.3',
        'x-forwarded-for': '203.0.113.99, 198.51.100.4',
      },
    });
    expect(extractClientIp(withRealIp)).toBe('198.51.100.2');

    const withCf = makeRequest('/api/health', {
      headers: {
        'cf-connecting-ip': '198.51.100.3',
        'x-forwarded-for': '203.0.113.99, 198.51.100.4',
      },
    });
    expect(extractClientIp(withCf)).toBe('198.51.100.3');

    const withSpoofedXff = makeRequest('/api/health', {
      headers: {
        'x-forwarded-for': '1.2.3.4, 203.0.113.42',
      },
    });
    expect(extractClientIp(withSpoofedXff)).toBe('203.0.113.42');

    const withSingleXff = makeRequest('/api/health', {
      headers: {
        'x-forwarded-for': '203.0.113.55',
      },
    });
    expect(extractClientIp(withSingleXff)).toBe('203.0.113.55');

    const withoutHeaders = makeRequest('/api/health');
    expect(extractClientIp(withoutHeaders)).toBe('unknown');
  });

  it('H6 (Versioned Scrypt & Legacy Compat): hashes with scrypt$32768$8$1, verifies legacy 3-part hashes, and rejects DoS parameters', async () => {
    const newHash = await hashPassword('knight-fork-42');
    const parts = newHash.split('$');
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(['scrypt', '32768', '8', '1']);
    expect(await verifyPassword('knight-fork-42', newHash)).toBe(true);
    expect(await verifyPassword('wrong-password', newHash)).toBe(false);

    // Construct a legacy 3-part hash (N=16384, r=8, p=1) and verify backward compatibility
    const legacySalt = 'aabbccddeeff00112233445566778899';
    const legacyDerived = await new Promise<Buffer>((resolveHash, rejectHash) => {
      scryptCallback(
        'legacy-pin-99',
        legacySalt,
        64,
        { N: 16384, r: 8, p: 1 },
        (err, key) => {
          if (err) rejectHash(err);
          else resolveHash(key);
        },
      );
    });
    const legacyHash = `scrypt$${legacySalt}$${legacyDerived.toString('hex')}`;
    expect(await verifyPassword('legacy-pin-99', legacyHash)).toBe(true);
    expect(await verifyPassword('wrong-legacy', legacyHash)).toBe(false);

    // Reject untrusted DoS / out-of-bounds scrypt parameters cleanly
    const dummyHex = '00'.repeat(64);
    expect(await verifyPassword('test-pass', `scrypt$1048576$8$1$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', `scrypt$1024$8$1$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', `scrypt$30000$8$1$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', `scrypt$32768$64$1$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', `scrypt$32768$8$9$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', `scrypt$65536$8$1$${legacySalt}$${dummyHex}`)).toBe(
      false,
    );
    expect(await verifyPassword('test-pass', 'scrypt$bad$format$only$five')).toBe(false);
  });

  it('H6 (Pruning Hygiene): GET /api/auth/me stays pure read and pruneStaleAuthAttempts removes only expired rows', async () => {
    const reg = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'PruneCheckUser', password: 'password-123' },
      }),
    );
    const regData = (await reg.json()) as AuthResponse;

    const now = Date.now();
    // Insert an expired session directly into DB
    await activeDb!.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
       VALUES ('expired_hash_1', $1, $2, $3)`,
      [regData.user.id, now - 10_000, now - 100_000],
    );

    // Calling GET /api/auth/me must NOT delete unrelated expired sessions (no write-on-read)
    const meRes = await handleApiRequest(makeRequest('/api/auth/me'));
    expect(meRes.status).toBe(200);
    const remainingExpired = await activeDb!.query<{ token_hash: string }>(
      `SELECT token_hash FROM sessions WHERE token_hash = 'expired_hash_1'`,
    );
    expect(remainingExpired.rows).toHaveLength(1);

    // Seed stale vs active auth_attempts and test pruneStaleAuthAttempts
    await activeDb!.query(
      `INSERT INTO auth_attempts (key, attempts, window_start, locked_until)
       VALUES
         ('ip:stale', 3, $1, 0),
         ('ip:locked', 8, $1, $2),
         ('ip:recent', 2, $3, 0)`,
      [now - RATE_LIMIT_WINDOW_MS * 3, now + 60_000, now - 1000],
    );

    await pruneStaleAuthAttempts(activeDb!, now);

    const { rows: attemptRows } = await activeDb!.query<{ key: string }>(
      'SELECT key FROM auth_attempts ORDER BY key ASC',
    );
    expect(attemptRows.map((r) => r.key)).toEqual(['ip:locked', 'ip:recent']);
  });

  it('Combined Batch Cap: rejects 300 seen + 250 mistakes (550 combined) with 400 on /api/sync/push and /api/auth/register', async () => {
    const now = Date.now();
    const seen300: SeenDelta[] = Array.from({ length: 300 }, (_, i) => ({
      puzzleId: `cap_s_${i}`,
      status: 'solved',
      updatedAt: now,
    }));
    const mistakes250: MistakeEntry[] = Array.from({ length: 250 }, (_, i) =>
      createSampleMistake({ puzzleId: `cap_m_${i}`, updatedAt: now }),
    );

    // Register with 550 combined guest items -> 400
    const regOversized = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: {
          nickname: 'CombinedCapReg',
          password: 'password-123',
          guestData: {
            profile: createSampleProfile({ updatedAt: now }),
            seen: seen300,
            mistakes: mistakes250,
          },
        },
      }),
    );
    expect(regOversized.status).toBe(400);

    // Register cleanly, then test /api/sync/push with 550 combined -> 400
    const regOk = await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'CombinedCapPush', password: 'password-123' },
      }),
    );
    expect(regOk.status).toBe(201);
    const cookie = extractCookiePair(regOk);
    const regData = (await regOk.json()) as AuthResponse;

    const pushOversized = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: seen300,
          mistakes: mistakes250,
          clientSyncAt: now,
        },
      }),
    );
    expect(pushOversized.status).toBe(400);

    // Exact boundary (250 + 250 = 500) succeeds with 200
    const pushBoundary = await handleApiRequest(
      makeRequest('/api/sync/push', {
        cookie,
        body: {
          profile: regData.profile,
          seen: seen300.slice(0, 250),
          mistakes: mistakes250,
          clientSyncAt: now,
        },
      }),
    );
    expect(pushBoundary.status).toBe(200);
  });

  it('H3: enforces strict Postgres TLS, 8s query/statement timeouts, read-only retry guard, and Vercel security/cache headers', () => {
    const neonConfig = buildPgPoolConfig(
      'postgres://user:pass@ep-cool-123.us-east-2.aws.neon.tech/neondb?sslmode=require',
    );
    expect(neonConfig.ssl).toEqual({ rejectUnauthorized: true });
    expect(neonConfig.statement_timeout).toBe(8000);
    expect(neonConfig.query_timeout).toBe(8000);

    const localConfig = buildPgPoolConfig('postgres://user:pass@localhost:5432/pchess');
    expect(localConfig.ssl).toBeUndefined();
    expect(localConfig.statement_timeout).toBe(8000);
    expect(localConfig.query_timeout).toBe(8000);

    const disabledSslConfig = buildPgPoolConfig(
      'postgres://user:pass@db.example.com:5432/pchess?sslmode=disable',
    );
    expect(disabledSslConfig.ssl).toBeUndefined();

    expect(isReadOnlyQuery('  SELECT 1')).toBe(true);
    expect(isReadOnlyQuery('\nselect id from users')).toBe(true);
    expect(isReadOnlyQuery('INSERT INTO sessions VALUES ($1)')).toBe(false);
    expect(isReadOnlyQuery('UPDATE profiles SET rating = 1200')).toBe(false);
    expect(isReadOnlyQuery('DELETE FROM sessions')).toBe(false);

    const vercelConfig = JSON.parse(
      readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'),
    ) as {
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };

    const globalRule = vercelConfig.headers.find((r) => r.source === '/(.*)');
    expect(globalRule).toBeDefined();
    const globalHeaders = Object.fromEntries(globalRule!.headers.map((h) => [h.key, h.value]));
    expect(globalHeaders['Strict-Transport-Security']).toBe(
      'max-age=63072000; includeSubDomains; preload',
    );
    expect(globalHeaders['X-Content-Type-Options']).toBe('nosniff');
    expect(globalHeaders['X-Frame-Options']).toBe('DENY');
    expect(globalHeaders['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(globalHeaders['Permissions-Policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(globalHeaders['Content-Security-Policy']).toContain("default-src 'self'");
    expect(globalHeaders['Content-Security-Policy']).toContain("'wasm-unsafe-eval'");
    expect(globalHeaders['Content-Security-Policy']).toContain("frame-ancestors 'none'");

    const engineRule = vercelConfig.headers.find((r) => r.source === '/engine/(.*)');
    expect(engineRule).toBeDefined();
    const engineCache = engineRule!.headers.find((h) => h.key === 'Cache-Control');
    expect(engineCache?.value).toBe('public, max-age=86400, stale-while-revalidate=604800');
  });
});
