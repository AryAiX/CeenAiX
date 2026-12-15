import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { markLabCriticalValueNotified as mark } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('markLabCriticalValueNotified (QA-383)', () => {
  it('saves through the database function with who was told, never by a direct table update', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'cv-1', status: 'notified' }, error: null } as never);

    await mark('cv-1', '  Dr Test by phone  ');

    expect(supabase.rpc).toHaveBeenCalledWith('lab_mark_critical_value_notified', {
      p_critical_value_id: 'cv-1',
      p_notified_to: 'Dr Test by phone',
    });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('fails when the database returns no row (nothing was saved)', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);

    await expect(mark('cv-1', 'Dr Test')).rejects.toThrow('was not saved');
  });

  it('fails when the returned row is still pending', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'cv-1', status: 'pending' }, error: null } as never);

    await expect(mark('cv-1', 'Dr Test')).rejects.toThrow('was not saved');
  });

  it('passes the database reason on', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'This critical value has already been marked as notified.' },
    } as never);

    await expect(mark('cv-1', 'Dr Test')).rejects.toThrow('already been marked as notified');
  });

  it('requires who was told before calling the database', async () => {
    await expect(mark('cv-1', '   ')).rejects.toThrow('Say who was told');
    await expect(mark('cv-1', 'x'.repeat(201))).rejects.toThrow('too long');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
