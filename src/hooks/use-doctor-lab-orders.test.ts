import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../lib/lab-test-catalog', () => ({
  hydrateLabOrderItemsWithCatalog: (items: unknown[]) => items,
  loadLabTestCatalogRowsForLabOrderItems: async () => [],
  loadLabTestCatalogSuggestionRowsForLabOrderItems: async () => [],
}));

import { supabase } from '../lib/supabase';
import { acknowledgeCriticalResult, useDoctorLabOrders } from './use-doctor-lab-orders';

/** QA-618 (Q5, B-D06): the doctor's lab orders carry the critical-result alerts sent to them. */
const item = (id: string, orderId: string, flag: string | null) => ({
  id,
  lab_order_id: orderId,
  test_name: id,
  status: 'resulted',
  result_value: '1',
  flag,
  status_category: null,
  is_abnormal: flag != null,
});

let tables: Record<string, ReturnType<typeof createSupabaseQueryBuilder>>;

beforeEach(() => {
  vi.mocked(supabase.rpc).mockReset();
  tables = {
    lab_orders: createSupabaseQueryBuilder({
      data: [
        { id: 'o1', patient_id: 'p1', doctor_id: 'doctor-1', status: 'resulted' },
        { id: 'o2', patient_id: 'p1', doctor_id: 'doctor-1', status: 'resulted' },
      ],
      error: null,
    }),
    lab_order_items: createSupabaseQueryBuilder({
      data: [item('k', 'o1', 'HH'), item('n', 'o1', null), item('g', 'o2', 'LL')],
      error: null,
    }),
    user_profiles: createSupabaseQueryBuilder({ data: [{ user_id: 'p1', full_name: 'Test Patient', email: null }], error: null }),
    lab_portal_critical_values: createSupabaseQueryBuilder({
      data: [
        { id: 'a1', lab_order_item_id: 'k', doctor_alerted_at: '2026-12-24T05:01:00Z', acknowledged_at: null, escalated_at: null },
        { id: 'a2', lab_order_item_id: 'g', doctor_alerted_at: '2026-12-24T04:01:00Z', acknowledged_at: '2026-12-24T04:05:00Z', escalated_at: null },
      ],
      error: null,
    }),
  };
  vi.mocked(supabase.from).mockReset();
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const builder = tables[table];
    if (!builder) throw new Error(`Unexpected table ${table}`);
    return builder;
  }) as never);
});

describe('useDoctorLabOrders critical alerts (QA-618)', () => {
  it('reads the alerts for critical results only and puts them on their orders', async () => {
    const { result } = renderHook(() => useDoctorLabOrders('doctor-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const critical = tables.lab_portal_critical_values;
    expect(critical.select).toHaveBeenCalledWith('id, lab_order_item_id, doctor_alerted_at, acknowledged_at, escalated_at');
    expect(critical.in).toHaveBeenCalledWith('lab_order_item_id', ['k', 'g']);
    const byOrder = Object.fromEntries((result.current.data ?? []).map((order) => [order.id, order.criticalAlerts]));
    expect(byOrder).toEqual({
      o1: [{ id: 'a1', labOrderItemId: 'k', alertedAt: '2026-12-24T05:01:00Z', acknowledgedAt: null, escalatedAt: null }],
      o2: [{ id: 'a2', labOrderItemId: 'g', alertedAt: '2026-12-24T04:01:00Z', acknowledgedAt: '2026-12-24T04:05:00Z', escalatedAt: null }],
    });
  });

  it('also reads the alerts of a corrected result that is no longer critical (QA-652)', async () => {
    tables.lab_order_items = createSupabaseQueryBuilder({
      data: [{ ...item('k', 'o1', 'N'), corrected_at: '2026-12-24T05:20:00Z' }, item('n', 'o1', null)],
      error: null,
    });
    const { result } = renderHook(() => useDoctorLabOrders('doctor-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(tables.lab_portal_critical_values.in).toHaveBeenCalledWith('lab_order_item_id', ['k']);
    expect(result.current.data?.find((order) => order.id === 'o1')?.criticalAlerts?.map((alert) => alert.id)).toEqual(['a1']);
  });

  it('does not ask for alerts when no result is critical', async () => {
    tables.lab_order_items = createSupabaseQueryBuilder({ data: [item('n', 'o1', null)], error: null });
    const { result } = renderHook(() => useDoctorLabOrders('doctor-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(supabase.from).not.toHaveBeenCalledWith('lab_portal_critical_values');
    expect(result.current.data?.[0].criticalAlerts).toEqual([]);
  });

  it('acknowledges through the database function and reports a refusal', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: '2026-12-24T05:10:00Z', error: null } as never);
    await expect(acknowledgeCriticalResult('k')).resolves.toBe('2026-12-24T05:10:00Z');
    expect(supabase.rpc).toHaveBeenCalledWith('doctor_acknowledge_critical_result', { p_lab_order_item_id: 'k' });
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'no' } } as never);
    await expect(acknowledgeCriticalResult('k')).rejects.toMatchObject({ code: '42501' });
  });
});
