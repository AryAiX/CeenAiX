import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearQueryCache, queryCacheKey, useQuery } from './use-query';

afterEach(() => clearQueryCache());

describe('useQuery remembered results', () => {
  it('shows the last result at once on a return visit and refreshes it quietly', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const key = queryCacheKey('test', 'user-1');

    const firstVisit = renderHook(() => useQuery(fetcher, [], { cacheKey: key }));
    expect(firstVisit.result.current.loading).toBe(true);
    await waitFor(() => expect(firstVisit.result.current.data).toBe('first'));
    firstVisit.unmount();

    const returnVisit = renderHook(() => useQuery(fetcher, [], { cacheKey: key }));
    expect(returnVisit.result.current.loading).toBe(false);
    expect(returnVisit.result.current.data).toBe('first');
    await waitFor(() => expect(returnVisit.result.current.data).toBe('second'));
    expect(returnVisit.result.current.loading).toBe(false);
  });

  it('does not remember anything without a key or before the user is known', async () => {
    expect(queryCacheKey('test', null)).toBeNull();
    const fetcher = vi.fn().mockResolvedValue('value');

    const firstVisit = renderHook(() => useQuery(fetcher, []));
    await waitFor(() => expect(firstVisit.result.current.data).toBe('value'));
    firstVisit.unmount();

    const returnVisit = renderHook(() => useQuery(fetcher, []));
    expect(returnVisit.result.current.loading).toBe(true);
    expect(returnVisit.result.current.data).toBeNull();
  });

  it('keeps a manual refetch showing the loading state', async () => {
    const fetcher = vi.fn().mockResolvedValue('value');
    const { result } = renderHook(() => useQuery(fetcher, [], { cacheKey: queryCacheKey('test', 'user-2') }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let pending: unknown;
    act(() => {
      pending = result.current.refetch();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await pending;
    });
    expect(result.current.loading).toBe(false);
  });
});
