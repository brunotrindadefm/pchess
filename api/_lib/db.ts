import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';
import { SCHEMA_STATEMENTS } from './schema.js';

export type DbKind = 'postgres' | 'pglite';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
}

export interface DbTx {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface DbClient extends DbTx {
  readonly kind: DbKind;
  transaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T>;
  close?(): Promise<void>;
}

export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigError';
  }
}

interface PGliteTransactionLike {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

interface PGliteInstanceLike {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  transaction<T>(fn: (tx: PGliteTransactionLike) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Parse PostgreSQL BIGINT (OID 20) safely into JS numbers.
// All timestamps and uint32 seeds in pchess fit well within Number.MAX_SAFE_INTEGER.
const BIGINT_OID = 20;
pg.types.setTypeParser(BIGINT_OID, (val: string) => {
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : val;
});

const globalScope = globalThis as typeof globalThis & {
  __pchessDbClientPromise?: Promise<DbClient>;
  __pchessSchemaReadyMap?: WeakMap<DbClient, Promise<void>>;
  __pchessDbOverride?: DbClient | null;
};

function getSchemaReadyMap(): WeakMap<DbClient, Promise<void>> {
  if (!globalScope.__pchessSchemaReadyMap) {
    globalScope.__pchessSchemaReadyMap = new WeakMap<DbClient, Promise<void>>();
  }
  return globalScope.__pchessSchemaReadyMap;
}

function getConnectionString(): string {
  return (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
}

function isLocalConnection(connectionString: string): boolean {
  return /(?:^|[@/])(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/?]|$)/i.test(connectionString);
}

function isTransientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  const code = e.code ?? '';
  if (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === '57P01' || // admin_shutdown
    code === '57P02' || // crash_shutdown
    code === '57P03' || // cannot_connect_now (Neon waking up)
    code === '08001' || // sqlclient_unable_to_establish_sqlconnection
    code === '08003' || // connection_does_not_exist
    code === '08006' // connection_failure
  ) {
    return true;
  }
  const msg = (e.message ?? '').toLowerCase();
  return (
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection timeout') ||
    msg.includes('connect etimedout') ||
    msg.includes('server closed the connection') ||
    msg.includes('socket hang up')
  );
}

async function delay(ms: number): Promise<void> {
  await new Promise((res) => setTimeout(res, ms));
}

export function isReadOnlyQuery(sql: string): boolean {
  return /^\s*SELECT\b/i.test(sql);
}

export function buildPgPoolConfig(connectionString: string): pg.PoolConfig {
  const disableSsl =
    isLocalConnection(connectionString) || /[?&]sslmode=disable(?:&|$)/i.test(connectionString);

  return {
    connectionString,
    max: 3,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000,
    statement_timeout: 8000,
    query_timeout: 8000,
    ssl: disableSsl ? undefined : { rejectUnauthorized: true },
  };
}

function createPgClient(connectionString: string): DbClient {
  const pool = new pg.Pool(buildPgPoolConfig(connectionString));

  try {
    attachDatabasePool(pool);
  } catch {
    // Safe fallback when running outside Vercel Fluid Compute runtime.
  }

  pool.on('error', (err) => {
    console.error('[pchess-db] idle pool client error:', err.message);
  });

  return {
    kind: 'postgres',
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<QueryResult<T>> {
      try {
        const result = await pool.query(sql, params);
        return { rows: result.rows as T[] };
      } catch (err) {
        if (!isReadOnlyQuery(sql) || !isTransientConnectionError(err)) throw err;
        await delay(250);
        const result = await pool.query(sql, params);
        return { rows: result.rows as T[] };
      }
    },
    async transaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
      let client: pg.PoolClient;
      try {
        client = await pool.connect();
      } catch (err) {
        if (!isTransientConnectionError(err)) throw err;
        await delay(250);
        client = await pool.connect();
      }

      try {
        await client.query('BEGIN');
        const tx: DbTx = {
          async query<R = Record<string, unknown>>(
            sql: string,
            params?: unknown[],
          ): Promise<QueryResult<R>> {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[] };
          },
        };
        const value = await fn(tx);
        await client.query('COMMIT');
        return value;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback error if connection dropped.
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

async function importPGlite(): Promise<{
  PGlite: { create: (dataDir?: string) => Promise<PGliteInstanceLike> };
}> {
  // Non-static specifier keeps Vercel NFT from bundling dev-only @electric-sql/pglite,
  // and @vite-ignore suppresses Vite's dev warning for dynamic imports.
  const moduleName = '@electric-sql/pglite';
  return (await import(/* @vite-ignore */ moduleName)) as {
    PGlite: { create: (dataDir?: string) => Promise<PGliteInstanceLike> };
  };
}

function wrapPGlite(instance: PGliteInstanceLike): DbClient {
  return {
    kind: 'pglite',
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<QueryResult<T>> {
      const result = await instance.query<T>(sql, params);
      return { rows: result.rows };
    },
    async transaction<T>(fn: (tx: DbTx) => Promise<T>): Promise<T> {
      return instance.transaction(async (rawTx) => {
        const tx: DbTx = {
          async query<R = Record<string, unknown>>(
            sql: string,
            params?: unknown[],
          ): Promise<QueryResult<R>> {
            const result = await rawTx.query<R>(sql, params);
            return { rows: result.rows };
          },
        };
        return fn(tx);
      });
    },
    async close(): Promise<void> {
      await instance.close();
    },
  };
}

export async function createMemoryTestDb(): Promise<DbClient> {
  const { PGlite } = await importPGlite();
  const instance = await PGlite.create();
  const client = wrapPGlite(instance);
  await ensureSchema(client);
  return client;
}

export function setDbOverrideForTests(client: DbClient | null): void {
  globalScope.__pchessDbOverride = client;
}

export async function ensureSchema(client: DbClient): Promise<void> {
  const map = getSchemaReadyMap();
  let readyPromise = map.get(client);
  if (!readyPromise) {
    readyPromise = (async () => {
      for (const statement of SCHEMA_STATEMENTS) {
        await client.query(statement);
      }
    })();
    map.set(client, readyPromise);
  }
  try {
    await readyPromise;
  } catch (err) {
    map.delete(client);
    throw err;
  }
}

export async function getDb(): Promise<DbClient> {
  if (globalScope.__pchessDbOverride) {
    await ensureSchema(globalScope.__pchessDbOverride);
    return globalScope.__pchessDbOverride;
  }

  if (!globalScope.__pchessDbClientPromise) {
    globalScope.__pchessDbClientPromise = (async () => {
      const connectionString = getConnectionString();
      if (connectionString) {
        return createPgClient(connectionString);
      }

      if (process.env.VERCEL) {
        throw new DatabaseConfigError('Database not configured on Vercel');
      }

      const dataDir = resolve(process.cwd(), '.local', 'pchess-pg');
      mkdirSync(dataDir, { recursive: true });
      const { PGlite } = await importPGlite();
      const instance = await PGlite.create(dataDir);
      return wrapPGlite(instance);
    })();
  }

  let client: DbClient;
  try {
    client = await globalScope.__pchessDbClientPromise;
    await ensureSchema(client);
    return client;
  } catch (err) {
    globalScope.__pchessDbClientPromise = undefined;
    throw err;
  }
}
