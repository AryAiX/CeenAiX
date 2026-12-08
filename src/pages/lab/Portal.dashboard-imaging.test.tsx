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
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderDashboard = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(overrides), loading: false, error: null, refetch: vi.fn() });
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

const waiting = Array.from({ length: 5 }, (_, index) =>
  labImagingStudy({ id: `wait-${index}`, patientName: `Waiting ${index}`, status: 'report_pending', tatMinutes: 600 }),
);

describe('Lab dashboard imaging card (QA-392)', () => {
  it('counts every study waiting for a report, not only the rows shown', () => {
    const page = renderDashboard({ imagingStudies: waiting });

    const section = within(page).getByTestId('dashboard-imaging-report-pending');
    expect(section).toHaveTextContent('Waiting for report (5)');
    expect(within(section).getAllByText(/^Waiting \d$/)).toHaveLength(3);
  });

  it('has no made-up "OVERDUE" mark', () => {
    const page = renderDashboard({ imagingStudies: waiting });

    expect(within(page).getByTestId('dashboard-imaging-report-pending')).toHaveTextContent('10h');
    expect(page).not.toHaveTextContent('OVERDUE');
  });

  it('does not call the stored time "remaining" or make up a room', () => {
    const page = renderDashboard({
      imagingStudies: [labImagingStudy({ id: 'scan', status: 'scanning', room: null, tatMinutes: 30 })],
    });

    const section = within(page).getByTestId('dashboard-imaging-scanning');
    expect(section).toHaveTextContent('Scanning now (1)');
    expect(section).not.toHaveTextContent('remaining');
    expect(section).not.toHaveTextContent('Scanner');
  });

  it('counts every scheduled study and links to the Imaging Queue for the rest', () => {
    const page = renderDashboard({
      imagingStudies: Array.from({ length: 4 }, (_, index) =>
        labImagingStudy({ id: `sch-${index}`, status: 'scheduled', scheduledAt: '2026-12-07T06:00:00.000Z' }),
      ),
    });

    const section = within(page).getByTestId('dashboard-imaging-scheduled');
    expect(section).toHaveTextContent('Scheduled (4)');
    // 06:00 UTC is 10:00 in Dubai.
    expect(section).toHaveTextContent('10:00');
    fireEvent.click(within(page).getByRole('button', { name: 'See all in the Imaging Queue →' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/imaging/queue');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard({ imagingStudies: waiting });

    expect(within(page).getByTestId('dashboard-imaging-report-pending')).toHaveTextContent('(٥)');
  });
});
