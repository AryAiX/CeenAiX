import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminMetrics: vi.fn(),
    useAdminUsers: vi.fn(),
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminAiAnalytics: vi.fn(),
    useAdminDiagnostics: vi.fn(),
    useAdminDashboard: vi.fn(),
    useAdminDoctorDirectory: vi.fn(),
    useAdminPatientDirectory: vi.fn(),
    useAdminInsurancePartners: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
    useAdminAiDashboard: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { AdminAiAnalytics } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** Seeded example figures the page used to show. */
const madeUpContext = {
  ai_sessions_today: 4321,
  ai_active_now: 87,
  ai_avg_response_sec: 1.2,
  ai_uptime_pct: 99.97,
  ai_sessions_month: 98765,
  ai_satisfaction: 4.8,
  ai_to_booking_pct: 23.4,
  ai_revenue_today_aed: 55555,
};
const madeUpAiDashboard = {
  context: madeUpContext,
  languages: [{ id: 'l1', label: 'Example Arabic', sessions: 999, percent: 62 }],
  topics: [{ id: 't1', label: 'Example Topic', percent: 40 }],
  portals: [{ id: 'p1', label: 'Example Portal', sub_label: 'x' }],
};

let usageFails = false;

const renderAi = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminAiDashboard).mockReturnValue(queryResult(madeUpAiDashboard) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(
    queryResult({ context: madeUpContext, issues: [], portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [], orgsSummary: { total: 0 } }) as never
  );
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_get_ai_usage'
        ? usageFails
          ? { data: null, error: { message: 'permission denied for function admin_get_ai_usage' } }
          : {
              data: {
                sessions_today: 12, sessions_7d: 70, sessions_30d: 300, signed_in_30d: 260, guest_30d: 40,
                questions_30d: 900, replies_30d: 905, helpful_30d: 30, not_helpful_30d: 10,
              },
              error: null,
            }
        : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/ai']}>
      <Routes>
        <Route path="/admin/ai" element={<AdminAiAnalytics />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(/Chats today|couldn't be loaded|محادثات اليوم/);
};

const usage = () => screen.getByRole('region', { name: i18n.t('admin.portal.ai.usage.label') });

beforeEach(() => {
  usageFails = false;
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('AI Analytics shows real AI chat figures (QA-513)', () => {
  it('tiles from the AI chat records', async () => {
    await renderAi();

    await screen.findByText('12');
    expect(usage()).toHaveTextContent('Chats today12');
    expect(usage()).toHaveTextContent('Chats, last 7 days70');
    expect(usage()).toHaveTextContent('Chats, last 30 days300260 signed in · 40 guests');
    expect(usage()).toHaveTextContent('Questions, last 30 days900');
    expect(usage()).toHaveTextContent('AI replies, last 30 days905');
    expect(usage()).toHaveTextContent('30 👍 · 10 👎');
    expect(usage()).toHaveTextContent('75% rated helpful');
  });

  it('none of the made-up figures, and the made-up AI tables are not loaded', async () => {
    await renderAi();
    await screen.findByText('12');

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/4321|4,321|99\.97|1\.2s|operational|\+23\.1%|\+22\.7%|Satisfaction|Appointment|Revenue|margin|Example Arabic|Example Topic|Example Portal|62% Arabic/);
    expect(hooks.useAdminAiDashboard).not.toHaveBeenCalled();
  });

  it('no dead date buttons and no export of made-up figures', async () => {
    await renderAi();

    expect(screen.queryByRole('button', { name: /^(today|week|month)$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export AI Report/ })).not.toBeInTheDocument();
  });

  it('the AI Analytics menu entry has no made-up count', async () => {
    await renderAi();

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: /AI Analytics/ });
    expect(link.textContent).toBe('AI Analytics');
  });

  it('a load error is a plain message with Try again', async () => {
    usageFails = true;
    await renderAi();

    // The message comes after the (mocked) database answer: wait for it (CI machines can be slower).
    const alert = await waitFor(() => {
      const found = screen.getAllByRole('alert').find((el) => el.textContent?.includes("AI figures couldn't be loaded."));
      expect(found).toBeDefined();
      return found as HTMLElement;
    });
    expect(alert).not.toHaveTextContent(/permission denied/);
    usageFails = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('12')).toBeInTheDocument();
  });

  it('in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await renderAi();

    await screen.findByText(formatLocaleDigits(12, 'ar'));
    expect(usage()).toHaveTextContent('محادثات اليوم');
  });
});
