import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { markLabSampleCollected } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

const answers = (...results: Array<{ data: unknown; error: unknown }>) => {
  results.forEach((result) => vi.mocked(supabase.rpc).mockResolvedValueOnce(result as never));
};

describe('markLabSampleCollected (QA-408)', () => {
  it('takes the order for the lab, then marks the sample collected', async () => {
    answers({ data: { id: 'order-1' }, error: null }, { data: { id: 'order-1', status: 'collected' }, error: null });

    await markLabSampleCollected('order-1');

    expect(supabase.rpc).toHaveBeenNthCalledWith(1, 'lab_claim_order', { target_order_id: 'order-1' });
    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'lab_confirm_specimen', { target_order_id: 'order-1' });
  });

  it('fails when the database returns no order', async () => {
    answers({ data: { id: 'order-1' }, error: null }, { data: null, error: null });

    await expect(markLabSampleCollected('order-1')).rejects.toThrow('was not marked as collected');
  });

  it('fails when the order is not collected afterwards', async () => {
    answers({ data: { id: 'order-1' }, error: null }, { data: { id: 'order-1', status: 'ordered' }, error: null });

    await expect(markLabSampleCollected('order-1')).rejects.toThrow('was not marked as collected');
  });

  it('stops when the claim fails', async () => {
    answers({ data: null, error: { message: 'Order not found or already claimed by another lab.' } });

    await expect(markLabSampleCollected('order-1')).rejects.toThrow('already claimed by another lab');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});
