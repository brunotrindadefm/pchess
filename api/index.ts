import { randomUUID } from 'node:crypto';
import type { AuthResponse, SyncPullResponse } from '../src/types/auth';
import type { InitialRatingOption, PlayerProfile } from '../src/types/profile';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSession,
  deleteSession,
  extractClientIp,
  generateSeed,
  getAuthenticatedSession,
  hashPassword,
  pickAvatarColor,
  pruneExpiredSessions,
  readJsonBodyWithLimit,
  validateJsonContentType,
  validateNickname,
  validateOriginMatchesHost,
  validatePassword,
  verifyPassword,
} from './_lib/auth.js';
import { DatabaseConfigError, type DbClient, getDb } from './_lib/db.js';
import {
  batchUpsertMistakes,
  batchUpsertSeen,
  DEFAULT_DATASET_VERSION,
  DEFAULT_PREFERENCES,
  DEFAULT_RUSH_RECORDS,
  isInitialRating,
  mergeProfile,
  type MistakeDbRow,
  mistakeRowToEntry,
  type ProfileDbRow,
  profileRowToPlayerProfile,
  saveProfile,
  type SeenDbRow,
  seenRowToDelta,
  validateCombinedBatchSize,
  validateMistakesBatch,
  validateProfileInput,
  validateSeenBatch,
} from './_lib/merge.js';
import {
  checkAuthRateLimit,
  clearAuthFailures,
  pruneStaleAuthAttempts,
  recordAuthFailure,
} from './_lib/rate-limit.js';

// Valid dummy scrypt hash (matching current cost format) used to equalize timing when nickname does not exist.
const DUMMY_PASSWORD_HASH =
  'scrypt$32768$8$1$00112233445566778899aabbccddeeff$' + '00'.repeat(64);

const AUTH_PRUNE_PROBABILITY = 0.05;

async function maybePruneAuthTables(db: DbClient, now: number): Promise<void> {
  if (Math.random() >= AUTH_PRUNE_PROBABILITY) return;
  await Promise.all([
    pruneExpiredSessions(db, now),
    pruneStaleAuthAttempts(db, now),
  ]).catch(() => {
    // Non-fatal probabilistic cleanup.
  });
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, value);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: string }).code === '23505';
}

