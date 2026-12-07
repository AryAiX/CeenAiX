import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * A tiny in-memory table: honours eq / in / limit / range / maybeSingle, so the test sees
 * what a page-limited API really returns (1,000 rows at most per request).
 */
const tables: Record<string, Array<Record<string, unknown>>> = {};
const inListSizes: number[] = [];

const fakeQuery = (table: string) => {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let start = 0;
  let end = Number.POSITIVE_INFINITY;
  let single = false;
  const run = () => {
    const rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
    const page = rows.slice(start, Math.min(end + 1, start + 1000));
    return Promise.resolve({ data: single ? page[0] ?? null : page, error: null });
  };
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    in: (column: string, values: unknown[]) => {
      inListSizes.push(values.length);
      filters.push((row) => values.includes(row[column]));
      return builder;
    },
    limit: (count: number) => {
      end = Math.min(end, start + count - 1);
      return builder;
    },
    range: (from: number, to: number) => {
      start = from;
      end = to;
      return builder;
    },
    maybeSingle: () => {
      single = true;
      return run();
    },
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => run().then(resolve, reject),
  };
  return builder;
};

let rpcFails = false;

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (table: string) => fakeQuery(table),
    rpc: (name: string) => {
      if (rpcFails) throw new Error('function public.lab_list_maintenance_logs() does not exist');
      return fakeQuery(`rpc:${name}`);
    },
  },
}));

import { useLabOpsPortal } from './use-lab-ops-portal';

const LOG_COUNT = 1100;

const seed = () => {
  tables.lab_staff = [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }];
  tables.lab_profiles = [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', is_active: true }];
  tables.lab_orders = [];
  tables.lab_order_items = [];
  tables.user_profiles = [];
  tables.lab_portal_equipment = [{ id: 'eq-1', lab_id: 'lab-1', department: 'laboratory', name: 'QA Analyzer', status: 'online', reagents: [] }];
  tables['rpc:lab_list_maintenance_logs'] = Array.from({ length: LOG_COUNT }, (_, index) => ({
    id: `log-${String(index).padStart(4, '0')}`,
    equipment_id: 'eq-1',
    maintenance_type: index === 0 ? 'unscheduled' : 'scheduled',
    reason: `Reason ${index}`,
    performed_by: null,
    started_at: '2026-12-07T05:00:00.000Z',
    expected_return_at: null,
    completed_at: null,
    notes: null,
    logged_by_name: index === 0 ? 'Test Colleague' : null,
    completed_by_name: null,
  }));
};

afterEach(() => {
  Object.keys(tables).forEach((key) => delete tables[key]);
  inListSizes.length = 0;
  rpcFails = false;
});

describe('useLabOpsPortal loads the maintenance history (QA-441)', () => {
  it('loads every record past 1,000, with who logged it', async () => {
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());

    expect(result.current.data?.maintenanceLogsLoaded).toBe(true);
    expect(result.current.data?.maintenanceLogs).toHaveLength(LOG_COUNT);
    expect(result.current.data?.maintenanceLogs[0]).toMatchObject({
      equipmentId: 'eq-1',
      maintenanceType: 'unscheduled',
      reason: 'Reason 0',
      loggedByName: 'Test Colleague',
    });
  });

  it('still loads the portal when the history can not be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    seed();
    rpcFails = true;
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());

    expect(result.current.error).toBeNull();
    expect(result.current.data?.maintenanceLogsLoaded).toBe(false);
    expect(result.current.data?.equipment).toHaveLength(1);
  });
});
