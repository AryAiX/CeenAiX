import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
// QA-641: the image link has its own tests.
vi.mock('./ViewerLinkCard', () => ({ ViewerLinkCard: () => null }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalImagingStudy } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabRadiologyReports } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const renderReports = (studies: LabPortalImagingStudy[] = [labImagingStudy()]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: studies }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabRadiologyReports />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const saved = () => vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'study-1' }, error: null } as never);

describe('Radiology report saving and signing (QA-430)', () => {
  it('saves what was typed with the draft', async () => {
    saved();
    const page = renderReports();

    fireEvent.change(within(page).getByLabelText(/^Findings/), { target: { value: 'No focal lesion.' } });
    fireEvent.change(within(page).getByLabelText('Impression *'), { target: { value: 'Normal study.' } });
    fireEvent.change(within(page).getByLabelText('Recommendations'), { target: { value: 'No follow-up.' } });
    await act(async () => {
      fireEvent.click(within(page).getByRole('button', { name: 'Save draft' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_set_imaging_study_status', expect.objectContaining({
      p_study_id: 'study-1',
      p_status: 'reported',
      p_report_status: 'draft',
      p_findings: 'No focal lesion.',
      p_impression: 'Normal study.',
      p_recommendations: 'No follow-up.',
    }));
    expect(within(page).getByRole('status')).toHaveTextContent('Draft saved.');
  });

  it('will not submit or sign without an impression', () => {
    saved();
    const page = renderReports();

    fireEvent.click(within(page).getByRole('button', { name: 'Submit preliminary' }));
    expect(within(page).getByRole('alert')).toHaveTextContent('Enter the impression before submitting or signing.');
    fireEvent.click(within(page).getByRole('button', { name: 'Verify & sign report' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('asks before signing, then releases with the report text', async () => {
    saved();
    const page = renderReports();
    fireEvent.change(within(page).getByLabelText('Impression *'), { target: { value: 'Normal study.' } });

    fireEvent.click(within(page).getByRole('button', { name: 'Verify & sign report' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Sign and release this report?' });
    expect(dialog).toHaveTextContent('CT Chest report for Test Patient One');
    expect(supabase.rpc).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();

    fireEvent.click(within(page).getByRole('button', { name: 'Verify & sign report' }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sign and release' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_set_imaging_study_status', expect.objectContaining({
      p_status: 'released',
      p_report_status: 'final',
      p_impression: 'Normal study.',
    }));
  });

  it('keeps the dialog open with a plain message when the release is not saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    const page = renderReports();
    fireEvent.change(within(page).getByLabelText('Impression *'), { target: { value: 'Normal study.' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Verify & sign report' }));

    await act(async () => {
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sign and release' }));
    });

    expect(within(screen.getByRole('alertdialog')).getByRole('alert')).toHaveTextContent(/could not|not saved|try again/i);
  });

  it('shows a released report read-only, with no buttons that would change it', () => {
    const page = renderReports([
      labImagingStudy({ status: 'released', impression: 'Normal study.', findings: 'No focal lesion.' }),
    ]);
    fireEvent.click(within(page).getByRole('button', { name: /^Done/ }));

    expect(within(page).getByLabelText('Impression *')).toHaveValue('Normal study.');
    expect(within(page).getByLabelText('Impression *')).toHaveAttribute('readonly');
    expect(within(page).queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Verify & sign report' })).not.toBeInTheDocument();
    expect(page).toHaveTextContent('This report is signed and released. It can no longer be changed.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderReports();

    expect(within(page).getByRole('button', { name: 'تحقق ووقّع التقرير' })).toBeInTheDocument();
    expect(within(page).getByLabelText('الانطباع *')).toBeInTheDocument();
  });
});
