import { render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabPortalNabidhEvent } from '../../hooks';
import i18n from '../../i18n';
import { LabDashboard } from './Portal';
import { labPortalData } from './test-fixtures';

const event = (id: string, resourceType: string, status: LabPortalNabidhEvent['status']): LabPortalNabidhEvent => ({
  id,
  labId: 'lab-1',
  resourceType,
  referenceCode: `REF-${id}`,
  patientName: 'Test Patient',
  status,
  reason: null,
  submittedAt: null,
  createdAt: '2026-12-04T06:00:00.000Z',
});

const renderWith = (nabidhEvents: LabPortalNabidhEvent[]) => {
  const submitted = nabidhEvents.filter((e) => e.status === 'submitted').length;
  const pending = nabidhEvents.filter((e) => e.status === 'pending').length;
  const failed = nabidhEvents.filter((e) => e.status === 'failed').length;
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      nabidhEvents,
      metrics: { ...labPortalData().metrics, nabidhSubmitted: submitted, nabidhPending: pending, nabidhFailed: failed },
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab dashboard NABIDH card (QA-387)', () => {
  it('does not claim a live connection', () => {
    const page = renderWith([event('1', 'Observation', 'submitted')]);

    expect(page).not.toHaveTextContent(/Connected/);
    expect(page).not.toHaveTextContent(/synced \d+s ago/);
    expect(within(page).getByText('Status as recorded in CeenAiX.')).toBeInTheDocument();
  });

  it('shows lab and radiology figures separately', () => {
    const page = renderWith([
      event('1', 'Observation', 'submitted'),
      event('2', 'Observation', 'pending'),
      event('3', 'Observation', 'pending'),
      event('4', 'ImagingStudy', 'submitted'),
    ]);

    expect(within(page).getByText('Lab: 1 of 3 sent (33%)')).toBeInTheDocument();
    expect(within(page).getByText('Radiology: 1 of 1 sent (100%)')).toBeInTheDocument();
    expect(within(page).getByText('Total 4 · Pending 2 · Failed 0')).toBeInTheDocument();
  });

  it('shows 100% when everything was sent, not 0%', () => {
    const page = renderWith([event('1', 'Observation', 'submitted'), event('2', 'Observation', 'submitted')]);

    expect(within(page).getByText('Lab: 2 of 2 sent (100%)')).toBeInTheDocument();
    expect(within(page).getByText('Radiology: nothing to send yet')).toBeInTheDocument();
  });

  it('counts failed records', () => {
    const page = renderWith([event('1', 'Observation', 'failed'), event('2', 'Observation', 'submitted')]);

    expect(within(page).getByText('Lab: 1 of 2 sent (50%)')).toBeInTheDocument();
    expect(within(page).getByText('Total 2 · Pending 0 · Failed 1')).toBeInTheDocument();
  });

  it('is in Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    const page = renderWith([event('1', 'Observation', 'submitted'), event('2', 'Observation', 'pending')]);

    expect(within(page).getByRole('heading', { name: 'إرسالات نابض (NABIDH)' })).toBeInTheDocument();
    expect(within(page).getByText('المختبر: أُرسل ١ من ٢ (٥٠٪)')).toBeInTheDocument();
    expect(within(page).getByText('الإجمالي ٢ · قيد الانتظار ١ · فشل ٠')).toBeInTheDocument();
  });
});
