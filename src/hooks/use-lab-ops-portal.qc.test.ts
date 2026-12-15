import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { logLabQcRun } from './use-lab-ops-portal';

const input = {
  instrumentName: 'QA Analyzer',
  department: 'laboratory',
  lotNumber: 'LOT-1',
  levelLabel: 'Level 1',
  resultLabel: 'Within acceptable range',
  status: 'passed' as const,
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('logLabQcRun (QA-424)', () => {
  it('sends no run time: the database uses the real time', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'run-1' }, error: null } as never);

    await logLabQcRun(input);

    const params = vi.mocked(supabase.rpc).mock.calls[0][1] as Record<string, unknown>;
    expect(params).not.toHaveProperty('p_run_at');
    expect(params).toMatchObject({ p_instrument_name: 'QA Analyzer', p_lot_number: 'LOT-1', p_status: 'passed' });
  });

  it('fails when the database returns no run', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);

    await expect(logLabQcRun(input)).rejects.toThrow('was not saved');
  });

  it('passes the database reason on', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "Choose one of your lab's instruments." } } as never);

    await expect(logLabQcRun(input)).rejects.toThrow("Choose one of your lab's instruments.");
  });
});
