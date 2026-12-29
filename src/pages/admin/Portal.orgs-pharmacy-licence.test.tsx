import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import type { Organization } from '../../types';
import { AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const fromMock = vi.mocked(supabase.from);

const renderOrgs = (orgs: Organization[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(orgs) as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
};

const profileRow = {
  license_number: 'PH-12345',
  license_valid_until: '2027-06-30',
  dha_connected: true,
  nabidh_connected: false,
  regulatory_evidence: 'Old check',
  regulatory_confirmed_at: '2026-11-02T08:00:00Z',
};

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
  rpcMock.mockResolvedValue({ data: null, error: null } as never);
  fromMock.mockImplementation(((table: string) =>
    createSupabaseQueryBuilder({ data: table === 'pharmacy_facility_profiles' ? profileRow : [], error: null })) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Super admin confirms a pharmacy licence (QA-623 / B-P06)', () => {
  it('offers the licence button on pharmacies only', () => {
    renderOrgs([adminOrganization(), adminOrganization({ id: 'org-2', slug: 'lab', name: 'Test Lab', kind: 'lab' })]);
    expect(screen.getByRole('button', { name: 'Confirm licence and DHA / NABIDH for Test Pharmacy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm licence and DHA / NABIDH for Test Lab' })).not.toBeInTheDocument();
  });

  it('shows the current values and saves the confirmation with evidence', async () => {
    renderOrgs([adminOrganization()]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm licence and DHA / NABIDH for Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'Pharmacy licence and connections' });

    await waitFor(() => expect(within(dialog).getByLabelText('Licence number *')).toHaveValue('PH-12345'));
    expect(within(dialog).getByText('Last confirmed on Nov 2, 2026.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Licence valid until *')).toHaveValue('2027-06-30');
    expect(within(dialog).getByLabelText('DHA licence confirmed')).toBeChecked();
    expect(within(dialog).getByLabelText('Connected to NABIDH')).not.toBeChecked();
    // Each confirmation needs its own evidence.
    expect(within(dialog).getByLabelText('How you checked *')).toHaveValue('');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the licence number, the expiry date and how you checked.');
    expect(rpcMock).not.toHaveBeenCalledWith('admin_set_pharmacy_regulatory', expect.anything());

    fireEvent.click(within(dialog).getByLabelText('Connected to NABIDH'));
    fireEvent.change(within(dialog).getByLabelText('How you checked *'), { target: { value: 'Checked on the DHA register' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pharmacy licence and connections' })).not.toBeInTheDocument());
    expect(rpcMock).toHaveBeenCalledWith('admin_set_pharmacy_regulatory', {
      p_organization_id: 'org-1',
      p_license_number: 'PH-12345',
      p_license_valid_until: '2027-06-30',
      p_dha_connected: true,
      p_nabidh_connected: true,
      p_evidence: 'Checked on the DHA register',
    });
    expect(fromMock).toHaveBeenCalledWith('pharmacy_facility_profiles');
    expect(screen.getByText('The licence details of Test Pharmacy were confirmed.')).toBeInTheDocument();
  });

  it('explains a refused save in plain words', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'Enter a licence expiry date that has not passed.', code: '22023' } } as never);
    renderOrgs([adminOrganization()]);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm licence and DHA / NABIDH for Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'Pharmacy licence and connections' });
    await waitFor(() => expect(within(dialog).getByLabelText('Licence number *')).toHaveValue('PH-12345'));
    fireEvent.change(within(dialog).getByLabelText('How you checked *'), { target: { value: 'Checked' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter a licence expiry date that has not passed.');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderOrgs([adminOrganization()]);
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الترخيص وربط هيئة الصحة وNABIDH لـ Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'ترخيص الصيدلية والربط' });
    await waitFor(() => expect(within(dialog).getByLabelText('رقم الترخيص *')).toHaveValue('PH-12345'));
    expect(within(dialog).getByRole('button', { name: 'تأكيد' })).toBeInTheDocument();
  });
});
