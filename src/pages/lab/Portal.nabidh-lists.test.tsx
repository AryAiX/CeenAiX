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

import { useLabOpsPortal, type LabPortalNabidhEvent } from '../../hooks';
import i18n from '../../i18n';
import { LabNabidhSync } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 8 Dec in Dubai.
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderNabidh = (events: LabPortalNabidhEvent[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ nabidhEvents: events }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabNabidhSync />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const panel = (page: HTMLElement, title: string) =>
  within(page).getByRole('heading', { name: title }).closest('section, div.rounded-2xl, [class*="rounded"]')?.parentElement as HTMLElement;

describe('NABIDH lists and counts (QA-447)', () => {
  it('counts a lab DiagnosticReport under Lab only, with the real failed count', () => {
    const page = renderNabidh([
      labNabidhEvent({ id: 'a', resourceType: 'DiagnosticReport', referenceCode: 'LAB-DR-1', status: 'failed' }),
      labNabidhEvent({ id: 'b', resourceType: 'Observation', referenceCode: 'OBS-1', status: 'pending' }),
      labNabidhEvent({ id: 'c', resourceType: 'DiagnosticReport', referenceCode: 'RAD-DR-1', status: 'failed' }),
      labNabidhEvent({ id: 'd', resourceType: 'ImagingStudy', referenceCode: 'IMG-1', status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z' }),
    ]);

    // QA-449: the panel titles are translated ("Lab results", "Radiology reports").
    const lab = panel(page, '🧪 Lab results');
    const rad = panel(page, '🩻 Radiology reports');
    expect(lab).toHaveTextContent('Submitted: 0/2');
    expect(lab).toHaveTextContent('1 pending · 1 failed');
    expect(rad).toHaveTextContent('Submitted: 1/2');
    expect(rad).toHaveTextContent('0 pending · 1 failed');
  });

  it('lists every open event 50 at a time (was 5)', () => {
    const page = renderNabidh(
      Array.from({ length: 60 }, (_, index) =>
        labNabidhEvent({ id: `e-${index}`, referenceCode: `OBS-${index}`, patientName: `Test Patient ${index}` }),
      ),
    );

    expect(within(page).getByText('Test Patient 49')).toBeInTheDocument();
    expect(within(page).queryByText('Test Patient 59')).not.toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (10 left)' }));
    expect(within(page).getByText('Test Patient 59')).toBeInTheDocument();
  });

  it('lists only what was submitted today in Dubai time', () => {
    const page = renderNabidh([
      // 01:00 on 8 Dec in Dubai (still 7 Dec in New York): today.
      labNabidhEvent({ id: 't', referenceCode: 'TODAY-1', patientName: 'Today Patient', status: 'submitted', submittedAt: '2026-12-07T21:00:00.000Z' }),
      // 23:00 on 7 Dec in Dubai: yesterday.
      labNabidhEvent({ id: 'y', referenceCode: 'YDAY-1', patientName: 'Yesterday Patient', status: 'submitted', submittedAt: '2026-12-07T19:00:00.000Z' }),
    ]);

    expect(within(page).getByRole('heading', { name: 'Submitted today (1)' })).toBeInTheDocument();
    const table = within(page).getByRole('table');
    expect(table).toHaveTextContent('Today Patient');
    expect(table).not.toHaveTextContent('Yesterday Patient');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderNabidh([labNabidhEvent({ status: 'failed' })]);

    expect(page).toHaveTextContent('٠ قيد الانتظار · ١ فاشلة');
    expect(page).toHaveTextContent('المُرسلة اليوم (٠)');
  });
});
