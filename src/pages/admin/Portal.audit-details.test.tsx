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

import * as hooks from '../../hooks';
import { supabase } from '../../lib/supabase';
import i18n from '../../i18n';
import { AdminAudit } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const event = (overrides: Record<string, unknown>) => ({
  id: 'event-1',
  user_id: 'admin-1',
  actor_name: 'Test Admin',
  actor_email: 'admin@test.local',
  action: 'update',
  table_name: 'user_profiles',
  record_id: '00000000-0000-0000-0000-000000000001',
  created_at: '2026-12-13T08:00:00Z',
  reason: null,
  changed_fields: [],
  ...overrides,
});

const events = [
  event({ id: 'e1', reason: 'Verified DHA licence', changed_fields: ['account_status', 'role'] }),
  event({ id: 'e2', table_name: 'facilities', reason: 'DHA inspection', changed_fields: ['is_active'] }),
  event({ id: 'e3', action: 'create', table_name: 'clinic_record_consents' }),
  event({ id: 'e4', table_name: 'some_new_table', changed_fields: ['some_field'] }),
];

const renderAudit = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  rpcMock.mockImplementation(((name: string, args: { p_table: string | null }) =>
    Promise.resolve(
      name === 'admin_list_audit_events_page'
        ? {
            data: {
              total: events.filter((e) => !args.p_table || e.table_name === args.p_table).length,
              rows: events.filter((e) => !args.p_table || e.table_name === args.p_table),
              tables: ['clinic_record_consents', 'facilities', 'some_new_table', 'user_profiles'],
            },
            error: null,
          }
        : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/audit']}>
      <Routes>
        <Route path="/admin/audit" element={<AdminAudit />} />
      </Routes>
    </MemoryRouter>
  );
  // Wait for the audit rows (the admin's name in the frame shows before they load).
  await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(events.length + 1));
};

const rowOf = (id: string) => {
  const index = events.findIndex((e) => e.id === id);
  return within(screen.getByRole('table')).getAllByRole('row')[index + 1];
};

beforeEach(() => {
  rpcMock.mockReset();
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Audit Logs show the reason and what changed (QA-500)', () => {
  it('shows the reason saved with a change and the changed fields in words', async () => {
    await renderAudit();

    const row = rowOf('e1');
    expect(row).toHaveTextContent('Reason: Verified DHA licence');
    expect(row).toHaveTextContent('Changed: Account status, Role');
    expect(rowOf('e2')).toHaveTextContent('Reason: DHA inspection');
    expect(rowOf('e2')).toHaveTextContent('Changed: Active');
  });

  it('areas are in words, and an unknown area or field keeps its database name', async () => {
    await renderAudit();

    expect(rowOf('e1')).toHaveTextContent('User account');
    expect(rowOf('e2')).toHaveTextContent('Clinic');
    expect(rowOf('e3')).toHaveTextContent('Record access consent');
    expect(rowOf('e4')).toHaveTextContent('some_new_table');
    expect(rowOf('e4')).toHaveTextContent('Changed: some_field');
    expect(rowOf('e1')).not.toHaveTextContent('user_profiles');
  });

  it('a create with no reason shows a dash, not values', async () => {
    await renderAudit();

    const cells = within(rowOf('e3')).getAllByRole('cell');
    expect(cells[3]).toHaveTextContent(/^—$/);
  });

  it('the area filter lists areas in words and filters by the database name', async () => {
    await renderAudit();

    const select = screen.getByRole('combobox', { name: 'Filter by area' });
    expect(await within(select).findByRole('option', { name: 'Clinic' })).toHaveValue('facilities');
    fireEvent.change(select, { target: { value: 'facilities' } });
    await waitFor(() =>
      expect(rpcMock).toHaveBeenLastCalledWith('admin_list_audit_events_page', expect.objectContaining({ p_table: 'facilities' }))
    );
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderAudit();

    const row = rowOf('e1');
    expect(row).toHaveTextContent('السبب: Verified DHA licence');
    expect(row).toHaveTextContent('تغيّر: حالة الحساب، الدور');
    expect(row).toHaveTextContent('حساب مستخدم');
  });
});