function buildFreshProfile(params: {
  userId: string;
  nickname: string;
  createdAt: number;
  initialRating: InitialRatingOption;
  avatarColor: string;
  seed: number;
}): PlayerProfile {
  return {
    id: params.userId,
    nickname: params.nickname,
    isGuest: false,
    avatarColor: params.avatarColor,
    seed: params.seed,
    datasetVersion: DEFAULT_DATASET_VERSION,
    createdAt: params.createdAt,
    updatedAt: params.createdAt,
    lastSyncedAt: params.createdAt,
    glicko: {
      rating: params.initialRating,
      rd: 350,
      volatility: 0.06,
      lastUpdatedAt: params.createdAt,
    },
    streak: 0,
    bestStreak: 0,
    totalSolved: 0,
    totalAttempted: 0,
    rushRecords: { ...DEFAULT_RUSH_RECORDS },
    dailyCompleted: {},
    bucketCursors: {},
    themeCursors: {},
    preferences: { ...DEFAULT_PREFERENCES },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export async function handleApiRequest(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    let pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (pathname === '/api' || pathname === '/api/index') {
      const rewritten = url.searchParams.get('__route')?.replace(/^\/+|\/+$/g, '');
      if (rewritten) {
        pathname = `/api/${rewritten}`;
      }
    }
    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Cache-Control': 'no-store',
          Allow: 'GET, POST, OPTIONS',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (method === 'POST') {
      const originError = validateOriginMatchesHost(req);
      if (originError) {
        return jsonResponse({ error: originError }, 403);
      }

      const contentTypeError = validateJsonContentType(req);
      if (contentTypeError) {
        return jsonResponse({ error: contentTypeError }, 415);
      }
    }

    // GET /api/health
    if (pathname === '/api/health') {
      if (method !== 'GET') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'GET, OPTIONS' });
      }
      const db = await getDb();
      await db.query('SELECT 1');
      return jsonResponse({ ok: true, db: db.kind }, 200);
    }

    // POST /api/auth/register
    if (pathname === '/api/auth/register') {
      if (method !== 'POST') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'POST, OPTIONS' });
      }

      const bodyResult = await readJsonBodyWithLimit(req);
      if (!bodyResult.ok) {
        return jsonResponse({ error: bodyResult.error }, bodyResult.status);
      }
      const body = asRecord(bodyResult.data);
      const nickCheck = validateNickname(body.nickname);
      const passCheck = validatePassword(body.password);

      if (!nickCheck.ok) {
        return jsonResponse({ error: nickCheck.error }, 400);
      }
      if (!passCheck.ok) {
        return jsonResponse({ error: passCheck.error }, 400);
      }

      let initialRating: InitialRatingOption = 1200;
      if (body.initialRating !== undefined) {
        if (!isInitialRating(body.initialRating)) {
          return jsonResponse(
            { error: 'Nível inicial inválido. Escolha 800, 1200 ou 1600.' },
            400,
          );
        }
        initialRating = body.initialRating;
      }

      const db = await getDb();
      const now = Date.now();
      await maybePruneAuthTables(db, now);

      const ip = extractClientIp(req);
      const rateStatus = await checkAuthRateLimit(db, ip, nickCheck.nicknameNorm, now);
      if (rateStatus.blocked) {
        return jsonResponse(
          {
            error: 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.',
          },
          429,
          { 'Retry-After': String(rateStatus.retryAfterSec) },
        );
      }

      const rememberMe = body.rememberMe !== false;

      const existingUser = await db.query<{ id: string }>(
        'SELECT id FROM users WHERE nickname_norm = $1 LIMIT 1',
        [nickCheck.nicknameNorm],
      );
      if (existingUser.rows.length > 0) {
        await recordAuthFailure(db, ip, nickCheck.nicknameNorm, now);
        return jsonResponse({ error: 'Este apelido já está em uso.' }, 409);
      }

      const userId = randomUUID();
      const fallbackSeed = generateSeed();
      const fallbackAvatarColor = pickAvatarColor(nickCheck.nicknameNorm);

      let profile: PlayerProfile = buildFreshProfile({
        userId,
        nickname: nickCheck.nickname,
        createdAt: now,
        initialRating,
        avatarColor: fallbackAvatarColor,
        seed: fallbackSeed,
      });
      let guestSeen: ReturnType<typeof seenRowToDelta>[] = [];
      let guestMistakes: ReturnType<typeof mistakeRowToEntry>[] = [];

      if (body.guestData !== undefined && body.guestData !== null) {
        const guestObj = asRecord(body.guestData);
        const profileCheck = validateProfileInput(guestObj.profile, now);
        if (!profileCheck.ok) {
          return jsonResponse({ error: profileCheck.error }, 400);
        }
        const combinedBatchCheck = validateCombinedBatchSize(guestObj.seen, guestObj.mistakes);
        if (!combinedBatchCheck.ok) {
          return jsonResponse({ error: combinedBatchCheck.error }, 400);
        }
        const seenCheck = validateSeenBatch(guestObj.seen, now);
        if (!seenCheck.ok) {
          return jsonResponse({ error: seenCheck.error }, 400);
        }
        const mistakesCheck = validateMistakesBatch(guestObj.mistakes, now);
        if (!mistakesCheck.ok) {
          return jsonResponse({ error: mistakesCheck.error }, 400);
        }

        const g = profileCheck.profile;
        profile = {
          id: userId,
          nickname: nickCheck.nickname,
          isGuest: false,
          avatarColor: g.avatarColor ?? fallbackAvatarColor,
          seed: g.seed ?? fallbackSeed,
          datasetVersion: g.datasetVersion,
          createdAt: now,
          updatedAt: Math.max(g.updatedAt, now),
          lastSyncedAt: now,
          glicko: g.glicko,
          streak: g.streak,
          bestStreak: g.bestStreak,
          totalSolved: g.totalSolved,
          totalAttempted: g.totalAttempted,
          rushRecords: g.rushRecords,
          dailyCompleted: g.dailyCompleted,
          bucketCursors: g.bucketCursors,
          themeCursors: g.themeCursors,
          preferences: g.preferences,
        };
        guestSeen = seenCheck.seen;
        guestMistakes = mistakesCheck.mistakes;
      }

      const passwordHash = await hashPassword(passCheck.password);

      let token: string;
      try {
        const txResult = await db.transaction(async (tx) => {
          await tx.query(
            `INSERT INTO users (id, nickname, nickname_norm, password_hash, created_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [userId, nickCheck.nickname, nickCheck.nicknameNorm, passwordHash, now],
          );
          await saveProfile(tx, profile);
          await batchUpsertSeen(tx, userId, guestSeen, now);
          await batchUpsertMistakes(tx, userId, guestMistakes, now);
          return createSession(tx, userId, rememberMe, now);
        });
        token = txResult.token;
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          await recordAuthFailure(db, ip, nickCheck.nicknameNorm, now);
          return jsonResponse({ error: 'Este apelido já está em uso.' }, 409);
        }
        throw err;
      }

      await clearAuthFailures(db, nickCheck.nicknameNorm);

      const responseBody: AuthResponse = {
        user: {
          id: userId,
          nickname: nickCheck.nickname,
          createdAt: now,
        },
        profile,
        seen: guestSeen,
        mistakes: guestMistakes,
        serverTime: now,
      };

      return jsonResponse(responseBody, 201, {
        'Set-Cookie': buildSessionCookie(token, req, rememberMe),
      });
    }

    // POST /api/auth/login
    if (pathname === '/api/auth/login') {
      if (method !== 'POST') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'POST, OPTIONS' });
      }

      const bodyResult = await readJsonBodyWithLimit(req);
      if (!bodyResult.ok) {
        return jsonResponse({ error: bodyResult.error }, bodyResult.status);
      }
      const body = asRecord(bodyResult.data);

      const db = await getDb();
      const now = Date.now();
      await maybePruneAuthTables(db, now);

      const ip = extractClientIp(req);
      const nickCheck = validateNickname(body.nickname);
      const passCheck = validatePassword(body.password);
      const nicknameNorm = nickCheck.ok ? nickCheck.nicknameNorm : null;

      const rateStatus = await checkAuthRateLimit(db, ip, nicknameNorm, now);
      if (rateStatus.blocked) {
        return jsonResponse(
          {
            error: 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.',
          },
          429,
          { 'Retry-After': String(rateStatus.retryAfterSec) },
        );
      }

      if (!nickCheck.ok || !passCheck.ok) {
        await recordAuthFailure(db, ip, nicknameNorm, now);
        return jsonResponse({ error: 'Apelido ou senha/PIN inválidos.' }, 401);
      }

      const rememberMe = body.rememberMe !== false;

      const { rows: userRows } = await db.query<{
        id: string;
        nickname: string;
        password_hash: string;
        created_at: number | string;
      }>(
        `SELECT id, nickname, password_hash, created_at
         FROM users
         WHERE nickname_norm = $1
         LIMIT 1`,
        [nickCheck.nicknameNorm],
      );

      const userRow = userRows[0];
      if (!userRow) {
        await verifyPassword(passCheck.password, DUMMY_PASSWORD_HASH).catch(() => false);
        await recordAuthFailure(db, ip, nickCheck.nicknameNorm, now);
        return jsonResponse({ error: 'Apelido ou senha/PIN inválidos.' }, 401);
      }

      const validPassword = await verifyPassword(passCheck.password, userRow.password_hash);
      if (!validPassword) {
        await recordAuthFailure(db, ip, nickCheck.nicknameNorm, now);
        return jsonResponse({ error: 'Apelido ou senha/PIN inválidos.' }, 401);
      }

      await clearAuthFailures(db, nickCheck.nicknameNorm);

      const user = {
        id: userRow.id,
        nickname: userRow.nickname,
        createdAt: Number(userRow.created_at),
      };

      const { token } = await createSession(db, user.id, rememberMe, now);
      const { rows: profileRows } = await db.query<ProfileDbRow>(
        'SELECT * FROM profiles WHERE user_id = $1 LIMIT 1',
        [user.id],
      );

      const profile = profileRows[0]
        ? profileRowToPlayerProfile(profileRows[0], user, now)
        : buildFreshProfile({
            userId: user.id,
            nickname: user.nickname,
            createdAt: user.createdAt,
            initialRating: 1200,
            avatarColor: pickAvatarColor(nickCheck.nicknameNorm),
            seed: generateSeed(),
          });

      const responseBody: AuthResponse = {
        user,
        profile,
        serverTime: now,
      };

      return jsonResponse(responseBody, 200, {
        'Set-Cookie': buildSessionCookie(token, req, rememberMe),
      });
    }

    // POST /api/auth/logout
    if (pathname === '/api/auth/logout') {
      if (method !== 'POST') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'POST, OPTIONS' });
      }

      const bodyResult = await readJsonBodyWithLimit(req, { allowEmpty: true });
      if (!bodyResult.ok) {
        return jsonResponse({ error: bodyResult.error }, bodyResult.status);
      }

      const db = await getDb();
      await deleteSession(db, req);
      await maybePruneAuthTables(db, Date.now());

      return jsonResponse({ ok: true }, 200, {
        'Set-Cookie': buildClearSessionCookie(req),
      });
    }

    // GET /api/auth/me
    if (pathname === '/api/auth/me') {
      if (method !== 'GET') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'GET, OPTIONS' });
      }

      const db = await getDb();
      const now = Date.now();

      const session = await getAuthenticatedSession(db, req, now);
      if (!session) {
        return jsonResponse({ authenticated: false, user: null, profile: null }, 200);
      }

      const { rows: profileRows } = await db.query<ProfileDbRow>(
        'SELECT * FROM profiles WHERE user_id = $1 LIMIT 1',
        [session.user.id],
      );

      if (!profileRows[0]) {
        return jsonResponse({ authenticated: false, user: null, profile: null }, 200);
      }

      const profile = profileRowToPlayerProfile(profileRows[0], session.user, now);
      return jsonResponse(
        {
          authenticated: true,
          user: session.user,
          profile,
          serverTime: now,
        },
        200,
      );
    }

    // GET /api/sync/pull
    if (pathname === '/api/sync/pull') {
      if (method !== 'GET') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'GET, OPTIONS' });
      }

      const db = await getDb();
      const now = Date.now();
      const session = await getAuthenticatedSession(db, req, now);
      if (!session) {
        return jsonResponse({ error: 'Não autenticado.' }, 401);
      }

      const sinceRaw = url.searchParams.get('since');
      let since = 0;
      if (sinceRaw !== null && sinceRaw !== '') {
        const parsed = Number(sinceRaw);
        if (!Number.isFinite(parsed) || parsed < 0) {
          return jsonResponse({ error: 'Parâmetro since inválido.' }, 400);
        }
        since = Math.floor(parsed);
      }

      const [{ rows: profileRows }, { rows: seenRows }, { rows: mistakeRows }] = await Promise.all([
        db.query<ProfileDbRow>('SELECT * FROM profiles WHERE user_id = $1 LIMIT 1', [
          session.user.id,
        ]),
        since > 0
          ? db.query<SeenDbRow>(
              `SELECT puzzle_id, status, updated_at
               FROM seen_puzzles
               WHERE user_id = $1 AND server_updated_at > $2
               ORDER BY server_updated_at ASC, updated_at ASC`,
              [session.user.id, since],
            )
          : db.query<SeenDbRow>(
              `SELECT puzzle_id, status, updated_at
               FROM seen_puzzles
               WHERE user_id = $1
               ORDER BY updated_at ASC`,
              [session.user.id],
            ),
        since > 0
          ? db.query<MistakeDbRow>(
              `SELECT puzzle_id, bucket_key, puzzle_rating, themes,
                      fail_count, success_streak, box, mastered,
                      next_review_at, last_failed_at, updated_at
               FROM mistake_queue
               WHERE user_id = $1 AND server_updated_at > $2
               ORDER BY server_updated_at ASC, updated_at ASC`,
              [session.user.id, since],
            )
          : db.query<MistakeDbRow>(
              `SELECT puzzle_id, bucket_key, puzzle_rating, themes,
                      fail_count, success_streak, box, mastered,
                      next_review_at, last_failed_at, updated_at
               FROM mistake_queue
               WHERE user_id = $1
               ORDER BY updated_at ASC`,
              [session.user.id],
            ),
      ]);

      if (!profileRows[0]) {
        return jsonResponse({ error: 'Perfil não encontrado.' }, 404);
      }

      const responseBody: SyncPullResponse = {
        profile: profileRowToPlayerProfile(profileRows[0], session.user, now),
        seen: seenRows.map(seenRowToDelta),
        mistakes: mistakeRows.map(mistakeRowToEntry),
        serverTime: now,
      };

      return jsonResponse(responseBody, 200);
    }

    // POST /api/sync/push
    if (pathname === '/api/sync/push') {
      if (method !== 'POST') {
        return jsonResponse({ error: 'Método não permitido.' }, 405, { Allow: 'POST, OPTIONS' });
      }

      const bodyResult = await readJsonBodyWithLimit(req);
      if (!bodyResult.ok) {
        return jsonResponse({ error: bodyResult.error }, bodyResult.status);
      }

      const db = await getDb();
      const now = Date.now();
      const session = await getAuthenticatedSession(db, req, now);
      if (!session) {
        return jsonResponse({ error: 'Não autenticado.' }, 401);
      }

      const body = asRecord(bodyResult.data);
      const rawSince = body.since;
      let since = 0;
      if (rawSince !== undefined && rawSince !== null) {
        if (typeof rawSince !== 'number' || !Number.isFinite(rawSince) || rawSince < 0) {
          return jsonResponse({ error: 'Parâmetro since inválido.' }, 400);
        }
        since = Math.floor(rawSince);
      }

      const profileCheck = validateProfileInput(body.profile, now);
      if (!profileCheck.ok) {
        return jsonResponse({ error: profileCheck.error }, 400);
      }
      const combinedBatchCheck = validateCombinedBatchSize(body.seen, body.mistakes);
      if (!combinedBatchCheck.ok) {
        return jsonResponse({ error: combinedBatchCheck.error }, 400);
      }
      const seenCheck = validateSeenBatch(body.seen, now);
      if (!seenCheck.ok) {
        return jsonResponse({ error: seenCheck.error }, 400);
      }
      const mistakesCheck = validateMistakesBatch(body.mistakes, now);
      if (!mistakesCheck.ok) {
        return jsonResponse({ error: mistakesCheck.error }, 400);
      }

      const result = await db.transaction<SyncPullResponse>(async (tx) => {
        const { rows: profileRows } = await tx.query<ProfileDbRow>(
          'SELECT * FROM profiles WHERE user_id = $1 FOR UPDATE',
          [session.user.id],
        );

        const existingProfile = profileRows[0]
          ? profileRowToPlayerProfile(profileRows[0], session.user, now)
          : buildFreshProfile({
              userId: session.user.id,
              nickname: session.user.nickname,
              createdAt: session.user.createdAt,
              initialRating: 1200,
              avatarColor: pickAvatarColor(session.user.nickname.toLowerCase()),
              seed: profileCheck.profile.seed ?? generateSeed(),
            });

        const mergedProfile = mergeProfile(existingProfile, profileCheck.profile);
        mergedProfile.lastSyncedAt = now;

        await saveProfile(tx, mergedProfile);
        await batchUpsertSeen(tx, session.user.id, seenCheck.seen, now);
        await batchUpsertMistakes(tx, session.user.id, mistakesCheck.mistakes, now);

        const [{ rows: seenRows }, { rows: mistakeRows }] = await Promise.all([
          since > 0
            ? tx.query<SeenDbRow>(
                `SELECT puzzle_id, status, updated_at
                 FROM seen_puzzles
                 WHERE user_id = $1 AND server_updated_at > $2
                 ORDER BY server_updated_at ASC, updated_at ASC`,
                [session.user.id, since],
              )
            : tx.query<SeenDbRow>(
                `SELECT puzzle_id, status, updated_at
                 FROM seen_puzzles
                 WHERE user_id = $1
                 ORDER BY updated_at ASC`,
                [session.user.id],
              ),
          since > 0
            ? tx.query<MistakeDbRow>(
                `SELECT puzzle_id, bucket_key, puzzle_rating, themes,
                        fail_count, success_streak, box, mastered,
                        next_review_at, last_failed_at, updated_at
                 FROM mistake_queue
                 WHERE user_id = $1 AND server_updated_at > $2
                 ORDER BY server_updated_at ASC, updated_at ASC`,
                [session.user.id, since],
              )
            : tx.query<MistakeDbRow>(
                `SELECT puzzle_id, bucket_key, puzzle_rating, themes,
                        fail_count, success_streak, box, mastered,
                        next_review_at, last_failed_at, updated_at
                 FROM mistake_queue
                 WHERE user_id = $1
                 ORDER BY updated_at ASC`,
                [session.user.id],
              ),
        ]);

        return {
          profile: mergedProfile,
          seen: seenRows.map(seenRowToDelta),
          mistakes: mistakeRows.map(mistakeRowToEntry),
          serverTime: now,
        };
      });

      return jsonResponse(result, 200);
    }

    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (err) {
    if (err instanceof DatabaseConfigError) {
      console.error('[pchess-api] database configuration error:', err.message);
      return jsonResponse({ error: 'Serviço temporariamente indisponível.' }, 500);
    }
    console.error('[pchess-api] unhandled error:', err);
    return jsonResponse({ error: 'Erro interno do servidor.' }, 500);
  }
}

export const GET = handleApiRequest;
export const POST = handleApiRequest;
export const OPTIONS = handleApiRequest;
