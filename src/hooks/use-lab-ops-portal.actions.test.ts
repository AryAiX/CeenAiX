import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { useLabOpsActions } from './use-lab-ops-portal';

describe('lab actions (QA-420)', () => {
  it('offers only checked actions for samples and results', () => {
    const { result } = renderHook(() => useLabOpsActions(vi.fn()));
    const names = Object.keys(result.current);

    // Removed: unchecked, raw errors, and a result save without a flag.
    expect(names).not.toContain('saveItemResult');
    expect(names).not.toContain('claimSample');
    expect(names).not.toContain('confirmSpecimen');
    expect(names).not.toContain('startProcessing');

    // The checked ones the pages use.
    expect(names).toEqual(expect.arrayContaining(['recordItemResult', 'markSampleCollected', 'releaseOrder', 'rejectOrder']));
  });
});
