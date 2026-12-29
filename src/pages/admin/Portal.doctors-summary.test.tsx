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
import type { AdminDoctorListRow } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { AdminDoctorRow } from '../../types';
import { AdminDoctors } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminDoctor, doctorsPageAnswer, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** A row of the old made-up example table (admin_doctor_directory). */
const madeUpExample = {
  id: 'example-row-1',
  initials: 'EX',
  full_name: 'Dr. Example Madeup',
  age: 45,
  gender: 'male',
  nationality: '',
  dha_license: 'EXAMPLE-LIC-1',
  dha_verified: false,
  specialty: 'Example Specialty',
  specialty_sub: null,
  clinic_name: 'Example Clinic',
  city: 'Dubai',
  consults_lifetime: 0,
  consults_recent_label: '',
  rating: null,
  rating_count: 0,
  license_expires_at: null,
  license_expires_label: '',
  reminder_status: null,
  status_label: 'pending',
  status_flag: null,
  badge_emoji: null,
  badge_label: null,
  sort_order: 1,
} as unknown as AdminDoctorRow;

const renderDoctors = async (doctors: AdminDoctorListRow[], { keepDirectory = false } = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  if (!keepDirectory) vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([madeUpExample]) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer(doctors, args));
    if (name === 'admin_list_dha_licences') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);
  render(
    <MemoryRouter initialEntries={['/admin/doctors']}>
      <Routes>
        <Route path="/admin/doctors" element={<AdminDoctors />} />
      </Routes>
    </MemoryRouter>
  );
  if (doctors.length) await screen.findByText(doctors[0].full_name);
};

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

const group = (id: string, licence_group: AdminDoctorListRow['licence_group'], dha_status: AdminDoctorListRow['dha_status']) =>
  adminDoctor({ user_id: id, full_name: `Test Doctor ${id}`, email: `${id}@test.local`, licence_group, dha_status });

const mix = [
  group('p1', 'pending', 'pending'),
  group('e1', 'expiring', 'active'),
  group('x1', 'expired', 'expired'),
  group('x2', 'expired', 'expired'),
  group('b1', 'blocked', 'suspended'),
  group('a1', 'active', 'active'),
];

const tile = (label: string) =>
  within(screen.getByRole('region', { name: 'Doctor licences' })).getByRole('button', { name: new RegExp(label) });
const summaryCalls = () => rpcMock.mock.calls.filter(([name, args]) => name === 'admin_list_doctors_page' && (args as { p_limit?: number }).p_limit === 1);

describe('Doctors page summary from real licences (QA-477)', () => {
  it('has none of the made-up claims, fees, ratings or "active now"', async () => {
    const madeUpExpiring = { ...madeUpExample, id: 'example-2', status_label: 'expiring' } as AdminDoctorRow;
    const madeUpSuspended = { ...madeUpExample, id: 'example-3', status_label: 'suspended' } as AdminDoctorRow;
    vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(
      queryResult([madeUpExample, madeUpExpiring, madeUpSuspended]) as never
    );
    await renderDoctors(mix, { keepDirectory: true });

    const text = screen.getByRole('main').textContent ?? '';
    for (const claim of [
      'auto-suspended',
      'reminders not sent',
      'ready to approve',
      'Platform Fees',
      '8% fee',
      'Avg Doctor Rating',
      'Active Now',
      'In sessions',
      'this month',
    ]) {
      expect(text).not.toContain(claim);
    }
  });

  it('tiles count every doctor by licence, from the database', async () => {
    await renderDoctors(mix);

    await waitFor(() => expect(tile('Waiting for review')).toHaveTextContent('1'));
    expect(tile('Expires within 30 days')).toHaveTextContent('1');
    expect(tile('Expired')).toHaveTextContent('2');
    expect(tile('Suspended or rejected')).toHaveTextContent('1');
    expect(summaryCalls()[0]).toEqual([
      'admin_list_doctors_page',
      { p_search: null, p_licence: null, p_specialty: null, p_limit: 1, p_offset: 0 },
    ]);
  });

  it('tiles keep the platform counts while a search narrows the list', async () => {
    await renderDoctors(mix);
    await waitFor(() => expect(tile('Expired')).toHaveTextContent('2'));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search doctors' }), { target: { value: 'Test Doctor p1' } });
    await waitFor(() => expect(screen.getByText('Showing 1 of 1 doctor')).toBeInTheDocument());
    expect(tile('Expired')).toHaveTextContent('2');
  });

  it('a tile opens its tab', async () => {
    await renderDoctors(mix);

    await act(async () => {
      fireEvent.click(tile('Expired'));
    });
    await waitFor(() => expect(screen.getByText('Showing 2 of 2 doctors')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Expired (2)', pressed: true })).toBeInTheDocument();
  });

  it('tiles reload after a licence decision', async () => {
    await renderDoctors(mix);
    await waitFor(() => expect(summaryCalls()).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Review the licence of Test Doctor p1' }));
    const form = screen.getByRole('dialog');
    fireEvent.change(within(form).getByLabelText('Status'), { target: { value: 'rejected' } });
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Save decision' }));
    });

    await waitFor(() => expect(summaryCalls().length).toBeGreaterThan(1));
  });

  it('tiles in Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await renderDoctors(mix);

    const region = screen.getByRole('region', { name: 'تراخيص الأطباء' });
    await waitFor(() => expect(within(region).getByRole('button', { name: /منتهية/ })).toHaveTextContent('٢'));
    expect(region.textContent ?? '').not.toMatch(/[A-Za-z]{3,}/);
  });
});
