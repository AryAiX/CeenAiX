import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import ClinicTeam from './ClinicTeam';

/**
 * QA-620 (B-C04): the clinic admin invites staff with a single-use link (72 hours), changes roles,
 * deactivates people (signed out at once) and cancels or renews invites.
 */
const NOW = new Date('2026-12-24T08:00:00.000Z'); // 12:00 in Dubai

const team = [
  { member_id: 'm-me', user_id: 'u-me', full_name: 'Test Admin', email: 'admin@test.local', portal_role: 'clinic_admin', is_active: true, member_since: '2026-01-01T00:00:00Z', is_me: true },
  { member_id: 'm-mgr', user_id: 'u-mgr', full_name: 'Test Manager', email: 'manager@test.local', portal_role: 'clinic_manager', is_active: true, member_since: '2026-02-01T00:00:00Z', is_me: false },
  { member_id: 'm-old', user_id: 'u-old', full_name: 'Test Former', email: 'former@test.local', portal_role: 'clinic_receptionist', is_active: false, member_since: '2026-03-01T00:00:00Z', is_me: false },
];
const invites = [
  { id: 'inv-pending', email: 'new.recep@test.local', full_name: 'Rana', portal_role: 'clinic_receptionist', status: 'pending', expires_at: '2026-12-26T10:00:00Z', invited_by_name: 'Test Admin', accepted_at: null, cancelled_at: null, created_at: '2026-12-23T10:00:00Z' },
  { id: 'inv-old', email: 'late@test.local', full_name: null, portal_role: 'clinic_manager', status: 'pending', expires_at: '2026-12-20T10:00:00Z', invited_by_name: 'Test Admin', accepted_at: null, cancelled_at: null, created_at: '2026-12-17T10:00:00Z' },
  { id: 'inv-done', email: 'manager@test.local', full_name: 'Test Manager', portal_role: 'clinic_manager', status: 'accepted', expires_at: '2026-12-10T10:00:00Z', invited_by_name: 'Test Admin', accepted_at: '2026-12-08T06:30:00Z', cancelled_at: null, created_at: '2026-12-07T10:00:00Z' },
];

type RpcResult = { data: unknown; error: unknown };
let rpcResults: Record<string, RpcResult>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  rpcResults = {
    clinic_list_staff: { data: team, error: null },
    clinic_create_staff_invitation: { data: { id: 'inv-new', token: 'a'.repeat(64), expires_at: '2026-12-27T08:00:00Z' }, error: null },
    clinic_cancel_staff_invitation: { data: null, error: null },
    clinic_set_staff_role: { data: null, error: null },
    clinic_set_staff_active: { data: null, error: null },
  };
  vi.mocked(supabase.rpc).mockImplementation(((name: string) => Promise.resolve(rpcResults[name] ?? { data: null, error: null })) as never);
  vi.mocked(supabase.from).mockImplementation((() => createSupabaseQueryBuilder({ data: invites, error: null })) as never);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const row = (id: string) => screen.findByTestId(id);

