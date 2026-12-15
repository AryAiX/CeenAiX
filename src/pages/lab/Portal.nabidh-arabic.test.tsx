import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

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
import { LabNabidhSync } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

let previousTz: string | undefined;
let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderNabidh = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      nabidhEvents: [
        // 06:30 UTC = 10:30 in Dubai (01:30 in New York).
        labNabidhEvent({ id: 's', referenceCode: 'OBS-9', patientName: 'Sent Patient', status: 'submitted', submittedAt: '2026-12-08T06:30:00.000Z' }),
        labNabidhEvent({ id: 'p', referenceCode: 'OBS-8', patientName: 'Open Patient', status: 'pending', reason: null }),
      ],
    }),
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

describe('NABIDH page in Arabic, Dubai time and on a phone (QA-449)', () => {
  it('shows times in Dubai time', () => {
    const page = renderNabidh();

    expect(within(page).getByRole('row', { name: /Sent Patient/ })).toHaveTextContent('Dec 8 10:30');
    expect(page).not.toHaveTextContent(/1:30 AM/);
  });

  it('is in Arabic, with columns that follow the reading direction', async () => {
    await i18n.changeLanguage('ar');
    const page = renderNabidh();

    expect(within(page).getByRole('heading', { name: 'منصة نابض لتبادل المعلومات الصحية' })).toBeInTheDocument();
    expect(within(page).getByRole('columnheader', { name: 'المريض' })).toHaveClass('text-start');
    expect(page).toHaveTextContent('قيد الانتظار');
    expect(page).toHaveTextContent('بانتظار الإرسال');
    expect(page).not.toHaveTextContent(/Health Information Exchange|Vendor ID|Lab results|Radiology reports|Awaiting|Date \/ time|pending|submitted/);
    expect(page.querySelector('.text-left, .text-right')).toBeNull();
  });

  it('lists today’s submissions as cards on a phone', () => {
    restoreScreen = mockScreen(true);
    const page = renderNabidh();

    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
    expect(within(page).getByText('Sent Patient').closest('li')).toHaveTextContent('Dec 8 10:30 · Observation');
  });
});
