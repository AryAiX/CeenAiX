import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
import {
  LabAnalytics,
  LabDashboard,
  LabImagingQueue,
  LabNabidhSync,
  LabQualityControl,
  LabQueue,
  LabRadiologyReports,
} from './Portal';
import { labImagingStudy, labPortalData, labSample } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderPage = (Page: () => JSX.Element, overrides: Partial<LabPortalData> = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(overrides), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab empty states (QA-467)', () => {
  it('Lab queue: says the queue is empty instead of showing only table headers', () => {
    const page = renderPage(LabQueue);

    const empty = within(page).getByTestId('lab-queue-empty');
    expect(empty).toHaveTextContent('No samples in the queue yet.');
    expect(within(empty).queryByRole('button')).not.toBeInTheDocument();
  });

  it('Lab queue: says no sample matches, and Reset brings them back', () => {
    const page = renderPage(LabQueue, { samples: [labSample({ id: 's1', patientName: 'Queue Patient' })] });

    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), { target: { value: 'nobody' } });
    const empty = within(page).getByTestId('lab-queue-empty');
    expect(empty).toHaveTextContent('No samples match these filters.');
    fireEvent.click(within(empty).getByRole('button', { name: 'Reset' }));
    expect(within(page).queryByTestId('lab-queue-empty')).not.toBeInTheDocument();
  });

  it('Imaging queue: says there are no studies, or none match the filters', () => {
    const empty = renderPage(LabImagingQueue);
    expect(within(empty).getByTestId('imaging-queue-empty')).toHaveTextContent('No imaging studies yet.');
  });

  it('Imaging queue: a filter with no match says so and can be reset', () => {
    const page = renderPage(LabImagingQueue, { imagingStudies: [labImagingStudy({ id: 'i1', status: 'scanning' })] });

    fireEvent.click(within(page).getByRole('button', { name: 'Complete' }));
    const empty = within(page).getByTestId('imaging-queue-empty');
    expect(empty).toHaveTextContent('No studies match these filters.');
    fireEvent.click(within(empty).getByRole('button', { name: 'Reset' }));
    expect(within(page).queryByTestId('imaging-queue-empty')).not.toBeInTheDocument();
  });

  it('Dashboard: the lab and imaging cards say they are empty', () => {
    const page = renderPage(LabDashboard);

    expect(within(page).getByTestId('dashboard-queue-empty')).toHaveTextContent('No samples in the queue yet.');
    expect(within(page).getByTestId('dashboard-imaging-empty')).toHaveTextContent('No study is scanning, waiting for a report or scheduled.');
  });

  it('Quality control: an empty log says so and names the button to use', () => {
    const page = renderPage(LabQualityControl);

    expect(page).toHaveTextContent('No QC runs recorded yet. Use "Log New QC Run" to add one.');
    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
  });

  it('NABIDH: nothing submitted today says so', () => {
    const page = renderPage(LabNabidhSync);

    expect(page).toHaveTextContent('Nothing has been submitted to NABIDH today.');
    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
  });

  it('Analytics: no critical values and no radiology studies say so', () => {
    const page = renderPage(LabAnalytics);

    expect(page).toHaveTextContent('No critical values today.');
    expect(page).not.toHaveTextContent('No critical value has been notified today.');
    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
    const modality = within(page).getByText('Radiology by modality').parentElement as HTMLElement;
    expect(modality).toHaveTextContent('Nothing in this period.');
  });

  it('Radiology reports: an empty tab and an empty page say so', () => {
    const page = renderPage(LabRadiologyReports);

    expect(page).toHaveTextContent('No studies in this tab.');
    expect(page).toHaveTextContent('No studies are waiting for a report.');
    expect(page).not.toHaveTextContent('Select a study from the list');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabQueue);

    expect(within(page).getByTestId('lab-queue-empty')).toHaveTextContent('لا توجد عينات في قائمة الانتظار بعد.');
  });
});
