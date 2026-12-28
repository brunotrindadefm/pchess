import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { AuthUser } from '../../src/types/auth';
import type { DbClient, DbTx } from './db.js';

// Keep frozen validation constants local to api/_lib so Vercel's ESM runtime has zero runtime imports outside api/.
const NICKNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const PASSWORD_MIN_LENGTH = 4;
const PASSWORD_MAX_LENGTH = 128;

export const SESSION_COOKIE_NAME = 'pchess_session';
export const SESSION_REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SESSION_SHORT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_REQUEST_BODY_BYTES = 512 * 1024; // 512 KB

const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024; // 64 MiB
const SCRYPT_DEFAULT_PARAMS = { N: 32768, r: 8, p: 1 } as const;
const SCRYPT_LEGACY_PARAMS = { N: 16384, r: 8, p: 1 } as const;

const SCRYPT_MIN_N = 16384;
const SCRYPT_MAX_N = 65536;
const SCRYPT_MIN_R = 1;
const SCRYPT_MAX_R = 16;
const SCRYPT_MIN_P = 1;
const SCRYPT_MAX_P = 4;

interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

const AVATAR_PALETTE = [
  '#81b64c',
  '#26784d',
  '#e5a00d',
  '#7e96a3',
  '#a97a54',
  '#c86d51',
  '#5d8aa8',
  '#8b7d6b',
] as const;

function deriveScrypt(password: string, saltHex: string, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      saltHex,
      SCRYPT_KEYLEN,
      { N: params.N, r: params.r, p: params.p, maxmem: SCRYPT_MAXMEM },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

function parseStrictPositiveInt(raw: string): number | null {
  if (!/^[1-9]\d{0,7}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function isValidScryptParams(N: number, r: number, p: number): boolean {
  if (N < SCRYPT_MIN_N || N > SCRYPT_MAX_N || (N & (N - 1)) !== 0) return false;
  if (r < SCRYPT_MIN_R || r > SCRYPT_MAX_R) return false;
  if (p < SCRYPT_MIN_P || p > SCRYPT_MAX_P) return false;
  // OpenSSL scrypt memory requirement: 128 * r * (N + p + 2) bytes.
  return 128 * r * (N + p + 2) <= SCRYPT_MAXMEM;
}

export function validateNickname(raw: unknown): { ok: true; nickname: string; nicknameNorm: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Apelido inválido.' };
  }
  const trimmed = raw.trim();
  if (!NICKNAME_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: 'O apelido deve ter entre 3 e 20 caracteres (letras, números ou _).',
    };
  }
  return {
    ok: true,
    nickname: trimmed,
    nicknameNorm: trimmed.toLowerCase(),
  };
}

export function validatePassword(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Senha/PIN inválida.' };
  }
  if (raw.length < PASSWORD_MIN_LENGTH || raw.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `A senha/PIN deve ter entre ${PASSWORD_MIN_LENGTH} e ${PASSWORD_MAX_LENGTH} caracteres.`,
    };
  }
  return { ok: true, password: raw };
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new Error('Password length out of allowed range.');
  }
  const saltHex = randomBytes(16).toString('hex');
  const { N, r, p } = SCRYPT_DEFAULT_PARAMS;
  const derived = await deriveScrypt(password, saltHex, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${saltHex}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts[0] !== 'scrypt') {
    return false;
  }

  let params: ScryptParams;
  let saltHex: string;
  let hashHex: string;

  if (parts.length === 3) {
    // Legacy format: scrypt$saltHex$hashHex (N=16384, r=8, p=1)
    params = SCRYPT_LEGACY_PARAMS;
    saltHex = parts[1];
    hashHex = parts[2];
  } else if (parts.length === 6) {
    // Versioned format: scrypt$N$r$p$saltHex$hashHex
    const N = parseStrictPositiveInt(parts[1]);
    const r = parseStrictPositiveInt(parts[2]);
    const p = parseStrictPositiveInt(parts[3]);
    if (N === null || r === null || p === null || !isValidScryptParams(N, r, p)) {
      return false;
    }
    params = { N, r, p };
    saltHex = parts[4];
    hashHex = parts[5];
  } else {
    return false;
  }

  if (
    !saltHex ||
    !hashHex ||
    saltHex.length < 16 ||
    saltHex.length > 128 ||
    saltHex.length % 2 !== 0 ||
    hashHex.length !== SCRYPT_KEYLEN * 2 ||
    !/^[0-9a-f]+$/i.test(saltHex) ||
    !/^[0-9a-f]+$/i.test(hashHex)
  ) {
    return false;
  }

  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== SCRYPT_KEYLEN) {
    return false;
  }
  const actual = await deriveScrypt(password, saltHex, params);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(expected, actual);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function generateSeed(): number {
  return randomBytes(4).readUInt32BE(0);
}

export function pickAvatarColor(nicknameNorm: string): string {
  const hash = createHash('sha256').update(nicknameNorm, 'utf8').digest();
  return AVATAR_PALETTE[hash[0] % AVATAR_PALETTE.length];
}

