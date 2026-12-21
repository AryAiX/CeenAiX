import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { useAuth } from '../lib/auth-context';
import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import { PortalShell } from './PortalShell';

vi.mock('../hooks/use-patient-dashboard-alert', () => ({
  usePatientDashboardAlert: () => ({ data: null, loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() } }));

type InsertHandler = (payload: { new: Record<string, unknown> }) => void;
let pushNotification: InsertHandler | null = null;

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderShell = () =>
  render(
    <MemoryRouter initialEntries={['/patient/dashboard']}>
      <Routes>
        <Route
          path="/patient/dashboard"
          element={
            <PortalShell role="patient">
              <div>page</div>
            </PortalShell>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

const showToast = (actionUrl: string) =>
  act(() => {
    pushNotification?.({
      new: { id: 'n-1', title: 'Your lab results are ready', body: null, action_url: actionUrl, type: 'lab_result' },
    });
  });

describe('Patient notification toast (QA-565, A-004)', () => {
  // jsdom has no element scrolling; the patient frame scrolls its main area to the top on each page.
  const originalScrollTo = Element.prototype.scrollTo;
  beforeAll(() => {
    Element.prototype.scrollTo = vi.fn() as never;
  });
  afterAll(() => {
    Element.prototype.scrollTo = originalScrollTo;
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    pushNotification = null;
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 'patient-1', email: 'patient@test.com' },
      profile: { full_name: 'Test Patient', role: 'patient' },
      signOut: vi.fn(),
    } as never);
    vi.mocked(supabase.from).mockImplementation((() =>
      createSupabaseQueryBuilder({ data: [], error: null, count: 0 })) as never);
    const channel = {
      on: vi.fn((_event: string, filter: { table?: string; event?: string }, handler: InsertHandler) => {
        if (filter?.table === 'notifications' && filter?.event === 'INSERT') pushNotification = handler;
        return channel;
      }),
      subscribe: vi.fn(() => channel),
    };
    vi.mocked(supabase.channel).mockReturnValue(channel as never);
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('opens a /patient/... link from the toast', async () => {
    renderShell();
    showToast('/patient/lab-results');
    await userEvent.click(await screen.findByRole('button', { name: 'View details →' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/lab-results');
  });

  it('shows no button for a link outside the patient portal', async () => {
    renderShell();
    showToast('//evil.example/phish');
    expect(await screen.findByText('Your lab results are ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View details →' })).not.toBeInTheDocument();
  });

  it('translates the button in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderShell();
    showToast('/patient/lab-results');
    expect(await screen.findByRole('button', { name: 'عرض التفاصيل ←' })).toBeInTheDocument();
  });
});
