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
import { AdminCompliance } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const complianceRefetch = vi.fn();

const incident = (overrides: Record<string, unknown> = {}) => ({
  id: 'incident-1',
  title: 'Test incident lost laptop',
  summary: 'Test summary',
  severity: 'high',
  status: 'open',
  detected_at: '2026-11-30T20:30:00Z',
  resolved_at: null,
  owner_user_id: 'admin-1',
  affected_records: 3,
  regulator_reported: false,
  metadata: {},
  created_at: '2026-11-30T20:30:00Z',
  updated_at: '2026-11-30T20:30:00Z',
  ...overrides,
});

let rpcAnswer: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown } = () => ({ data: null, error: null });

const renderCompliance = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue({
    ...queryResult({ incidents: [incident()], recentAuditEvents: [], auditEventCount30d: 0, openIncidentCount: 1 }),
    refetch: complianceRefetch,
  } as never);
  render(
    <MemoryRouter initialEntries={['/admin/compliance']}>
      <Routes>
        <Route path="/admin/compliance" element={<AdminCompliance />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) => Promise.resolve(rpcAnswer(name, args))) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  rpcAnswer = () => ({ data: null, error: null });
  await i18n.changeLanguage('en');
});

const incidentCard = () => screen.getByText('Test incident lost laptop').closest('li') as HTMLElement;

describe('Incidents register (QA-502)', () => {
  it('shows severity and status in words, Dubai time, records affected', () => {
    renderCompliance();

    const card = incidentCard();
    expect(card).toHaveTextContent('High');
    expect(card).toHaveTextContent('Open');
    expect(card).toHaveTextContent('Detected Dec 1, 2026 · 00:30');
    expect(card).toHaveTextContent('3 records affected');
    expect(card).not.toHaveTextContent('Reported to the regulator');
  });

  it('records an incident with a Dubai detection time and reloads the register', async () => {
    rpcAnswer = (name, args) =>
      name === 'admin_record_incident'
        ? { data: incident({ id: 'incident-2', title: String(args.p_title), status: 'open' }), error: null }
        : { data: null, error: null };
    renderCompliance();

    fireEvent.click(screen.getByRole('button', { name: 'Record incident' }));
    const dialog = screen.getByRole('dialog', { name: 'Record an incident' });
    const save = within(dialog).getByRole('button', { name: 'Record incident' });
    expect(save).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: '  Test phishing email  ' } });
    fireEvent.change(within(dialog).getByLabelText('Summary'), { target: { value: 'Test summary text' } });
    fireEvent.change(within(dialog).getByLabelText('Severity'), { target: { value: 'critical' } });
    fireEvent.change(within(dialog).getByLabelText('Detected on (Dubai)'), { target: { value: '2026-12-13' } });
    expect(within(dialog).getByText('Fill in both the date and the time, or leave both empty.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('At (Dubai time)'), { target: { value: '09:15' } });
    fireEvent.change(within(dialog).getByLabelText('Records affected'), { target: { value: '12' } });
    fireEvent.click(within(dialog).getByLabelText('Reported to the regulator (DHA)'));

    await act(async () => {
      fireEvent.click(save);
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_record_incident', {
      p_title: 'Test phishing email',
      p_summary: 'Test summary text',
      p_severity: 'critical',
      p_detected_at: '2026-12-13T05:15:00.000Z',
      p_affected_records: 12,
      p_regulator_reported: true,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Incident recorded.');
    expect(complianceRefetch).toHaveBeenCalled();
  });

  it('a database refusal is a plain message in the form', async () => {
    rpcAnswer = (name) =>
      name === 'admin_record_incident'
        ? { data: null, error: { message: 'The detection time is in the future.' } }
        : { data: null, error: null };
    renderCompliance();

    fireEvent.click(screen.getByRole('button', { name: 'Record incident' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'T' } });
    fireEvent.change(within(dialog).getByLabelText('Summary'), { target: { value: 'S' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Record incident' }));
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("The detection time can't be in the future.");
    expect(complianceRefetch).not.toHaveBeenCalled();
  });

  it('changes the status with a reason; nothing is saved without one', async () => {
    rpcAnswer = (name, args) =>
      name === 'admin_update_incident'
        ? { data: incident({ status: args.p_status, regulator_reported: args.p_regulator_reported }), error: null }
        : { data: null, error: null };
    renderCompliance();

    fireEvent.click(within(incidentCard()).getByRole('button', { name: 'Change the status of Test incident lost laptop' }));
    const dialog = screen.getByRole('dialog', { name: 'Change status: Test incident lost laptop' });
    fireEvent.change(within(dialog).getByLabelText('New status'), { target: { value: 'closed' } });
    fireEvent.click(within(dialog).getByLabelText('Reported to the regulator (DHA)'));
    const confirm = within(dialog).getByRole('button', { name: 'Save status' });
    expect(confirm).toBeDisabled();
    expect(rpcMock).not.toHaveBeenCalledWith('admin_update_incident', expect.anything());

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: '  Laptop found  ' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_update_incident', {
      p_incident_id: 'incident-1',
      p_status: 'closed',
      p_reason: 'Laptop found',
      p_regulator_reported: true,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Incident updated.');
    expect(complianceRefetch).toHaveBeenCalled();
  });

  it('says so when the returned row does not match (not saved)', async () => {
    rpcAnswer = (name) => (name === 'admin_update_incident' ? { data: incident({ status: 'open' }), error: null } : { data: null, error: null });
    renderCompliance();

    fireEvent.click(within(incidentCard()).getByRole('button', { name: 'Change the status of Test incident lost laptop' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('New status'), { target: { value: 'closed' } });
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save status' }));
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
  });

  it('Escape closes the record form without saving', () => {
    renderCompliance();

    fireEvent.click(screen.getByRole('button', { name: 'Record incident' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rpcMock).not.toHaveBeenCalledWith('admin_record_incident', expect.anything());
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderCompliance();

    const card = incidentCard();
    expect(card).toHaveTextContent('عالية');
    expect(card).toHaveTextContent('مفتوحة');
    expect(within(card).getByRole('button', { name: 'تغيير حالة Test incident lost laptop' })).toBeInTheDocument();
  });
});
