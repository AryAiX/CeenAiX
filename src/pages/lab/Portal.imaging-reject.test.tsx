import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabImagingOrders } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const renderOrders = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      imagingStudies: [labImagingStudy({ id: 'new', accession: 'MRI-0001', status: 'ordered', studyName: 'MRI Knee' })],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabImagingOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Rejecting an imaging order (QA-433)', () => {
  it('uses a dialog, not a browser prompt, and needs a reason', () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('');
    const page = renderOrders();

    fireEvent.click(within(page).getByRole('button', { name: 'Reject' }));

    expect(prompt).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Reject this imaging order' });
    expect(dialog).toHaveTextContent('MRI-0001');
    expect(dialog).toHaveTextContent('MRI Knee');
    expect(within(dialog).getByLabelText('Reason')).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Reject order' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: '   ' } });
    expect(within(dialog).getByRole('button', { name: 'Reject order' })).toBeDisabled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('saves the reason and closes', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'new' }, error: null } as never);
    const page = renderOrders();
    fireEvent.click(within(page).getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: ' Duplicate order ' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reject order' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_reject_imaging_study', {
      p_study_id: 'new',
      p_rejection_reason: 'Duplicate order',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a plain message when the database refuses, not the raw error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'Only new imaging orders can be rejected.' } } as never);
    await i18n.changeLanguage('ar');
    const page = renderOrders();
    fireEvent.click(within(page).getByRole('button', { name: 'رفض' }));
    const dialog = screen.getByRole('dialog', { name: 'رفض طلب الأشعة هذا' });

    fireEvent.change(within(dialog).getByLabelText('السبب'), { target: { value: 'Duplicate order' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'رفض الطلب' }));
    });

    expect(within(dialog).getByRole('alert')).toHaveTextContent('لا يمكن رفض إلا طلبات الأشعة الجديدة.');
  });

  it('shows a plain message when accepting fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'This imaging step is not allowed (scheduled to scheduled).' } } as never);
    const page = renderOrders();

    await act(async () => {
      fireEvent.click(within(page).getByRole('button', { name: 'Accept & Schedule' }));
    });

    expect(within(page).getByRole('alert')).toHaveTextContent("This study can't move to that step from where it is now.");
  });
});
