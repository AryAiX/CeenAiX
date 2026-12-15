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

vi.mock('../lib/supabase', () => ({ supabase: { from: (table: string) => fakeQuery(table), rpc: vi.fn() } }));

import { useLabOpsPortal } from './use-lab-ops-portal';

const VALUE_COUNT = 1100;

const seed = () => {
  tables.lab_staff = [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }];
  tables.lab_profiles = [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', is_active: true }];
  tables.lab_orders = [];
  tables.lab_order_items = [];
  tables.user_profiles = [];
  // 1,099 values the doctor was told about, then one still pending at the end.
  tables.lab_portal_critical_values = Array.from({ length: VALUE_COUNT }, (_, index) => ({
    id: `cv-${String(index).padStart(4, '0')}`,
    lab_id: 'lab-1',
    patient_name: 'Test Patient',
    test_name: 'Potassium',
    value_label: '6.8 mEq/L',
    status: index === VALUE_COUNT - 1 ? 'pending' : 'notified',
    observed_at: '2026-12-07T05:00:00.000Z',
  }));
  tables.lab_portal_critical_values.push({
    id: 'other-lab',
    lab_id: 'lab-2',
    patient_name: 'Other Patient',
    test_name: 'Potassium',
    value_label: '7.0 mEq/L',
    status: 'pending',
    observed_at: '2026-12-07T05:00:00.000Z',
  });
};

afterEach(() => {
  Object.keys(tables).forEach((key) => delete tables[key]);
  inListSizes.length = 0;
});

describe('useLabOpsPortal loads every critical value (QA-393)', () => {
  it('loads past 1,000, so a pending value at the end is still counted', async () => {
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());

    expect(result.current.data?.criticalValues).toHaveLength(VALUE_COUNT);
    expect(result.current.data?.metrics.criticalUnnotified).toBe(1);
  });
});
