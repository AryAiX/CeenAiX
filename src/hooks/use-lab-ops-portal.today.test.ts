import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 8 Dec in Dubai (03:00 in New York).
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

const order = (id: string, orderedAt: string, releasedAt: string | null = null) => ({
  id,
  patient_id: `patient-${id}`,
  doctor_id: 'doctor-1',
  status: releasedAt ? 'released' : 'processing',
  ordered_at: orderedAt,
  results_released_at: releasedAt,
  assigned_lab_id: 'lab-1',
  is_deleted: false,
  lab_order_code: `LAB-${id}`,
  urgency: 'routine',
});

const study = (id: string, scheduledAt: string, status = 'scheduled') => ({
  id,
  lab_id: 'lab-1',
  accession: id,
  patient_name: 'Test Patient',
  doctor_name: 'Test Doctor',
  clinic_name: 'Test Clinic',
  modality: 'CT',
  study_name: 'CT Chest',
  priority: 'Routine',
  status,
  scheduled_at: scheduledAt,
  progress_percent: 0,
  nabidh_status: 'pending',
  alerts: [],
});

const seed = () => {
  tables.lab_staff = [{ user_id: 'user-1', lab_id: 'lab-1', is_active: true }];
  tables.lab_profiles = [{ id: 'lab-1', slug: 'qa-lab', name: 'QA Lab', city: 'Dubai', is_active: true }];
  tables.lab_orders = [
    // 01:00 on 8 Dec in Dubai = 7 Dec 16:00 in New York: today in Dubai, not on the device.
    order('a', '2026-12-07T21:00:00.000Z', '2026-12-08T05:00:00.000Z'),
    order('b', '2026-12-08T05:00:00.000Z'),
    // 23:00 on 7 Dec in Dubai = 7 Dec in New York: yesterday in Dubai.
    order('c', '2026-12-07T19:00:00.000Z', '2026-12-07T19:30:00.000Z'),
  ];
  tables.lab_order_items = [];
  tables.user_profiles = [];
  tables.lab_portal_imaging_studies = [
    study('today', '2026-12-08T05:00:00.000Z'),
    // Tomorrow: counted as "today" before (anything from midnight on).
    study('tomorrow', '2026-12-09T05:00:00.000Z'),
    study('rejected', '2026-12-08T06:00:00.000Z', 'rejected'),
  ];
};

afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  Object.keys(tables).forEach((key) => delete tables[key]);
  inListSizes.length = 0;
});

describe('Side-menu "today" figures in Dubai time (QA-464)', () => {
  it('counts samples, completed and studies for the Dubai day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    seed();
    const { result } = renderHook(() => useLabOpsPortal('user-1'));

    await waitFor(() => expect(result.current.data).toBeTruthy());

    expect(result.current.data?.metrics.sampleCountToday).toBe(2);
    expect(result.current.data?.metrics.completedToday).toBe(1);
    expect(result.current.data?.metrics.studyCountToday).toBe(1);
  });
});
