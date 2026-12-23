import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { recordLabItemResult } from './use-lab-ops-portal';

afterEach(() => {
  vi.clearAllMocks();
});

describe('recordLabItemResult with the instrument (QA-608, B-L03)', () => {
  it('sends the instrument when one is given, and null to clear it', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-1', status: 'resulted' }, error: null } as never);

    await recordLabItemResult({ itemId: 'item-1', resultValue: '5.4', resultUnit: 'mmol/L', flag: null, equipmentId: 'eq-1' });
    await recordLabItemResult({ itemId: 'item-1', resultValue: '5.4', resultUnit: 'mmol/L', flag: null, equipmentId: null });

    expect(vi.mocked(supabase.rpc).mock.calls[0]).toEqual([
      'lab_record_item_result',
      { target_item_id: 'item-1', result_value: '5.4', result_unit: 'mmol/L', result_flag: null, p_equipment_id: 'eq-1' },
    ]);
    expect(vi.mocked(supabase.rpc).mock.calls[1][1]).toEqual(expect.objectContaining({ p_equipment_id: null }));
  });

  it('keeps the saved instrument when none is given (the 4-argument call)', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-1', status: 'resulted' }, error: null } as never);

    await recordLabItemResult({ itemId: 'item-1', resultValue: '5.4', resultUnit: null, flag: null });

    expect(vi.mocked(supabase.rpc).mock.calls[0][1]).not.toHaveProperty('p_equipment_id');
  });
});
