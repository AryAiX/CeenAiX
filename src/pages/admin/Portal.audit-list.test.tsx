import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { AdminAudit } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

type Args = {
  p_search: string | null;
  p_action: string | null;
  p_table: string | null;
  p_from: string | null;
  p_to: string | null;
  p_limit: number;
  p_offset: number;
};

const ACTIONS = ['create', 'update', 'delete', 'access'];
const makeEvent = (n: number) => ({
  id: `event-${String(n).padStart(3, '0')}`,
  user_id: n % 10 === 0 ? null : `user-${n % 3}`,
  actor_name: n % 10 === 0 ? null : `Test Person ${n % 3}`,
  actor_email: n % 10 === 0 ? null : `person${n % 3}@test.local`,
  action: ACTIONS[n % 4],
  table_name: n % 2 === 0 ? 'user_profiles' : 'facilities',
  record_id: `0000000${n % 10}-0000-0000-0000-000000000000`,
  // newest first: event-001 is the newest
  created_at: new Date(Date.UTC(2026, 11, 13, 12, 0) - n * 3_600_000).toISOString(),
});

let events = Array.from({ length: 120 }, (_, i) => makeEvent(i + 1));
let failLoad = false;

const answer = (args: Args) => {
  const term = (args.p_search ?? '').toLowerCase();
  const chosen = events.filter(
    (e) =>
      (!args.p_action || e.action === args.p_action) &&
      (!args.p_table || e.table_name === args.p_table) &&
      (term === '' || [e.actor_name ?? '', e.actor_email ?? '', e.table_name, e.record_id].some((v) => v.toLowerCase().includes(term)))
  );
  return {
    data: {
      total: chosen.length,
      rows: chosen.slice(args.p_offset, args.p_offset + args.p_limit),
      tables: ['facilities', 'user_profiles'],
    },
    error: null,
  };
};

const calls = () =>
  rpcMock.mock.calls.filter(([name]) => name === 'admin_list_audit_events_page').map(([, args]) => args as Args);
const lastCall = () => calls().slice(-1)[0];

const renderAudit = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/audit']}>
      <Routes>
        <Route path="/admin/audit" element={<AdminAudit />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(/Showing \d+ of \d+ events?|No audit events|couldn't be loaded/);
};

const rowCount = () => within(screen.getByRole('table')).getAllByRole('row').length - 1;

beforeEach(() => {
  events = Array.from({ length: 120 }, (_, i) => makeEvent(i + 1));
  failLoad = false;
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Args) =>
    Promise.resolve(
      name === 'admin_list_audit_events_page'
        ? failLoad
          ? { data: null, error: { message: 'permission denied for function admin_list_audit_events_page' } }
          : answer(args)
        : { data: null, error: null }
    )) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Audit Logs: the whole log, 50 at a time (QA-499)', () => {
  it('reads the first 50 events from the database, and more on request', async () => {
    await renderAudit();

    expect(calls()[0]).toEqual({
      p_search: null,
      p_action: null,
      p_table: null,
      p_from: null,
      p_to: null,
      p_limit: 50,
      p_offset: 0,
    });
    expect(rowCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 120 events')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    });
    await waitFor(() => expect(rowCount()).toBe(100));
    expect(lastCall()).toMatchObject({ p_limit: 50, p_offset: 50 });
  });

  it('search, action, area and dates go to the database; Reset clears them', async () => {
    await renderAudit();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the audit log' }), { target: { value: '  person1@  ' } });
    await waitFor(() => expect(lastCall().p_search).toBe('person1@'));

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by action' }), { target: { value: 'update' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by area' }), { target: { value: 'user_profiles' } });
    fireEvent.change(screen.getByLabelText('From (Dubai date)'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To (Dubai date)'), { target: { value: '2026-12-02' } });
    await waitFor(() =>
      expect(lastCall()).toEqual({
        p_search: 'person1@',
        p_action: 'update',
        p_table: 'user_profiles',
        p_from: '2026-12-01',
        p_to: '2026-12-02',
        p_limit: 50,
        p_offset: 0,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() =>
      expect(lastCall()).toMatchObject({ p_search: null, p_action: null, p_table: null, p_from: null, p_to: null })
    );
  });

  it('an end date before the start date is explained, and not sent', async () => {
    await renderAudit();

    fireEvent.change(screen.getByLabelText('From (Dubai date)'), { target: { value: '2026-12-05' } });
    fireEvent.change(screen.getByLabelText('To (Dubai date)'), { target: { value: '2026-12-01' } });

    expect(await screen.findByText('The end date is before the start date. The dates are not applied.')).toBeInTheDocument();
    expect(calls().some((args) => args.p_to === '2026-12-01')).toBe(false);
  });

  it('times are Dubai time, and the action is in words', async () => {
    events = [{ ...makeEvent(1), action: 'update', created_at: '2026-11-30T20:30:00Z' }];
    await renderAudit();

    const row = within(screen.getByRole('table')).getAllByRole('row')[1];
    expect(row).toHaveTextContent('Dec 1, 2026 · 00:30');
    expect(row).toHaveTextContent('Changed');
  });

  it('says when nothing matches', async () => {
    await renderAudit();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the audit log' }), { target: { value: 'nobody' } });
    expect(await screen.findByText('No audit events match these filters.')).toBeInTheDocument();
  });

  it('a load error is a plain message with Try again', async () => {
    failLoad = true;
    await renderAudit();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("The audit log couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);

    failLoad = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(rowCount()).toBe(50));
  });
});
