import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          id: 'order-1',
          patientName: 'Test Patient Results',
          status: 'processing',
          tests: [
            labSampleTest({
              itemId: 'item-k',
              testName: 'Potassium',
              resultValue: null,
              resultUnit: 'mmol/L',
              referenceMin: '3.5',
              referenceMax: '5.0',
              referenceText: '3.5–5.0',
              status: 'processing',
            }),
          ],
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-k', status: 'resulted' }, error: null } as never);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderResults = () => {
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const saveDraft = (page: HTMLElement) => fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

describe('Lab results flag (QA-415)', () => {
  it('shows the flag worked out from the reference range before saving', () => {
    const page = renderResults();

    fireEvent.change(within(page).getByLabelText('Result for Potassium'), { target: { value: '5.6' } });

    expect(within(page).getByText('High', { selector: 'span' })).toBeInTheDocument();
  });

  it('saves with the flag the database works out (Auto)', async () => {
    const page = renderResults();
    fireEvent.change(within(page).getByLabelText('Result for Potassium'), { target: { value: '5.6' } });

    saveDraft(page);

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', {
        target_item_id: 'item-k',
        result_value: '5.6',
        result_unit: 'mmol/L',
        result_flag: null,
        // QA-608: the instrument is saved with the result (none chosen here).
        p_equipment_id: null,
      })
    );
    expect(supabase.rpc).not.toHaveBeenCalledWith('lab_save_item_result', expect.anything());
  });

  it('saves a critical result as critical when the lab marks it', async () => {
    const page = renderResults();
    fireEvent.change(within(page).getByLabelText('Result for Potassium'), { target: { value: '6.9' } });
    fireEvent.change(within(page).getByRole('combobox', { name: 'Flag for Potassium' }), { target: { value: 'HH' } });

    expect(within(page).getByText('Critical high', { selector: 'span' })).toBeInTheDocument();
    saveDraft(page);

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', expect.objectContaining({ result_flag: 'HH' }))
    );
  });

  it('shows the flag choices in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();

    const select = within(page).getByRole('combobox', { name: 'التصنيف لـ Potassium' });
    expect(within(select).getByRole('option', { name: 'مرتفع حرج' })).toBeInTheDocument();
  });
});
