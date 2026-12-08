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
import { LabAnalytics } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderAnalytics = (nabidhEvents: LabPortalNabidhEvent[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ nabidhEvents }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabAnalytics />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const events = [
  labNabidhEvent({ id: 'a', referenceCode: 'A', status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z' }),
  labNabidhEvent({ id: 'b', referenceCode: 'B', status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z' }),
  labNabidhEvent({ id: 'c', referenceCode: 'C', status: 'pending' }),
  labNabidhEvent({ id: 'd', referenceCode: 'D', status: 'failed' }),
];

describe('Analytics NABIDH figures (QA-453)', () => {
  it('shows the real NABIDH figures, not the fixed 99.7%', () => {
    const page = renderAnalytics(events);

    expect(page).not.toHaveTextContent(/99\.7%|2 failed submissions \(resolved\)|0 currently failed|DHA Compliance Rate/);
    expect(page).toHaveTextContent('Sent to NABIDH: 2 of 4 records');
    expect(page).toHaveTextContent('1 pending · 1 failed');
    expect(within(page).getByText('Sent to NABIDH').parentElement).toHaveTextContent('50%');
    expect(within(page).getByRole('link', { name: 'Open the NABIDH page' })).toHaveAttribute('href', '/lab/nabidh');
  });

  it('shows — when there are no NABIDH records', () => {
    const page = renderAnalytics([]);

    expect(page).toHaveTextContent('Sent to NABIDH: 0 of 0 records');
    expect(within(page).getByText('Sent to NABIDH').parentElement).toHaveTextContent('—');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderAnalytics(events);

    expect(page).toHaveTextContent('المُرسل إلى نابض: ٢ من ٤ سجلًا');
    expect(page).toHaveTextContent('٥٠٪');
  });
});
