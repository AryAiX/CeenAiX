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

const REJECTED_COUNT = 1100;

const seed = () => {
  tables.lab_staff = [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }];
  tables.lab_profiles = [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', is_active: true }];
  tables.lab_orders = Array.from({ length: REJECTED_COUNT }, (_, index) => ({
    id: `rejected-${String(index).padStart(4, '0')}`,
    patient_id: `patient-${index}`,
    doctor_id: 'doctor-1',
    status: 'ordered',
    ordered_at: '2026-12-06T05:00:00.000Z',
    assigned_lab_id: 'lab-1',
    is_deleted: true,
    rejection_reason: 'Sample haemolysed',
    urgency: 'routine',
  }));
  tables.lab_order_items = [];
  tables.user_profiles = [];
};

afterEach(() => {
  Object.keys(tables).forEach((key) => delete tables[key]);
  inListSizes.length = 0;
});

describe('useLabOpsPortal loads every rejected order (QA-412)', () => {
  it('loads rejected orders past 50 and past 1,000', async () => {
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());

    expect(result.current.data?.rejectedSamples).toHaveLength(REJECTED_COUNT);
    expect(result.current.data?.rejectedSamples[REJECTED_COUNT - 1]?.rejectionReason).toBe('Sample haemolysed');
  });
});
