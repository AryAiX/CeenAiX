import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { reviewLabQcFailure } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('reviewLabQcFailure (QA-425)', () => {
  it('saves trimmed notes and the action, and checks the review time', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'qc-1', reviewed_at: '2026-12-07T09:00:00Z' }, error: null } as never);

    await reviewLabQcFailure({ runId: 'qc-1', failureNotes: '  Recalibrated  ', action: 'maintenance' });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_review_qc_failure', {
      p_run_id: 'qc-1',
      p_failure_notes: 'Recalibrated',
      p_action: 'maintenance',
    });
  });

  it('needs notes, and fails when nothing was saved', async () => {
    await expect(reviewLabQcFailure({ runId: 'qc-1', failureNotes: '  ', action: 'maintenance' })).rejects.toThrow('Describe the corrective action');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    await expect(reviewLabQcFailure({ runId: 'qc-1', failureNotes: 'x', action: 'maintenance' })).rejects.toThrow('was not saved');
  });
});
