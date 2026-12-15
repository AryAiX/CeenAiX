import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const renderWith = (overrides: Partial<LabPortalSample>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          id: 'order-1',
          patientName: 'Test Patient Locked',
          status: 'resulted',
          tests: [labSampleTest({ itemId: 'item-g', testName: 'Glucose', resultValue: '5.1', referenceMin: '3.9', referenceMax: '5.5' })],
          ...overrides,
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results after release (QA-416)', () => {
  it('shows a released order read-only, with no save or release buttons', () => {
    const page = renderWith({ releasedAt: '2026-12-07T05:00:00.000Z' });

    expect(within(page).getByRole('status')).toHaveTextContent("Released to the patient on Dec 7 at 09:00. Results can't be changed here.");
    expect(within(page).getByLabelText('Result for Glucose')).toBeDisabled();
    expect(within(page).getByRole('combobox', { name: 'Flag for Glucose' })).toBeDisabled();
    expect(within(page).queryByRole('button', { name: /^(Save results|Release results|Verify & Release|Release & Notify Doctor)$/ })).not.toBeInTheDocument();
  });

  it('offers no result entry for a doctor-reviewed order', () => {
    const page = renderWith({ status: 'reviewed' });

    expect(within(page).queryByLabelText('Result for Glucose')).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /^(Save results|Release results|Verify & Release|Release & Notify Doctor)$/ })).not.toBeInTheDocument();
  });

  it('still lets the lab correct a result before release', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-g', status: 'resulted' }, error: null } as never);
    const page = renderWith({});

    const input = within(page).getByLabelText('Result for Glucose');
    expect(input).toBeEnabled();
    fireEvent.change(input, { target: { value: '5.3' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

    await vi.waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', expect.objectContaining({ result_value: '5.3' })));
  });

  it('shows a plain message if the database refuses a change after release', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "Results of a released order can't be changed." } } as never);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = renderWith({});

    fireEvent.change(within(page).getByLabelText('Result for Glucose'), { target: { value: '5.3' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

    expect(await within(page).findByRole('alert')).toHaveTextContent("These results were already released, so they can't be changed.");
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderWith({ releasedAt: '2026-12-07T05:00:00.000Z' });

    expect(within(page).getByRole('status')).toHaveTextContent('لا يمكن تغيير النتائج هنا.');
  });
});
