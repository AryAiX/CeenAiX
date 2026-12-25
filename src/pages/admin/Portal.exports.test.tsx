import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
vi.mock('../../lib/csv-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/csv-export')>();
  return { ...actual, downloadCsv: vi.fn() };
});

import type { ReactElement } from 'react';
import * as hooks from '../../hooks';
import i18n from '../../i18n';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, toCsv, type CsvCell } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import type { Organization } from '../../types';
import { AdminAiAnalytics, AdminDoctors, AdminInsurance, AdminOrganizations, AdminPatients } from './Portal';
import { adminExportErrorKey, adminExportFileName, adminExportTable } from './admin-export';
import { ADMIN_CONTEXT_HOOKS, adminDoctor, adminOrganization, doctorsPageAnswer, emptyAdminHooks, queryResult } from './test-fixtures';

/**
 * QA-610 (B-A01): the admin exports are back, made safe. QA-478 (doctors), QA-489
 * (organizations), QA-504 (patients), QA-508 (insurers) and QA-513 (AI report) removed exports
 * with no record, made-up rows, free-text notes or too much personal data. Each page now asks
 * first; the database checks the super admin, records the export and returns fixed columns
 * (patients: account id and name only); the file is formula-safe.
 */
const rpcMock = vi.mocked(supabase.rpc);
let consoleError: ReturnType<typeof vi.spyOn>;
let exportAnswer: { data: unknown; error: unknown } = { data: { rows: [], total: 0, truncated: false }, error: null };

const renderPage = async (path: string, element: ReactElement, orgs: Organization[] = []) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(orgs) as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={element} />
      </Routes>
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const exportButton = async (page: HTMLElement) => within(page).findByRole('button', { name: 'Export CSV' });
const exportCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_export');
const csv = () => toCsv(vi.mocked(downloadCsv).mock.calls[0][1] as CsvCell[][]);

