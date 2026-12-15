import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { releaseLabOrder } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('releaseLabOrder (QA-396)', () => {
  it('releases through the database function and accepts the released order', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'order-1', results_released_at: '2026-12-04T06:00:00.000Z' },
      error: null,
    } as never);

    await releaseLabOrder('order-1');

    expect(supabase.rpc).toHaveBeenCalledWith('lab_release_order', { target_order_id: 'order-1' });
  });

  it('fails when the database returns no row', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);

    await expect(releaseLabOrder('order-1')).rejects.toThrow('was not released');
  });

  it('fails when the returned order has no release time', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'order-1', results_released_at: null }, error: null } as never);

    await expect(releaseLabOrder('order-1')).rejects.toThrow('was not released');
  });

  it('passes the database reason on', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Tell the doctor about the critical value on this order before releasing it.' },
    } as never);

    await expect(releaseLabOrder('order-1')).rejects.toThrow('Tell the doctor about the critical value');
  });
});
