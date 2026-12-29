import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import ClinicJoin from './ClinicJoin';

/** QA-620 (B-C04): the page a clinic staff invite link opens. */
const TOKEN = 'b'.repeat(64);
const preview = (state: string) => ({
  state,
  clinic_name: 'Test Clinic',
  portal_role: 'clinic_receptionist',
  email: 'new.recep@test.local',
  full_name: 'Rana',
  expires_at: '2026-12-27T08:00:00Z',
});

let refreshProfile: ReturnType<typeof vi.fn>;
let signOut: ReturnType<typeof vi.fn>;
const signedIn = (email: string | null) => {
  vi.mocked(useAuth).mockReturnValue({
    isAuthenticated: email !== null,
    isLoading: false,
    user: email ? { id: 'u-1', email } : null,
    refreshProfile,
    signOut,
  } as never);
};

const renderJoin = (token: string = TOKEN) =>
  render(
    <MemoryRouter initialEntries={[`/clinic/join?token=${token}`]}>
      <Routes>
        <Route path="/clinic/join" element={<ClinicJoin />} />
        <Route path="/clinic/dashboard" element={<p>Clinic dashboard</p>} />
      </Routes>
    </MemoryRouter>
  );

let rpcResults: Record<string, { data: unknown; error: unknown }>;
beforeEach(() => {
  refreshProfile = vi.fn().mockResolvedValue(undefined);
  signOut = vi.fn().mockResolvedValue({ error: null });
  rpcResults = {
    clinic_staff_invitation_preview: { data: preview('valid'), error: null },
    clinic_accept_staff_invitation: { data: { facility_id: 'f-1' }, error: null },
  };
  vi.mocked(supabase.rpc).mockImplementation(((name: string) => Promise.resolve(rpcResults[name])) as never);
  signedIn(null);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Join a clinic from an invite link (QA-620, B-C04)', () => {
  it('shows the clinic and role, and sends a signed-out person to sign in or sign up with the invited email', async () => {
    renderJoin();
    expect(await screen.findByText("You're invited to join Test Clinic as Receptionist.")).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_staff_invitation_preview', { p_token: TOKEN });
    expect(screen.getByText('The link works once, until Dec 27, 2026 at 12:00.')).toBeInTheDocument();
    const back = encodeURIComponent(`/clinic/join?token=${TOKEN}`);
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/auth/login?email=new.recep%40test.local&redirect=${back}`);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      `/auth/register?role=patient&email=new.recep%40test.local&redirect=${back}`
    );
    expect(supabase.rpc).not.toHaveBeenCalledWith('clinic_accept_staff_invitation', expect.anything());
  });

  it.each([
    ['used', 'This invite link was already used.'],
    ['cancelled', 'This invite was cancelled.'],
    ['expired', 'This invite link has expired.'],
  ])('says when the link is %s', async (state, text) => {
    rpcResults.clinic_staff_invitation_preview = { data: preview(state), error: null };
    renderJoin();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('says when the link is not valid', async () => {
    rpcResults.clinic_staff_invitation_preview = { data: { state: 'invalid' }, error: null };
    renderJoin('nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite link is not valid.');
  });

  it('asks a person signed in with another account to switch', async () => {
    signedIn('someone.else@test.local');
    renderJoin();
    expect(await screen.findByRole('alert')).toHaveTextContent("You're signed in with another account. Sign out, then sign in with new.recep@test.local");
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalled();
  });

  it('joins the clinic with the invited account and opens the clinic portal', async () => {
    signedIn('New.Recep@test.local');
    renderJoin();
    fireEvent.click(await screen.findByRole('button', { name: 'Join Test Clinic' }));

    expect(await screen.findByText('Clinic dashboard')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_accept_staff_invitation', { p_token: TOKEN });
    expect(refreshProfile).toHaveBeenCalled();
  });

  it('explains a refusal, such as a patient account with health records', async () => {
    rpcResults.clinic_accept_staff_invitation = {
      data: null,
      error: { code: 'P0001', message: 'This email belongs to a patient account with health records. Ask the clinic admin to invite another email.' },
    };
    signedIn('new.recep@test.local');
    renderJoin();
    fireEvent.click(await screen.findByRole('button', { name: 'Join Test Clinic' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This email belongs to a patient account with health records.');
    expect(refreshProfile).not.toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderJoin();
    expect(await screen.findByText('أنت مدعو للانضمام إلى Test Clinic بدور موظف استقبال.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'تسجيل الدخول' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
  });
});