beforeEach(() => {
  exportAnswer = { data: { rows: [], total: 0, truncated: false }, error: null };
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_export') return Promise.resolve(exportAnswer);
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer([adminDoctor()], args));
    if (name === 'admin_user_account_counts') return Promise.resolve({ data: { all: 3, active: 3, suspended: 0 }, error: null });
    if (name === 'admin_list_users_page' || name === 'admin_list_insurers_page') return Promise.resolve({ data: { total: 0, rows: [] }, error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  // Hook mocks keep their answers (a late re-render after a test must still find them).
  vi.clearAllMocks();
  consoleError.mockRestore();
  await i18n.changeLanguage('en');
});

describe('Admin exports (QA-610, B-A01)', () => {
  it('Doctors: asks first, then downloads the recorded rows with no email, formula-safe', async () => {
    exportAnswer = {
      data: {
        rows: [{ user_id: 'doc-9', full_name: '=HYPERLINK("x")', specialization: 'Cardiology', license_number: 'LIC-9', dha_status: 'active', licence_group: 'expiring', license_expiry: '2027-01-10', clinics: 'Test Clinic', account_status: 'active' }],
        total: 1,
        truncated: false,
      },
      error: null,
    };
    const page = await renderPage('/admin/doctors', <AdminDoctors />);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog', { name: 'Export doctors' });
    await waitFor(() => expect(within(dialog).getByTestId('admin-export-what')).toHaveTextContent('1 doctor: name, specialty, licence and clinics.'));
    expect(dialog).toHaveTextContent('No email or phone.');
    expect(dialog).toHaveTextContent('recorded in the audit log');
    expect(exportCalls()).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(await within(dialog).findByText('Downloaded 1 row.')).toBeInTheDocument();
    expect(exportCalls()).toEqual([['admin_export', { p_kind: 'doctors' }]]);
    expect(vi.mocked(downloadCsv).mock.calls[0][0]).toBe(`ceenaix-doctors-${clinicTodayKey()}.csv`);
    expect(csv().split('\r\n')[0]).toBe('Name,Specialty,Licence number,Licence,Licence expiry,Clinics,Account,Account ID');
    expect(csv()).toContain(`"'=HYPERLINK(""x"")",Cardiology,LIC-9,Expires soon,2027-01-10,Test Clinic,Active,doc-9`);
    expect(csv()).not.toMatch(/@test\.local/);
  });

  it('Organizations: no notes or contacts in the file', async () => {
    exportAnswer = {
      data: { rows: [{ id: 'org-9', name: 'Test Pharmacy', kind: 'pharmacy', city: 'Dubai', status: 'active', seats_allocated: 5, seats_used: 2, created_at: '2026-11-30T21:00:00.000Z' }], total: 1, truncated: false },
      error: null,
    };
    const page = await renderPage('/admin/organizations', <AdminOrganizations />, [adminOrganization({ notes: 'Test secret note' })]);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog', { name: 'Export organizations' });
    expect(within(dialog).getByTestId('admin-export-what')).toHaveTextContent('1 organization:');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    await within(dialog).findByText('Downloaded 1 row.');
    expect(exportCalls()).toEqual([['admin_export', { p_kind: 'organizations' }]]);
    expect(csv()).toContain('Test Pharmacy,Pharmacy,Dubai,Active,,,5,2,2026-12-01,org-9');
    expect(csv()).not.toContain('Test secret note');
  });

  it('Patients: account id and name only', async () => {
    exportAnswer = { data: { rows: [{ user_id: 'pat-1', full_name: 'Test Patient One' }], total: 1, truncated: false }, error: null };
    const page = await renderPage('/admin/patients', <AdminPatients />);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog', { name: 'Export patients' });
    expect(dialog).toHaveTextContent('account ID and name only. No Emirates ID, phone, email or health data.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    await within(dialog).findByText('Downloaded 1 row.');
    expect(exportCalls()).toEqual([['admin_export', { p_kind: 'patients' }]]);
    expect(csv()).toBe('Account ID,Name\r\npat-1,Test Patient One');
  });

  it('Insurers and AI figures export too', async () => {
    exportAnswer = { data: { rows: [{ organization_id: 'ins-1', name: 'Test Insurer', status: 'active', city: 'Dubai', active_members: 10, claims_today: 2, claims_today_aed: 350.5, claims_pending: 1, open_fraud_alerts: 0 }], total: 1, truncated: false }, error: null };
    const insurance = await renderPage('/admin/insurance', <AdminInsurance />);
    fireEvent.click(await exportButton(insurance));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Export insurers' })).getByRole('button', { name: 'Export' }));
    await screen.findByText('Downloaded 1 row.');
    expect(csv()).toContain('Test Insurer,Active,Dubai,10,2,350.5,1,0,ins-1');
  });

  it('AI figures: the counts only', async () => {
    exportAnswer = { data: { rows: [{ sessions_today: 4, sessions_30d: 40, questions_30d: 90 }], total: 1, truncated: false }, error: null };
    const page = await renderPage('/admin/ai-analytics', <AdminAiAnalytics />);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog', { name: 'Export AI figures' });
    expect(dialog).toHaveTextContent('No conversations.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    await within(dialog).findByText('Downloaded 1 row.');
    expect(exportCalls()).toEqual([['admin_export', { p_kind: 'ai_usage' }]]);
    expect(csv()).toContain('Chats today (Dubai day),4');
    expect(csv()).toContain('"Questions, last 30 days",90');
    expect(csv()).toContain('"Rated helpful, last 30 days",0');
  });

  it('downloads nothing when the database refuses', async () => {
    exportAnswer = { data: null, error: { code: '42501', message: 'Only super admins can export.' } };
    const page = await renderPage('/admin/patients', <AdminPatients />);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Only super admins can export.');
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('says when the file stopped at 20,000 rows', async () => {
    exportAnswer = { data: { rows: [{ user_id: 'pat-1', full_name: 'Test Patient One' }], total: 25000, truncated: true }, error: null };
    const page = await renderPage('/admin/patients', <AdminPatients />);
    fireEvent.click(await exportButton(page));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(await within(dialog).findByRole('status')).toHaveTextContent('Downloaded the first 1 row. There are more; the file stops at 20,000.');
  });

  it('records and downloads nothing when cancelled', async () => {
    const page = await renderPage('/admin/doctors', <AdminDoctors />);
    fireEvent.click(await exportButton(page));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(exportCalls()).toHaveLength(0);
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = await renderPage('/admin/patients', <AdminPatients />);
    fireEvent.click(await within(page).findByRole('button', { name: 'تصدير الملف' }));
    const dialog = await screen.findByRole('dialog', { name: 'تصدير المرضى' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
  });
});

describe('admin export helpers (QA-610)', () => {
  it('writes a blocked licence as suspended or rejected', () => {
    const rows = adminExportTable('doctors', [{ full_name: 'A', licence_group: 'blocked', dha_status: 'rejected' }, { full_name: 'B', licence_group: 'blocked', dha_status: 'suspended' }], i18n.t);
    expect(rows[1][3]).toBe('Rejected');
    expect(rows[2][3]).toBe('Suspended');
  });

  it('keeps an unknown status as stored and writes Dubai days', () => {
    const rows = adminExportTable('organizations', [{ name: 'X', kind: 'hospital', status: 'something', created_at: '2026-12-22T21:00:00.000Z' }], i18n.t);
    expect(rows[1][3]).toBe('something');
    expect(rows[1][8]).toBe('2026-12-23');
  });

  it('names the file after the export and the Dubai day', () => {
    expect(adminExportFileName('ai_usage', new Date('2026-12-22T21:00:00.000Z'))).toBe('ceenaix-ai-usage-2026-12-23.csv');
  });

  it('maps a refused export to a plain message', () => {
    expect(adminExportErrorKey({ code: '42501' })).toBe('admin.portal.export.noPermission');
    expect(adminExportErrorKey(new Error('boom'))).toBe('admin.portal.export.failed');
  });
});
