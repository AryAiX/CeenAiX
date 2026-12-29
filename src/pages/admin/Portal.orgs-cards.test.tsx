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
import type { Organization } from '../../types';
import { AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderOrgs = (orgs: Organization[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  const orgResult = queryResult(orgs);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(orgResult as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
  return orgResult;
};

const routeRpc = (counts: Array<{ organization_id: string; active_members: number }>) =>
  rpcMock.mockImplementation(((name: string) => {
    if (name === 'admin_organization_member_counts') return Promise.resolve({ data: counts, error: null });
    if (name === 'admin_list_organization_members') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);

const countCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_organization_member_counts');

beforeEach(() => {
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

const madeUpNotes = adminOrganization({
  status: 'active',
  seats_used: 99,
  notes: 'DHA-P-2024-00123 · NABIDH connected · BAA signed',
});

describe('Organization cards show real data (QA-487)', () => {
  it('shows no DHA number or NABIDH status picked out of the notes', async () => {
    routeRpc([{ organization_id: 'org-1', active_members: 2 }]);
    renderOrgs([madeUpNotes]);

    const card = (await screen.findByRole('heading', { name: 'Test Pharmacy' })).closest('section') as HTMLElement;
    expect(card).not.toHaveTextContent('DHA-P-2024-00123');
    expect(card).not.toHaveTextContent(/NABIDH/i);
    expect(card).not.toHaveTextContent(/connected/i);
    expect(within(card).getByText('test-pharmacy')).toBeInTheDocument();
  });

  it('"Active members" is the real count of current members, not the stored seats number', async () => {
    routeRpc([{ organization_id: 'org-1', active_members: 2 }]);
    renderOrgs([madeUpNotes]);

    const card = (await screen.findByRole('heading', { name: 'Test Pharmacy' })).closest('section') as HTMLElement;
    const tile = within(card).getByText('Active members').parentElement as HTMLElement;
    await waitFor(() => expect(tile).toHaveTextContent('2'));
    expect(tile).not.toHaveTextContent('99');
    expect(card).not.toHaveTextContent('Active Users');
  });

  it('shows a dash, not a made-up number, when the count could not be loaded', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(name === 'admin_organization_member_counts' ? { data: null, error: { message: 'boom' } } : { data: null, error: null })) as never);
    renderOrgs([madeUpNotes]);

    const card = (await screen.findByRole('heading', { name: 'Test Pharmacy' })).closest('section') as HTMLElement;
    const tile = within(card).getByText('Active members').parentElement as HTMLElement;
    await waitFor(() => expect(countCalls().length).toBeGreaterThan(0));
    expect(tile).toHaveTextContent('—');
  });

  it('shows the booked value of the organization\'s clinics, labelled "not payments" (QA-637)', async () => {
    const place = (organization_id: string, booked_value: number, visits: number, without_price: number) => ({
      facility_id: `f-${booked_value}`, organization_id, name: 'Clinic', booked_value, visits, without_price,
    });
    const none = { booked_value: null, visits: 0, without_price: 0 };
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve({
        data:
          name === 'admin_booked_value'
            ? { from: '2026-11-26', to: '2026-12-25', current: none, previous: none, places: [place('org-2', 1000, 3, 0), place('org-2', 500, 2, 1)] }
            : [],
        error: null,
      })) as never);
    renderOrgs([madeUpNotes, { ...madeUpNotes, id: 'org-2', name: 'Test Clinic Group', kind: 'clinic' }]);

    const tile = await screen.findByTestId('org-booked-value');
    expect(tile.closest('section')).toHaveTextContent('Test Clinic Group');
    expect((tile.textContent ?? '').replace(/\u00a0/g, ' ')).toBe(
      'Booked value, 30 days (not payments)AED 1,5005 visits · Without a saved price: 1'
    );
    expect(rpcMock).toHaveBeenCalledWith('admin_booked_value', { p_days: 30 });
  });

  it('reloads the counts after the members panel closes', async () => {
    routeRpc([{ organization_id: 'org-1', active_members: 0 }]);
    renderOrgs([madeUpNotes]);
    await waitFor(() => expect(countCalls()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Members of Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'Members of Test Pharmacy' });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    });

    await waitFor(() => expect(countCalls().length).toBeGreaterThan(1));
  });

  it('is in Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    routeRpc([{ organization_id: 'org-1', active_members: 3 }]);
    renderOrgs([madeUpNotes]);

    const card = (await screen.findByRole('heading', { name: 'Test Pharmacy' })).closest('section') as HTMLElement;
    const tile = within(card).getByText('الأعضاء النشطون').parentElement as HTMLElement;
    await waitFor(() => expect(tile).toHaveTextContent('٣'));
  });
});
