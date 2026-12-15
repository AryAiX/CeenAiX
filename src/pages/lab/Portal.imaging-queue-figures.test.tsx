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

import { useLabOpsPortal, type LabPortalImagingStudy } from '../../hooks';
import i18n from '../../i18n';
import { LabImagingOrders, LabImagingQueue, LabRadiologyReports } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 7 Dec in Dubai.
  vi.setSystemTime(new Date('2026-12-07T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderPage = (Page: () => JSX.Element, studies: LabPortalImagingStudy[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: studies }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const many = (count: number, overrides: Partial<LabPortalImagingStudy>) =>
  Array.from({ length: count }, (_, index) =>
    labImagingStudy({ id: `s-${index}`, accession: `ACC-${index}`, patientName: `Test Patient ${index}`, ...overrides }),
  );

describe('Imaging queue figures (QA-436)', () => {
  it('counts studies scheduled today in Dubai time, not every study', () => {
    const page = renderPage(LabImagingQueue, [
      // 01:00 on 7 Dec in Dubai (still 6 Dec in New York).
      labImagingStudy({ id: 'a', accession: 'A', status: 'scheduled', scheduledAt: '2026-12-06T21:00:00.000Z' }),
      labImagingStudy({ id: 'b', accession: 'B', status: 'report_pending', scheduledAt: '2026-12-07T05:00:00.000Z' }),
      // 23:00 on 6 Dec in Dubai: yesterday.
      labImagingStudy({ id: 'c', accession: 'C', status: 'released', scheduledAt: '2026-12-06T19:00:00.000Z' }),
      labImagingStudy({ id: 'd', accession: 'D', status: 'released', scheduledAt: '2026-11-01T05:00:00.000Z' }),
    ]);

    expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent('Imaging queue — Dec 7');
    expect(page).toHaveTextContent('2 scheduled today · 0 scanning · 1 waiting for a report · 1 scheduled');
  });

  it('has no fixed "Not yet arrived", "remaining" or "overdue" claims', () => {
    const page = renderPage(LabImagingQueue, [
      labImagingStudy({ id: 'a', accession: 'A', status: 'scheduled' }),
      labImagingStudy({ id: 'b', accession: 'B', status: 'scanning', tatMinutes: 30, room: null }),
      labImagingStudy({ id: 'c', accession: 'C', status: 'report_pending', tatMinutes: 500 }),
    ]);

    expect(page).not.toHaveTextContent(/Not yet arrived|remaining|Scanner|🔴|⚠️|OVERDUE/);
  });

  it('shows the done list 50 at a time', () => {
    const page = renderPage(LabImagingQueue, many(60, { status: 'released' }));

    expect(within(page).queryByText('Test Patient 59')).not.toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (10 left)' }));
    expect(within(page).getByText('Test Patient 59')).toBeInTheDocument();
  });

  it('shows imaging orders 50 at a time', () => {
    const page = renderPage(LabImagingOrders, many(60, { status: 'ordered' }));

    expect(page.querySelectorAll('article')).toHaveLength(50);
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (10 left)' }));
    expect(page.querySelectorAll('article')).toHaveLength(60);
  });

  it('shows the reports list 50 at a time, without "overdue"', () => {
    const page = renderPage(LabRadiologyReports, many(60, { status: 'report_pending', tatMinutes: 500 }));

    expect(page).not.toHaveTextContent(/overdue|OVERDUE|🔴/);
    expect(within(page).queryByText('Test Patient 59')).not.toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (10 left)' }));
    expect(within(page).getAllByText('Test Patient 59').length).toBeGreaterThan(0);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderPage(LabImagingQueue, [labImagingStudy({ status: 'scheduled', scheduledAt: '2026-12-07T05:00:00.000Z' })]);

    expect(page).toHaveTextContent('قائمة انتظار الأشعة');
    expect(page).toHaveTextContent('١ مجدولة اليوم');
  });
});
