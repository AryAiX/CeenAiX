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

const ORDER_COUNT = 1200;

const seed = () => {
  tables.lab_staff = [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }];
  tables.lab_profiles = [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', address: null, phone: null, email: null, is_active: true }];
  tables.lab_orders = Array.from({ length: ORDER_COUNT }, (_, index) => ({
    id: `order-${String(index).padStart(4, '0')}`,
    patient_id: `patient-${index}`,
    doctor_id: 'doctor-1',
    status: 'processing',
    ordered_at: '2026-12-04T05:00:00.000Z',
    assigned_lab_id: 'lab-1',
    is_deleted: false,
    lab_order_code: `LAB-${index}`,
    urgency: 'routine',
  }));
  tables.lab_order_items = tables.lab_orders.map((order, index) => ({
    id: `item-${index}`,
    lab_order_id: order.id,
    test_name: `Test ${index}`,
    status: 'processing',
  }));
  tables.user_profiles = tables.lab_orders.map((order, index) => ({
    user_id: order.patient_id,
    full_name: `Test Patient ${index}`,
  }));
};

afterEach(() => {
  Object.keys(tables).forEach((key) => delete tables[key]);
  inListSizes.length = 0;
});

describe('useLabOpsPortal loads every order (QA-400)', () => {
  it('loads all active orders, with their tests and patient names, past 150 and past 1,000', async () => {
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());
    const samples = result.current.data?.samples ?? [];

    expect(samples).toHaveLength(ORDER_COUNT);
    const last = samples.find((sample) => sample.id === 'order-1199');
    expect(last?.testNames).toEqual(['Test 1199']);
    expect(last?.patientName).toBe('Test Patient 1199');
  });

  it('keeps every id list short (no long web address)', async () => {
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());
    expect(Math.max(...inListSizes)).toBeLessThanOrEqual(150);
  });
});