describe('Clinic team (QA-620, B-C04)', () => {
  it('lists the team with roles and status; your own row has no role picker or deactivate', async () => {
    render(<ClinicTeam />);
    const me = await row('team-member-m-me');
    expect(me).toHaveTextContent('Test Admin (you)');
    expect(me).toHaveTextContent('Admin');
    expect(within(me).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(me).queryByRole('button')).not.toBeInTheDocument();

    const manager = await row('team-member-m-mgr');
    expect(within(manager).getByRole('combobox', { name: 'Role for Test Manager' })).toHaveValue('clinic_manager');
    expect(within(manager).getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
    const former = await row('team-member-m-old');
    expect(former).toHaveTextContent('Deactivated');
    expect(within(former).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
  });

  it('changes a role (never to super admin: the choices are admin, manager and receptionist)', async () => {
    render(<ClinicTeam />);
    const picker = within(await row('team-member-m-mgr')).getByRole('combobox');
    expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Receptionist', 'Manager', 'Admin']);
    fireEvent.change(picker, { target: { value: 'clinic_receptionist' } });

    await vi.waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('clinic_set_staff_role', { p_member_id: 'm-mgr', p_portal_role: 'clinic_receptionist' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Test Manager is now Receptionist.');
  });

  it('asks before deactivating, then signs the person out', async () => {
    render(<ClinicTeam />);
    fireEvent.click(within(await row('team-member-m-mgr')).getByRole('button', { name: 'Deactivate' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Deactivate Test Manager?' });
    expect(confirm).toHaveTextContent('They are signed out at once');
    expect(supabase.rpc).not.toHaveBeenCalledWith('clinic_set_staff_active', expect.anything());
    fireEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));

    await vi.waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('clinic_set_staff_active', { p_member_id: 'm-mgr', p_active: false }));
    expect(await screen.findByRole('status')).toHaveTextContent('Test Manager is deactivated and was signed out.');
  });

  it('explains when the last admin would be removed', async () => {
    rpcResults.clinic_set_staff_role = { data: null, error: { code: 'P0001', message: 'A clinic needs at least one active admin. Make someone else admin first.' } };
    render(<ClinicTeam />);
    fireEvent.change(within(await row('team-member-m-mgr')).getByRole('combobox'), { target: { value: 'clinic_admin' } });

    expect(await screen.findByRole('alert')).toHaveTextContent('A clinic needs at least one active admin.');
  });

  it('creates a single-use invite link, shown once with its expiry, and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<ClinicTeam />);
    await row('team-member-m-me');
    fireEvent.click(screen.getByRole('button', { name: 'Invite staff' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite staff' });
    expect(within(dialog).getByRole('button', { name: 'Create invite link' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Work email'), { target: { value: ' Sam@Test.local ' } });
    fireEvent.change(within(dialog).getByLabelText('Name (optional)'), { target: { value: 'Sam' } });
    fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: 'clinic_manager' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invite link' }));

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('clinic_create_staff_invitation', { p_email: 'Sam@Test.local', p_full_name: 'Sam', p_portal_role: 'clinic_manager' })
    );
    expect(await within(dialog).findByLabelText('Invite link')).toHaveValue(`${window.location.origin}/clinic/join?token=${'a'.repeat(64)}`);
    expect(dialog).toHaveTextContent('Send this link to sam@test.local. It works once and expires on Dec 27, 2026 at 12:00.');
    expect(dialog).toHaveTextContent('the link is not shown again');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/clinic/join?token=${'a'.repeat(64)}`));
    expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('shows the database refusal in the invite dialog', async () => {
    rpcResults.clinic_create_staff_invitation = { data: null, error: { code: 'P0001', message: 'This person is already on the clinic team.' } };
    render(<ClinicTeam />);
    await row('team-member-m-me');
    fireEvent.click(screen.getByRole('button', { name: 'Invite staff' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite staff' });
    fireEvent.change(within(dialog).getByLabelText('Work email'), { target: { value: 'manager@test.local' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create invite link' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This person is already on the clinic team.');
  });

  it('lists invites: waiting until a time, expired after 72 hours, joined; cancel and new link', async () => {
    render(<ClinicTeam />);
    const pending = await row('team-invite-inv-pending');
    expect(pending).toHaveTextContent('Receptionist · Waiting, link works until Dec 26, 2026 at 14:00');
    const expired = await row('team-invite-inv-old');
    expect(expired).toHaveTextContent('Manager · Link expired');
    expect(within(expired).queryByRole('button', { name: 'Cancel invite' })).not.toBeInTheDocument();
    expect(await row('team-invite-inv-done')).toHaveTextContent('Joined on Dec 8, 2026 at 10:30');

    fireEvent.click(within(expired).getByRole('button', { name: 'New link' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite staff' });
    expect(within(dialog).getByLabelText('Work email')).toHaveValue('late@test.local');
    expect(within(dialog).getByLabelText('Role')).toHaveValue('clinic_manager');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    fireEvent.click(within(pending).getByRole('button', { name: 'Cancel invite' }));
    await vi.waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('clinic_cancel_staff_invitation', { p_invitation_id: 'inv-pending' }));
    expect(await screen.findByRole('status')).toHaveTextContent('The invite to new.recep@test.local is cancelled.');
  });

  it('tells a manager or receptionist that only the clinic admin manages the team', async () => {
    rpcResults.clinic_list_staff = { data: null, error: { code: '42501', message: 'Only a clinic admin or a super admin can see the clinic team.' } };
    render(<ClinicTeam />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Only a clinic admin can manage the clinic team.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<ClinicTeam />);
    const manager = await row('team-member-m-mgr');
    expect(screen.getByRole('heading', { name: 'فريق العيادة' })).toBeInTheDocument();
    expect(within(manager).getByRole('button', { name: 'إيقاف' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'دعوة موظف' })).toBeInTheDocument();
    expect(await row('team-invite-inv-old')).toHaveTextContent('انتهت صلاحية الرابط');
  });
});
