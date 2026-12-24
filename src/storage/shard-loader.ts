import type {
  BucketShard,
  DailyShard,
  DatasetManifest,
  ThemeShard,
} from '@/types';

const cache = new Map<string, unknown>();
const inFlight = new Map<string, Promise<unknown>>();

function buildUrl(path: string, version?: string): string {
  if (!version) {
    return path;
  }
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}v=${encodeURIComponent(version)}`;
}

async function fetchJsonValidated<T>(url: string): Promise<T> {
  if (cache.has(url)) {
    return cache.get(url) as T;
  }
  if (inFlight.has(url)) {
    return inFlight.get(url) as Promise<T>;
  }

  const promise = (async (): Promise<T> => {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('json')) {
      throw new Error(
        `Unexpected content-type for ${url}: expected JSON, got "${contentType || 'unknown'}"`,
      );
    }

    const data = (await res.json()) as T;
    cache.set(url, data);
    return data;
  })();

  inFlight.set(url, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(url);
  }
}

export async function loadManifest(version?: string): Promise<DatasetManifest> {
  return fetchJsonValidated<DatasetManifest>(buildUrl('/data/manifest.json', version));
}

export async function loadDailyShard(version?: string): Promise<DailyShard> {
  return fetchJsonValidated<DailyShard>(buildUrl('/data/daily.json', version));
}

export async function loadBucketShard(
  bucketKey: string,
  version?: string,
): Promise<BucketShard> {
  return fetchJsonValidated<BucketShard>(
    buildUrl(`/data/buckets/${encodeURIComponent(bucketKey)}.json`, version),
  );
}

export async function loadThemeShard(
  slug: string,
  version?: string,
): Promise<ThemeShard> {
  return fetchJsonValidated<ThemeShard>(
    buildUrl(`/data/themes/${encodeURIComponent(slug)}.json`, version),
  );
}

/**
 * Fire-and-forget deduplicated prefetch of rating buckets for smooth Rush transitions.
 */
export function prefetchBuckets(bucketKeys: readonly string[], version?: string): void {
  for (const bucketKey of bucketKeys) {
    loadBucketShard(bucketKey, version).catch(() => {
      // Prefetch failures are silently ignored so offline play never throws unhandled rejections.
    });
  }
}

/**
 * Clears in-memory shard cache and in-flight entries (for tests or dataset upgrades).
 */
export function clearShardCache(): void {
  cache.clear();
  inFlight.clear();
}
