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

import { useLabOpsPortal, type LabPortalQcRun } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabQualityControl } from './Portal';
import { labPortalData, labQcRun } from './test-fixtures';

const refetch = vi.fn();
let previousTz: string | undefined;

const renderQc = (runs: LabPortalQcRun[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ qcRuns: runs }),
    loading: false,
    error: null,
    refetch,
  });
  render(
    <MemoryRouter>
      <LabQualityControl />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab QC failure review (QA-425)', () => {
  it('offers a review on a failed run that has none, and saves notes and action', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'qc-f', reviewed_at: '2026-12-07T09:00:00Z' }, error: null } as never);
    const page = renderQc([labQcRun({ id: 'qc-f', status: 'failed', resultLabel: 'Outside acceptable range' })]);

    fireEvent.click(within(page).getByRole('button', { name: 'Review failure' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save review' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Replacement' }));
    fireEvent.change(within(dialog).getByLabelText('What was done'), { target: { value: 'Replaced reagent lot' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save review' }));

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('lab_review_qc_failure', {
      p_run_id: 'qc-f',
      p_failure_notes: 'Replaced reagent lot',
      p_action: 'replacement',
    });
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the saved review instead of the button', () => {
    const page = renderQc([
      labQcRun({
        id: 'qc-f',
        status: 'failed',
        reviewedAt: '2026-12-07T05:30:00.000Z',
        failureAction: 'maintenance',
        failureNotes: 'Recalibrated, rerun passed',
      }),
    ]);

    expect(within(page).queryByRole('button', { name: 'Review failure' })).not.toBeInTheDocument();
    expect(page).toHaveTextContent('Reviewed Dec 7 09:30 · Maintenance');
    expect(page).toHaveTextContent('Recalibrated, rerun passed');
  });

  it('shows a plain message when the run was already reviewed', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'This QC failure was already reviewed.' } } as never);
    const page = renderQc([labQcRun({ id: 'qc-f', status: 'failed' })]);

    fireEvent.click(within(page).getByRole('button', { name: 'Review failure' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What was done'), { target: { value: 'x' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save review' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This QC failure was already reviewed. Refresh the page to see it.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQc([labQcRun({ id: 'qc-f', status: 'failed' })]);

    fireEvent.click(within(page).getByRole('button', { name: 'مراجعة الإخفاق' }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'مراجعة إخفاق ضبط الجودة' })).toBeInTheDocument();
  });
});
