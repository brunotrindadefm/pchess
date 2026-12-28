import { sha256Hex } from './auth.js';
import type { DbClient } from './db.js';

export const RATE_LIMIT_MAX_ATTEMPTS = 8;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

interface AuthAttemptRow {
  key: string;
  attempts: number | string;
  window_start: number | string;
  locked_until: number | string;
}

export interface RateLimitStatus {
  blocked: boolean;
  retryAfterSec: number;
}

function ipKey(ip: string): string {
  return `ip:${sha256Hex(ip).slice(0, 32)}`;
}

function nickKey(nicknameNorm: string): string {
  return `nick:${sha256Hex(nicknameNorm).slice(0, 32)}`;
}

export async function checkAuthRateLimit(
  db: DbClient,
  ip: string,
  nicknameNorm: string | null,
  now: number,
): Promise<RateLimitStatus> {
  const keys = [ipKey(ip)];
  if (nicknameNorm) {
    keys.push(nickKey(nicknameNorm));
  }

  const { rows } = await db.query<AuthAttemptRow>(
    `SELECT key, attempts, window_start, locked_until
     FROM auth_attempts
     WHERE key = ANY($1::text[])`,
    [keys],
  );

  let maxLockedUntil = 0;
  for (const row of rows) {
    const lockedUntil = Number(row.locked_until);
    if (lockedUntil > now && lockedUntil > maxLockedUntil) {
      maxLockedUntil = lockedUntil;
    }
  }

  if (maxLockedUntil > now) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((maxLockedUntil - now) / 1000)),
    };
  }

  return { blocked: false, retryAfterSec: 0 };
}

async function incrementKey(db: DbClient, key: string, now: number): Promise<void> {
  const windowCutoff = now - RATE_LIMIT_WINDOW_MS;
  const lockUntil = now + RATE_LIMIT_WINDOW_MS;

  await db.query(
    `INSERT INTO auth_attempts (key, attempts, window_start, locked_until)
     VALUES ($1, 1, $2, 0)
     ON CONFLICT (key) DO UPDATE SET
       attempts = CASE
         WHEN auth_attempts.window_start <= $3 THEN 1
         ELSE auth_attempts.attempts + 1
       END,
       window_start = CASE
         WHEN auth_attempts.window_start <= $3 THEN $2
         ELSE auth_attempts.window_start
       END,
       locked_until = CASE
         WHEN auth_attempts.window_start <= $3 THEN 0
         WHEN auth_attempts.attempts + 1 >= $4 THEN GREATEST(auth_attempts.locked_until, $5)
         ELSE auth_attempts.locked_until
       END`,
    [key, now, windowCutoff, RATE_LIMIT_MAX_ATTEMPTS, lockUntil],
  );
}

export async function recordAuthFailure(
  db: DbClient,
  ip: string,
  nicknameNorm: string | null,
  now: number,
): Promise<void> {
  await incrementKey(db, ipKey(ip), now);
  if (nicknameNorm) {
    await incrementKey(db, nickKey(nicknameNorm), now);
  }
}

export async function clearAuthFailures(
  db: DbClient,
  nicknameNorm: string | null,
): Promise<void> {
  // Never clear the IP failure key on login/register to prevent throwaway-account rate-limit resets.
  if (!nicknameNorm) return;
  await db.query('DELETE FROM auth_attempts WHERE key = $1', [nickKey(nicknameNorm)]);
}

export async function pruneStaleAuthAttempts(
  db: DbClient,
  now: number,
): Promise<void> {
  try {
    const staleWindowCutoff = now - RATE_LIMIT_WINDOW_MS * 2;
    await db.query(
      'DELETE FROM auth_attempts WHERE locked_until < $1 AND window_start < $2',
      [now, staleWindowCutoff],
    );
  } catch {
    // Non-fatal opportunistic cleanup.
  }
}
