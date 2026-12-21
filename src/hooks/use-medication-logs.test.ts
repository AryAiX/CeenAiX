import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { mockPatientDatabase } from '../test/patient-db-mock';
import { lastSevenIsoDates, useMedicationLogs } from './use-medication-logs';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

// 21:30 UTC on 14 Dec is 01:30 on 15 Dec in the UAE (UTC+4).
const AFTER_MIDNIGHT_IN_DUBAI = new Date('2026-12-14T21:30:00Z');

describe('useMedicationLogs (QA-547: UAE calendar day)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AFTER_MIDNIGHT_IN_DUBAI);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('counts the last 7 days by the UAE date, not the UTC date', () => {
    expect(lastSevenIsoDates()).toEqual([
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
    ]);
  });

  it('saves a dose marked after midnight in Dubai on the UAE date', async () => {
    mockPatientDatabase({ medication_logs: [] });
    const { result } = renderHook(() => useMedicationLogs('patient-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.markTaken('item-1');
    });

    const upsertCalls = vi
      .mocked(supabase.from)
      .mock.results.map((call) => (call.value as { upsert: ReturnType<typeof vi.fn> }).upsert)
      .flatMap((upsert) => upsert.mock.calls);
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0][0]).toMatchObject({ prescription_item_id: 'item-1', taken_date: '2026-12-15' });
    expect(result.current.takenItemIds.has('item-1')).toBe(true);
    expect(result.current.takenByDate['2026-12-15']?.has('item-1')).toBe(true);
  });

  it("shows a dose logged on today's UAE date as taken today", async () => {
    mockPatientDatabase({
      medication_logs: [
        { prescription_item_id: 'item-today', taken_date: '2026-12-15' },
        { prescription_item_id: 'item-yesterday', taken_date: '2026-12-14' },
      ],
    });
    const { result } = renderHook(() => useMedicationLogs('patient-1'));

    await waitFor(() => expect(result.current.takenItemIds.has('item-today')).toBe(true));
    expect(result.current.takenItemIds.has('item-yesterday')).toBe(false);
  });
});
