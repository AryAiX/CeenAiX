import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { rejectLabOrder } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('rejectLabOrder (QA-406)', () => {
  it('sends the trimmed reason', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);

    await rejectLabOrder('order-1', '  Sample haemolysed  ');

    expect(supabase.rpc).toHaveBeenCalledWith('lab_reject_order', {
      target_order_id: 'order-1',
      rejection_reason: 'Sample haemolysed',
    });
  });

  it('never sends "No reason provided": a reason is required', async () => {
    await expect(rejectLabOrder('order-1', '   ')).rejects.toThrow('Give a reason');
    await expect(rejectLabOrder('order-1', 'x'.repeat(501))).rejects.toThrow('too long');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('passes the database reason on', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Only orders without results can be rejected.' },
    } as never);

    await expect(rejectLabOrder('order-1', 'Wrong tube')).rejects.toThrow('Only orders without results');
  });
});
