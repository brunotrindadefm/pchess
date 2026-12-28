import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { handleApiRequest } from '../../api/index';
import {
  createMemoryTestDb,
  type DbClient,
  setDbOverrideForTests,
} from '../../api/_lib/db';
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

    // Pull with since watermark returns only newer items
    const pullDelta = await handleApiRequest(
      makeRequest(`/api/sync/pull?since=${baseTime + 1500}`, { cookie }),
    );
    expect(pullDelta.status).toBe(200);
    const delta = (await pullDelta.json()) as SyncPullResponse;
    expect(delta.seen.map((s) => s.puzzleId)).toEqual(['only_b']);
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

  it('clears failed login counter after a successful login', async () => {
    await handleApiRequest(
      makeRequest('/api/auth/register', {
        body: { nickname: 'ResetUser', password: 'good-password' },
        headers: { 'x-forwarded-for': '203.0.113.50' },
      }),
    );

    for (let i = 0; i < 6; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'ResetUser', password: 'wrong-password' },
          headers: { 'x-forwarded-for': '203.0.113.50' },
        }),
      );
      expect(bad.status).toBe(401);
    }

    const ok = await handleApiRequest(
      makeRequest('/api/auth/login', {
        body: { nickname: 'ResetUser', password: 'good-password' },
        headers: { 'x-forwarded-for': '203.0.113.50' },
      }),
    );
    expect(ok.status).toBe(200);

    // After reset, another 6 wrong attempts should still be 401 (not 429)
    for (let i = 0; i < 6; i += 1) {
      const bad = await handleApiRequest(
        makeRequest('/api/auth/login', {
          body: { nickname: 'ResetUser', password: 'wrong-password' },
          headers: { 'x-forwarded-for': '203.0.113.50' },
        }),
      );
      expect(bad.status).toBe(401);
    }
  });

  it('fails fast with 500 when VERCEL is set without DATABASE_URL or POSTGRES_URL', async () => {
    setDbOverrideForTests(null);
    const prevVercel = process.env.VERCEL;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPgUrl = process.env.POSTGRES_URL;
    try {
      process.env.VERCEL = '1';
      delete process.env.DATABASE_URL;
      delete process.env.POSTGRES_URL;

      const res = await handleApiRequest(makeRequest('/api/health'));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain('Database not configured on Vercel');
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevPgUrl === undefined) delete process.env.POSTGRES_URL;
      else process.env.POSTGRES_URL = prevPgUrl;
      setDbOverrideForTests(activeDb);
    }
  });
});
