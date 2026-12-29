import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn(), useLabUnreadNotifications: vi.fn(() => 0) };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabDashboard } from './Portal';
import { labImagingStudy, labPortalData, labSample } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

const data = (): Partial<LabPortalData> => ({
  samples: [
    labSample({ id: 'stat-1', patientName: 'Stat Patient', priority: 'STAT', status: 'ordered' }),
    labSample({ id: 'urgent-1', patientName: 'Urgent Patient', priority: 'Urgent', status: 'processing' }),
    labSample({ id: 'routine-1', patientName: 'Routine Patient', priority: 'Routine', status: 'resulted' }),
    labSample({ id: 'routine-2', patientName: 'Done Patient', priority: 'Routine', status: 'reviewed' }),
  ],
  imagingStudies: [
    labImagingStudy({ id: 'ct', modality: 'CT', patientName: 'CT Patient', status: 'scanning' }),
    labImagingStudy({ id: 'mri', modality: 'MRI', patientName: 'MRI Patient', status: 'scanning' }),
  ],
});

const renderDashboard = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(data()), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter initialEntries={['/lab/dashboard']}>
      <Routes>
        <Route path="/lab/dashboard" element={<LabDashboard />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab dashboard buttons (QA-390)', () => {
  it('the priority chips filter the sample list', () => {
    const page = renderDashboard();
    const chips = within(page).getByRole('group', { name: 'Priority' });

    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All (4)', 'STAT (1)', 'Urgent (1)', 'Routine (2)']);
    expect(within(chips).getByRole('button', { name: 'All (4)' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(chips).getByRole('button', { name: 'Routine (2)' }));

    expect(within(chips).getByRole('button', { name: 'Routine (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(page).toHaveTextContent('Routine Patient');
    expect(page).not.toHaveTextContent('Stat Patient');
    expect(page).not.toHaveTextContent('Urgent Patient');
  });

  it('"Open" goes to Orders for an ordered sample', () => {
    renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Open the order of Stat Patient' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/orders');
  });

  it('"Open" goes to that sample on Results once it is collected', () => {
    renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: 'Open the order of Urgent Patient' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/results?order=urgent-1');
  });

  it('has no disabled sample buttons, and none for a released sample', () => {
    const page = renderDashboard();

    expect(within(page).queryByRole('button', { name: /Notify|Process|View$/ })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Open the order of Done Patient' })).not.toBeInTheDocument();
    expect(within(page).getAllByRole('button').filter((b) => b.hasAttribute('disabled'))).toEqual([]);
  });

  it('the modality chips come from the data and filter the imaging list', () => {
    const page = renderDashboard();
    const chips = within(page).getByRole('group', { name: 'Modality' });

    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All modalities', 'CT', 'MRI']);
    fireEvent.click(within(chips).getByRole('button', { name: 'MRI' }));

    expect(within(chips).getByRole('button', { name: 'MRI' })).toHaveAttribute('aria-pressed', 'true');
    expect(page).toHaveTextContent('MRI Patient');
    expect(page).not.toHaveTextContent('CT Patient');
  });

  it('has no "Submit All Pending" or disabled "Generate Handoff Report"', () => {
    const page = renderDashboard();

    expect(within(page).queryByRole('button', { name: /Submit All Pending/ })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /Generate Handoff Report/ })).not.toBeInTheDocument();
    // QA-609 (B-L08): the real handoff report (tested in Portal.dashboard-handoff.test.tsx).
    expect(within(page).getByRole('button', { name: 'Handoff report' })).toBeEnabled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard();

    expect(within(page).getByRole('group', { name: 'الأولوية' })).toHaveTextContent('عاجل (١)');
    expect(within(page).getByRole('button', { name: 'فتح طلب Stat Patient' })).toHaveTextContent('فتح');
  });
});
