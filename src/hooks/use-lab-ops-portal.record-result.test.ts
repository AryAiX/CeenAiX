import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { recordLabItemResult } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('recordLabItemResult (QA-415)', () => {
  it('saves the value with the flag through the new database function', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-1', status: 'resulted' }, error: null } as never);

    await recordLabItemResult({ itemId: 'item-1', resultValue: ' 6.9 ', resultUnit: 'mmol/L', flag: 'HH' });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', {
      target_item_id: 'item-1',
      result_value: '6.9',
      result_unit: 'mmol/L',
      result_flag: 'HH',
    });
  });

  it('fails when the database returns no row', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);

    await expect(recordLabItemResult({ itemId: 'item-1', resultValue: '4.2', resultUnit: null, flag: null })).rejects.toThrow(
      'was not saved'
    );
  });

  it('needs a value', async () => {
    await expect(recordLabItemResult({ itemId: 'item-1', resultValue: '  ', resultUnit: null, flag: null })).rejects.toThrow(
      'Enter a result value'
    );
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
