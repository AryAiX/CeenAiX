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
import { supabase } from '../../lib/supabase';
import i18n from '../../i18n';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import { AdminNabidh } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const dayFromToday = (days: number) => {
  const date = new Date(`${clinicTodayKey()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const clinic = (overrides: Record<string, unknown>) => ({
  kind: 'clinic', id: 'c1', name: 'Test Clinic Alpha', enabled: true, credentials_expiry: dayFromToday(200),
  queued: 2, blocked: 1, failed: 3, pending: 0, sent_today: 4, accepted: 9, last_failed_at: '2026-11-30T20:30:00Z',
  ...overrides,
});
const lab = { kind: 'lab', id: 'l1', name: 'Test Lab', enabled: null, credentials_expiry: null, queued: 0, blocked: 0,
  failed: 0, pending: 5, sent_today: 1, accepted: 0, last_failed_at: null };

let rows: Record<string, unknown>[] = [];
let failLoad = false;

const renderNabidh = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminSystemHealth).mockReturnValue(
    queryResult({
      generatedAt: new Date().toISOString(), services: [], aiServices: [],
      integrations: [{ id: 'n', service_key: 'nabidh_gateway', service_name: 'Example NABIDH Gateway', category: 'integration',
        status: 'degraded', latency_ms: 1480, region: 'Dubai', message: 'Eight diagnostic bundles pending retry.',
        observed_at: new Date().toISOString(), created_at: new Date().toISOString() }],
    }) as never
  );
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_list_nabidh_page'
        ? failLoad
          ? { data: null, error: { message: 'permission denied for function admin_list_nabidh_page' } }
          : {
              data: {
                total: rows.length,
                rows,
                totals: { clinics: 2, clinics_enabled: 1, labs: 1, queued: 2, blocked: 1, failed: 3, pending: 5, sent_today: 5 },
              },
              error: null,
            }
        : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/nabidh']}>
      <Routes>
        <Route path="/admin/nabidh" element={<AdminNabidh />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(/Showing \d+ of|couldn't be loaded|عرض/);
};

const card = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

beforeEach(() => {
  rows = [clinic({}), lab, clinic({ id: 'c2', name: 'Test Clinic Beta', enabled: false, credentials_expiry: null, queued: 0, blocked: 0, failed: 0, sent_today: 0, accepted: 0, last_failed_at: null })];
  failLoad = false;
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

describe('NABIDH page shows real records per clinic and lab (QA-519)', () => {
  it('a card per clinic with its real counts, sending status and last failure (Dubai time)', async () => {
    await renderNabidh();

    const alpha = card('Test Clinic Alpha');
    expect(alpha).toHaveTextContent('Sending to NABIDH');
    expect(alpha).toHaveTextContent('Waiting2');
    expect(alpha).toHaveTextContent('Blocked1');
    expect(alpha).toHaveTextContent('Failed3');
    expect(alpha).toHaveTextContent('Sent today4');
    expect(alpha).toHaveTextContent('Accepted9');
    expect(alpha).toHaveTextContent('Last failure Dec 1, 2026 · 00:30');
    expect(card('Test Clinic Beta')).toHaveTextContent('Not sending');
  });

  it('a lab card shows waiting and sent today', async () => {
    await renderNabidh();

    const labCard = card('Test Lab');
    expect(labCard).toHaveTextContent('Lab');
    expect(labCard).toHaveTextContent('Waiting5');
    expect(labCard).toHaveTextContent('Sent today1');
  });

  it('flags credentials that expire soon or have expired', async () => {
    rows = [
      clinic({ id: 'a', name: 'Test Clinic Soon', credentials_expiry: dayFromToday(10) }),
      clinic({ id: 'b', name: 'Test Clinic Past', credentials_expiry: dayFromToday(-3) }),
      clinic({ id: 'c', name: 'Test Clinic Later', credentials_expiry: dayFromToday(200) }),
    ];
    await renderNabidh();

    expect(within(card('Test Clinic Soon')).getByText(/expire soon/)).toHaveClass('text-amber-700');
    expect(within(card('Test Clinic Past')).getByText(/credentials expired/)).toHaveClass('text-rose-700');
    expect(within(card('Test Clinic Later')).getByText(/credentials expire /)).toHaveClass('text-slate-700');
  });

  it('tiles show the totals, and no seeded gateway check', async () => {
    await renderNabidh();

    const main = screen.getByRole('main');
    expect(main).toHaveTextContent('Clinics sending1 of 2');
    expect(main).toHaveTextContent('Waiting to send7');
    expect(main).not.toHaveTextContent(/Example NABIDH Gateway|bundles pending retry|1480ms/);
  });

  it('search goes to the database', async () => {
    await renderNabidh();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search clinics and labs' }), { target: { value: '  lab ' } });
    await waitFor(() => expect(rpcMock).toHaveBeenLastCalledWith('admin_list_nabidh_page', { p_search: 'lab', p_limit: 50, p_offset: 0 }));
  });

  it('a load error is a plain message with Try again', async () => {
    failLoad = true;
    await renderNabidh();

    // The message comes after the (mocked) database answer: wait for it (CI machines can be slower).
    const alert = await waitFor(() => {
      const found = screen.getAllByRole('alert').find((el) => el.textContent?.includes("NABIDH records couldn't be loaded."));
      expect(found).toBeDefined();
      return found as HTMLElement;
    });
    expect(alert).not.toHaveTextContent(/permission denied/);
    failLoad = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('Test Clinic Alpha')).toBeInTheDocument();
  });

  it('in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await renderNabidh();

    const alpha = card('Test Clinic Alpha');
    expect(alpha).toHaveTextContent('ترسل إلى نابض');
    expect(alpha).toHaveTextContent(formatLocaleDigits(9, 'ar'));
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('نابض');
  });
});
