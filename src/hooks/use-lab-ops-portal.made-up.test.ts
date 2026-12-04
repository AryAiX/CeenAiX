import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const tables: Record<string, Array<Record<string, unknown>>> = {
  lab_staff: [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }],
  lab_profiles: [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', is_active: true }],
  lab_orders: [
    {
      id: 'order-1',
      patient_id: 'patient-1',
      doctor_id: 'doctor-unknown',
      status: 'collected',
      ordered_at: '2026-12-04T04:00:00.000Z',
      sample_collection_at: '2026-12-04T04:30:00.000Z',
      sample_received_at: null,
      clinic_name: null,
      assigned_lab_id: 'lab-1',
      is_deleted: false,
      urgency: 'routine',
    },
  ],
  lab_order_items: [{ id: 'item-1', lab_order_id: 'order-1', test_name: 'Glucose', status: 'collected' }],
  user_profiles: [{ user_id: 'patient-1', full_name: 'Test Patient', city: 'Dubai' }],
};

const fakeQuery = (table: string) => {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let single = false;
  const run = () => {
    const rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
    return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null });
  };
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    range: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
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

describe('lab samples carry no made-up values (QA-401)', () => {
  it('leaves an unknown doctor, clinic and received time empty', async () => {
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());
    const sample = result.current.data?.samples[0];

    expect(sample?.doctorName).toBeNull();
    expect(sample?.clinicName).toBeNull();
    expect(sample?.receivedAt).toBeNull();
  });
});
