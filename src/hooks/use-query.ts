import { useEffect, useState, useCallback, useRef } from 'react';
import i18n from 'i18next';

interface UseQueryResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refetch: () => void;
}

interface UseQueryOptions {
  /**
   * When set, the last result is kept in memory under this key. Coming back to a page then shows
   * that result straight away (no loading skeleton) while fresh data loads quietly behind it.
   * The key must name everything the result depends on (for example the user id and language).
   * Memory is wiped on sign-out, because signing out reloads the whole app.
   */
  cacheKey?: string | null;
}

const queryCache = new Map<string, unknown>();

/** Forget every remembered result (used by tests). */
export function clearQueryCache() {
  queryCache.clear();
}

/** Remembers a result loaded ahead of time, so the page that uses `key` shows it at once. */
export function primeQueryCache(key: string, value: unknown) {
  queryCache.set(key, value);
}

/** Builds a cache key, or null (no remembering) while the user is not known yet. */
export function queryCacheKey(name: string, ...parts: Array<string | null | undefined>): string | null {
  if (!parts[0]) {
    return null;
  }
  return `${name}:${JSON.stringify(parts)}`;
}

/**
 * Generic hook for Supabase queries.
 * Wraps an async fetcher in loading/error/data state management.
 *
 * @param fetcher - Async function returning data
 * @param deps - Dependency array (re-fetches when deps change)
 * @param options - Optional `cacheKey` to show the last result instantly on return visits
 */
export function useQuery<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  options: UseQueryOptions = {}
): UseQueryResult<T> {
  const cacheKey = options.cacheKey ?? null;
  const hasCached = cacheKey !== null && queryCache.has(cacheKey);
  const [data, setData] = useState<T | null>(() => (hasCached ? (queryCache.get(cacheKey) as T) : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!hasCached);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(async (quiet: boolean) => {
    const currentRequestId = ++requestIdRef.current;
    const requestCacheKey = cacheKeyRef.current;
    if (!quiet) {
      setLoading(true);
    }
    setError(null);
    try {
      const result = await fetcher();
      if (requestCacheKey !== null) {
        queryCache.set(requestCacheKey, result);
      }
      if (mountedRef.current && currentRequestId === requestIdRef.current) {
        setData(result);
      }
    } catch (err) {
      if (mountedRef.current && currentRequestId === requestIdRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : i18n.t('shared.errors.unknown', { defaultValue: 'An unknown error occurred' })
        );
      }
    } finally {
      if (mountedRef.current && currentRequestId === requestIdRef.current) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const execute = useCallback(() => run(false), [run]);

  useEffect(() => {
    const key = cacheKeyRef.current;
    if (key !== null && queryCache.has(key)) {
      // Show the remembered result at once and refresh it quietly.
      setData(queryCache.get(key) as T);
      setLoading(false);
      void run(true);
    } else {
      void run(false);
    }
  }, [run]);

  return { data, error, loading, refetch: execute };
}