export function isSecureRequest(req: Request): boolean {
  if (process.env.VERCEL) return true;
  const forwardedProto = req.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
  }
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildSessionCookie(
  token: string,
  req: Request,
  rememberMe: boolean,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  if (rememberMe) {
    parts.push(`Max-Age=${Math.floor(SESSION_REMEMBER_TTL_MS / 1000)}`);
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(req: Request): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function parseSessionTokenFromRequest(req: Request): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) return null;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return null;
    }
  }
  return null;
}

export function extractClientIp(req: Request): string {
  const vercelForwarded = req.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const parts = vercelForwarded
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const ip = parts[0];
    if (ip) return ip.slice(0, 64);
  }

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);

  const cfConnectingIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfConnectingIp) return cfConnectingIp.slice(0, 64);

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const rightmost = parts[parts.length - 1];
    if (rightmost) return rightmost.slice(0, 64);
  }

  return 'unknown';
}

export function validateJsonContentType(req: Request): string | null {
  const ct = req.headers.get('content-type') ?? '';
  const mediaType = ct.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'application/json') {
    return 'Content-Type deve ser application/json.';
  }
  return null;
}

export function validateOriginMatchesHost(req: Request): string | null {
  const origin = req.headers.get('origin');
  if (!origin) return null;
  if (origin === 'null') {
    return 'Origem da requisição não permitida.';
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return 'Origem da requisição inválida.';
  }

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = req.headers.get('host')?.trim();
  let expectedHost = (forwardedHost || hostHeader || '').toLowerCase();

  if (!expectedHost) {
    try {
      expectedHost = new URL(req.url).host.toLowerCase();
    } catch {
      return 'Host da requisição inválido.';
    }
  }

  if (originHost !== expectedHost) {
    return 'Origem da requisição não permitida.';
  }
  return null;
}

export async function readJsonBodyWithLimit(
  req: Request,
  options: { allowEmpty?: boolean; maxBytes?: number } = {},
): Promise<
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: string }
> {
  const maxBytes = options.maxBytes ?? MAX_REQUEST_BODY_BYTES;
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return { ok: false, status: 413, error: 'Payload excede o limite máximo de 512 KB.' };
    }
  }

  if (!req.body) {
    if (options.allowEmpty) return { ok: true, data: {} };
    return { ok: false, status: 400, error: 'Corpo JSON ausente.' };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Payload excede o limite máximo de 512 KB.' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Falha ao ler o corpo da requisição.' };
  }

  if (totalBytes === 0) {
    if (options.allowEmpty) return { ok: true, data: {} };
    return { ok: false, status: 400, error: 'Corpo JSON vazio.' };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder('utf-8').decode(combined);
  if (!text.trim()) {
    if (options.allowEmpty) return { ok: true, data: {} };
    return { ok: false, status: 400, error: 'Corpo JSON vazio.' };
  }

  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: 'JSON inválido.' };
  }
}

export async function pruneExpiredSessions(db: DbClient, now: number): Promise<void> {
  try {
    await db.query('DELETE FROM sessions WHERE expires_at <= $1', [now]);
  } catch {
    // Non-fatal opportunistic cleanup.
  }
}

export async function createSession(
  executor: DbTx,
  userId: string,
  rememberMe: boolean,
  now: number,
): Promise<{ token: string; expiresAt: number }> {
  const token = generateSessionToken();
  const tokenHash = sha256Hex(token);
  const ttl = rememberMe ? SESSION_REMEMBER_TTL_MS : SESSION_SHORT_TTL_MS;
  const expiresAt = now + ttl;

  await executor.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
     VALUES ($1, $2, $3, $4)`,
    [tokenHash, userId, expiresAt, now],
  );

  return { token, expiresAt };
}

export interface AuthenticatedSession {
  tokenHash: string;
  user: AuthUser;
}

interface SessionUserRow {
  token_hash: string;
  user_id: string;
  nickname: string;
  created_at: number | string;
  expires_at: number | string;
}

export async function getAuthenticatedSession(
  db: DbClient,
  req: Request,
  now: number,
): Promise<AuthenticatedSession | null> {
  const token = parseSessionTokenFromRequest(req);
  if (!token) return null;

  const tokenHash = sha256Hex(token);
  const { rows } = await db.query<SessionUserRow>(
    `SELECT s.token_hash, s.user_id, s.expires_at, u.nickname, u.created_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
     LIMIT 1`,
    [tokenHash],
  );

  const row = rows[0];
  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]).catch(() => {});
    return null;
  }

  return {
    tokenHash: row.token_hash,
    user: {
      id: row.user_id,
      nickname: row.nickname,
      createdAt: Number(row.created_at),
    },
  };
}

export async function deleteSession(db: DbClient, req: Request): Promise<void> {
  const token = parseSessionTokenFromRequest(req);
  if (!token) return;
  const tokenHash = sha256Hex(token);
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}
