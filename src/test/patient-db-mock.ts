import { vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from './supabase-mock';

/**
 * A small table map for patient page tests: each table answers with its rows (or a `{ data, error }` result),
 * optionally after a delay (PATIENT_TEST_DELAY_MS) for the slow-answer check. Needs `vi.mock('../lib/supabase')`
 * with `{ supabase: { from: vi.fn(), rpc: vi.fn() } }` in the test file.
 */
export type PatientTableEntry = unknown[] | { data: unknown; error: unknown };
export type PatientTables = Record<string, PatientTableEntry>;

export function mockPatientDatabase(
  tables: PatientTables,
  rpc: Record<string, { data: unknown; error: unknown }> = {},
  delayMs = Number(process.env.PATIENT_TEST_DELAY_MS ?? 0)
) {
  const answer = <T,>(result: T) =>
    delayMs ? new Promise<T>((resolve) => setTimeout(() => resolve(result), delayMs)) : Promise.resolve(result);

  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const entry = tables[table];
    const result = entry === undefined || Array.isArray(entry) ? { data: entry ?? [], error: null, count: 0 } : entry;
    const builder = createSupabaseQueryBuilder(result as never);
    const later = answer(result);
    builder.then = later.then.bind(later) as never;
    builder.maybeSingle = vi.fn(() => later);
    builder.single = vi.fn(() => later);
    (builder as unknown as Record<string, unknown>).upsert = vi.fn(() => builder);
    return builder;
  }) as never);

  vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
    answer(rpc[name] ?? { data: null, error: null })) as never);
}
