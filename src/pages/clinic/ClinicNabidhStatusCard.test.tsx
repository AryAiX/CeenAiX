import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { supabase } from '../../lib/supabase';
import { ClinicNabidhStatusCard } from './ClinicNabidhStatusCard';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

const card = (overrides: Record<string, unknown> = {}) => ({
  has_settings: true,
  enabled: true,
  has_facility_code: true,
  has_credentials: true,
  credentials_expiry: '2027-06-30',
  facility_license_expiry: '2027-12-31',
  last_7_days: { queued: 1, blocked: 1, sent: 2, accepted: 5, failed: 1 },
  needs_attention: 3,
  ...overrides,
});

const NOT_SET_UP = {
  has_settings: false,
  enabled: false,
  has_facility_code: false,
  has_credentials: false,
  credentials_expiry: null,
  facility_license_expiry: '2027-12-31',
  last_7_days: { queued: 0, blocked: 0, sent: 0, accepted: 0, failed: 0 },
  needs_attention: 0,
};

const renderCard = (answer: unknown) => {
  vi.mocked(supabase.rpc).mockResolvedValue(answer as never);
  render(
    <MemoryRouter initialEntries={['/clinic/dashboard']}>
      <Routes>
        <Route path="/clinic/dashboard" element={<ClinicNabidhStatusCard />} />
        <Route path="/clinic/settings" element={<p>Settings page</p>} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T08:00:00Z')); // 12:00 Dubai, 23 Dec
});

afterEach(async () => {
  vi.useRealTimers();
  vi.mocked(supabase.rpc).mockReset();
  await i18n.changeLanguage('en');
});

describe('ClinicNabidhStatusCard (QA-600, B-C03)', () => {
  it('says "Not set up" with a way to set it up, and never claims anything is synced', async () => {
    renderCard({ data: NOT_SET_UP, error: null });

    const state = await screen.findByTestId('dashboard-nabidh-state');
    expect(state).toHaveTextContent('Not set up');
    expect(state).toHaveAttribute('data-state', 'not_set_up');
    expect(screen.getByTestId('dashboard-nabidh-state-text')).toHaveTextContent('Not set up. Nothing is sent to NABIDH.');
    expect(screen.queryByText('Last 7 days')).not.toBeInTheDocument();
    expect(screen.queryByText(/sync/i)).not.toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_nabidh_status_card');

    fireEvent.click(screen.getByRole('button', { name: 'Set up NABIDH' }));
    expect(await screen.findByText('Settings page')).toBeInTheDocument();
  });

  it('shows the last 7 days by status and the visits that need attention when NABIDH is on', async () => {
    renderCard({ data: card(), error: null });

    expect(await screen.findByTestId('dashboard-nabidh-state')).toHaveTextContent('On');
    expect(screen.queryByTestId('dashboard-nabidh-state-text')).not.toBeInTheDocument();
    expect(screen.getByText('Last 7 days')).toBeInTheDocument();
    const counts = ['queued', 'sent', 'accepted', 'failed', 'blocked'].map(
      (status) => screen.getByTestId(`dashboard-nabidh-count-${status}`).textContent
    );
    expect(counts).toEqual(['Queued1', 'Sent2', 'Accepted5', 'Failed1', 'Blocked1']);
    expect(screen.getByTestId('dashboard-nabidh-attention')).toHaveTextContent('3 visits failed or are blocked. Check them in Settings.');
    expect(screen.queryByTestId('dashboard-nabidh-expiry-licence')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-nabidh-expiry-credentials')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open NABIDH settings' }));
    expect(await screen.findByText('Settings page')).toBeInTheDocument();
  });

  it('warns when the DHA licence has expired and when the credentials expire within 30 days (clinic day)', async () => {
    renderCard({ data: card({ facility_license_expiry: '2026-12-22', credentials_expiry: '2027-01-22', needs_attention: 0 }), error: null });

    const licence = await screen.findByTestId('dashboard-nabidh-expiry-licence');
    expect(licence).toHaveTextContent(`Your DHA facility licence expired on ${formatClinicDate('2026-12-22', 'en')}.`);
    expect(screen.getByTestId('dashboard-nabidh-expiry-credentials')).toHaveTextContent(
      `Your NABIDH credentials expire on ${formatClinicDate('2027-01-22', 'en')}.`
    );
    expect(screen.queryByTestId('dashboard-nabidh-attention')).not.toBeInTheDocument();
  });

  it('says the credentials are missing when NABIDH is on without them', async () => {
    renderCard({ data: card({ has_credentials: false, credentials_expiry: null }), error: null });
    expect(await screen.findByTestId('dashboard-nabidh-state')).toHaveTextContent('Credentials missing');
    expect(screen.getByTestId('dashboard-nabidh-state-text')).toHaveTextContent(/not sent until NABIDH credentials are saved/);
  });

  it('shows a plain message with Retry, not the database text, when loading fails', async () => {
    renderCard({ data: null, error: { code: '42501', message: 'Only active clinic staff can view NABIDH status.' } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load NABIDH status. Please try again.');
    expect(screen.queryByText(/Only active clinic staff/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-nabidh-state')).not.toBeInTheDocument();

    vi.mocked(supabase.rpc).mockResolvedValue({ data: card(), error: null } as never);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('dashboard-nabidh-state')).toHaveTextContent('On');
  });

  it('shows the card in Arabic with Arabic digits and dates', async () => {
    await i18n.changeLanguage('ar');
    renderCard({ data: card({ facility_license_expiry: '2027-01-10' }), error: null });

    expect(await screen.findByTestId('dashboard-nabidh-state')).toHaveTextContent('مُفعّل');
    expect(screen.getByRole('heading', { name: 'نبض (NABIDH)' })).toBeInTheDocument();
    expect(screen.getByText('آخر ٧ أيام')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-nabidh-count-accepted')).toHaveTextContent('٥');
    expect(screen.getByTestId('dashboard-nabidh-attention')).toHaveTextContent('٣ زيارات فشلت أو متوقفة. راجعها في الإعدادات.');
    expect(screen.getByTestId('dashboard-nabidh-expiry-licence')).toHaveTextContent(formatClinicDate('2027-01-10', 'ar'));
    expect(screen.getByRole('button', { name: 'فتح إعدادات نبض' })).toBeInTheDocument();
    for (const english of ['Last 7 days', 'Accepted', 'Open NABIDH settings', 'On']) {
      expect(screen.queryByText(english)).not.toBeInTheDocument();
    }
  });
});
