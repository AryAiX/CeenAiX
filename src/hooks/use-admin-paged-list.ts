import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

/** Rows shown per page on admin lists. */
export const ADMIN_LIST_PAGE_SIZE = 50;

/** Collapse extra spaces so "  Sara   Ali " searches for "Sara Ali". */
export const normalizeAdminSearch = (value: string) => value.trim().replace(/\s+/g, ' ');

export interface AdminPagedPayload<Row> {
  total: number;
  rows: Row[];
  /** Anything else the function returns (counts, filter options…), from the first page. */
  extra: Record<string, unknown>;
}

export interface AdminPagedList<Row> {
  rows: Row[];
  total: number;
  extra: Record<string, unknown>;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  loadMore: () => void;
  /** Reload the rows already shown (after a change), keeping how many are shown. */
  refetch: () => void;
}

const fetchPage = async <Row,>(
  rpcName: string,
  params: Record<string, unknown>,
  limit: number,
  offset: number
): Promise<AdminPagedPayload<Row>> => {
  const { data, error } = await supabase.rpc(rpcName, { ...params, p_limit: limit, p_offset: offset });
  if (error) throw error;
  const { total, rows, ...extra } = (data ?? {}) as { total?: number; rows?: Row[] } & Record<string, unknown>;
  return { total: Number(total ?? 0), rows: rows ?? [], extra };
};

/**
 * One admin list read from a paged database function (it takes p_limit/p_offset and
 * returns { total, rows, ... }): 50 at a time with "Show more"; a new search or filter
 * starts again at the first page.
 */
export function useAdminPagedList<Row extends Record<string, unknown>>(
  rpcName: string,
  params: Record<string, string | string[] | null>,
  rowKey: keyof Row
): AdminPagedList<Row> {
  const paramsKey = JSON.stringify(params);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [extra, setExtra] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const shownRef = useRef(0);
  const lastQueryRef = useRef<string | null>(null);

  useEffect(() => {
    shownRef.current = rows.length;
  }, [rows.length]);

  useEffect(() => {
    const requestId = ++requestRef.current;
    const query = `${rpcName}\u0000${paramsKey}`;
    const sameQuery = lastQueryRef.current === query;
    lastQueryRef.current = query;
    const keep = sameQuery ? Math.max(shownRef.current, ADMIN_LIST_PAGE_SIZE) : ADMIN_LIST_PAGE_SIZE;
    const currentParams = JSON.parse(paramsKey) as Record<string, unknown>;
    setLoading(true);
    setError(null);
    const load = async () => {
      try {
        const collected: Row[] = [];
        let count = 0;
        let firstExtra: Record<string, unknown> = {};
        let first = true;
        while (collected.length < keep) {
          const page = await fetchPage<Row>(rpcName, currentParams, Math.min(keep - collected.length, 200), collected.length);
          if (first) firstExtra = page.extra;
          first = false;
          count = page.total;
          collected.push(...page.rows);
          if (page.rows.length === 0 || collected.length >= page.total) break;
        }
        if (requestId !== requestRef.current) return;
        setRows(collected);
        setTotal(count);
        setExtra(firstExtra);
      } catch (caught) {
        if (requestId !== requestRef.current) return;
        console.error(`[admin] ${rpcName} failed:`, caught);
        setError('load_failed');
      } finally {
        if (requestId === requestRef.current) setLoading(false);
      }
    };
    void load();
  }, [rpcName, paramsKey, reloadKey]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || rows.length >= total) return;
    const requestId = requestRef.current;
    setLoadingMore(true);
    void fetchPage<Row>(rpcName, JSON.parse(paramsKey) as Record<string, unknown>, ADMIN_LIST_PAGE_SIZE, rows.length)
      .then((page) => {
        if (requestId !== requestRef.current) return;
        setRows((current) => {
          const seen = new Set(current.map((row) => row[rowKey]));
          return [...current, ...page.rows.filter((row) => !seen.has(row[rowKey]))];
        });
        setTotal(page.total);
      })
      .catch((caught) => {
        if (requestId !== requestRef.current) return;
        console.error(`[admin] ${rpcName} (more) failed:`, caught);
        setError('load_failed');
      })
      .finally(() => {
        if (requestId === requestRef.current) setLoadingMore(false);
      });
  }, [loading, loadingMore, rows.length, total, rpcName, paramsKey, rowKey]);

  const refetch = useCallback(() => setReloadKey((key) => key + 1), []);

  return { rows, total, extra, loading, loadingMore, error, loadMore, refetch };
}
