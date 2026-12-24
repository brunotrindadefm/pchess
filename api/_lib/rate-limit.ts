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
  const { rows } = await db.query<AuthAttemptRow>(
    `SELECT key, attempts, window_start, locked_until
     FROM auth_attempts
     WHERE key = $1`,
    [key],
  );

  const row = rows[0];
  if (!row || now - Number(row.window_start) >= RATE_LIMIT_WINDOW_MS) {
    await db.query(
      `INSERT INTO auth_attempts (key, attempts, window_start, locked_until)
       VALUES ($1, 1, $2, 0)
       ON CONFLICT (key) DO UPDATE SET
         attempts = 1,
         window_start = $2,
         locked_until = 0`,
      [key, now],
    );
    return;
  }

  const nextAttempts = Number(row.attempts) + 1;
  const lockedUntil =
    nextAttempts >= RATE_LIMIT_MAX_ATTEMPTS
      ? Math.max(Number(row.locked_until), now + RATE_LIMIT_WINDOW_MS)
      : Number(row.locked_until);

  await db.query(
    `UPDATE auth_attempts
     SET attempts = $2, locked_until = $3
     WHERE key = $1`,
    [key, nextAttempts, lockedUntil],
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
  ip: string,
  nicknameNorm: string | null,
): Promise<void> {
  const keys = [ipKey(ip)];
  if (nicknameNorm) {
    keys.push(nickKey(nicknameNorm));
  }
  await db.query('DELETE FROM auth_attempts WHERE key = ANY($1::text[])', [keys]);
}
