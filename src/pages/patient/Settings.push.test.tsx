import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useUserProfile } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientSettings } from './Settings';

vi.mock('../../hooks', () => ({ useUserProfile: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../../components/auth/UaePassLinkCard', () => ({ UaePassLinkCard: () => null }));

const refreshProfile = vi.fn();
const postMessage = vi.fn();
const save = (error: unknown = null) => {
  const builder = createSupabaseQueryBuilder({ data: null, error } as never);
  vi.mocked(supabase.from).mockReturnValue(builder as never);
  return builder;
};
const show = (preferences: Record<string, unknown> | null = {}, loading = false) => {
  vi.mocked(useUserProfile).mockReturnValue({
    data: preferences && { user_id: 'patient-1', notification_preferences: preferences },
    loading,
    error: null,
    refetch: vi.fn(),
  } as never);
  render(
    <MemoryRouter initialEntries={['/patient/settings?section=notifications']}>
      <PatientSettings />
    </MemoryRouter>
  );
};
const phoneAnswers = (permission: string) =>
  act(() => void window.dispatchEvent(new CustomEvent('ceenaix:push-status', { detail: { permission, token: null } })));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VITE_PUSH_NOTIFICATIONS_ENABLED', 'true');
  vi.stubEnv('VITE_EMAIL_NOTIFICATIONS_ENABLED', 'true');
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' }, requestPasswordReset: vi.fn(), refreshProfile } as never);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  await i18n.changeLanguage('en');
});

describe('Patient Settings: push notifications (QA-632)', () => {
  it('push and email stay "Coming soon" without a switch until they are switched on for this environment', () => {
    vi.stubEnv('VITE_PUSH_NOTIFICATIONS_ENABLED', '');
    vi.stubEnv('VITE_EMAIL_NOTIFICATIONS_ENABLED', '');
    show();
    expect(screen.getAllByText('Coming soon')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Email notifications' })).toBeNull();
    expect(screen.getByText('Push notifications')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Push notifications' })).toBeNull();
    expect(screen.queryByText(/arrive on your phone\. Install/)).toBeNull();
  });

  it('is a real switch that saves the choice; SMS is still coming soon', async () => {
    const builder = save();
    show();
    const push = screen.getByRole('button', { name: 'Push notifications' });
    expect(push).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('Coming soon')).toHaveLength(1);

    await userEvent.click(push);
    expect(push).toHaveAttribute('aria-pressed', 'false');
    expect(builder.update).toHaveBeenCalledWith({ notification_preferences: expect.objectContaining({ push: false }) });
    await waitFor(() => expect(refreshProfile).toHaveBeenCalled());
  });

  it('email is a real switch too, and leaves push as it was (QA-634)', async () => {
    const builder = save();
    show({ push: false });
    const email = screen.getByRole('button', { name: 'Email notifications' });
    expect(email).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(email);
    expect(email).toHaveAttribute('aria-pressed', 'false');
    expect(builder.update).toHaveBeenCalledWith({ notification_preferences: expect.objectContaining({ email: false, push: false }) });
    expect(refreshProfile).not.toHaveBeenCalled();
  });

  it('stays in place while the saved choice is loaded again, and is locked when the choices are unknown', () => {
    show({ push: false }, true);
    expect(screen.getByRole('button', { name: 'Push notifications' })).toHaveAttribute('aria-pressed', 'false');
    cleanup();
    show(null);
    expect(screen.getByRole('button', { name: 'Push notifications' })).toBeDisabled();
  });

  it('goes back when the choice could not be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    save({ message: 'offline' });
    show();
    const push = screen.getByRole('button', { name: 'Push notifications' });
    await userEvent.click(push);
    expect(await screen.findByText(/could not be saved|couldn't be saved|could not save/i)).toBeInTheDocument();
    expect(push).toHaveAttribute('aria-pressed', 'true');
    expect(refreshProfile).not.toHaveBeenCalled();
  });

  it('in a browser it says that push arrives on the phone', () => {
    show();
    expect(screen.getByText(/arrive on your phone\. Install the CeenAiX app/)).toBeInTheDocument();
  });

  it('an older app is told to update', () => {
    window.ReactNativeWebView = { postMessage };
    window.CeenAiXApp = { platform: 'ios', medicineReminders: true };
    show();
    expect(screen.getByText('Update the CeenAiX app to get push notifications on this phone.')).toBeInTheDocument();
  });

  it('a phone that blocks notifications: a way to its settings; nothing to say once allowed or switched off', async () => {
    window.ReactNativeWebView = { postMessage };
    window.CeenAiXApp = { platform: 'ios', push: true };
    save();
    show();
    phoneAnswers('denied');
    await userEvent.click(screen.getByRole('button', { name: 'Open phone settings' }));
    expect(postMessage).toHaveBeenCalledWith('{"type":"ceenaix:open-notification-settings"}');
    phoneAnswers('failed');
    expect(screen.getByText(/couldn't be turned on for this phone/)).toBeInTheDocument();
    phoneAnswers('granted');
    expect(screen.queryByText(/couldn't be turned on|are off for CeenAiX/)).toBeNull();
    phoneAnswers('denied');
    await userEvent.click(screen.getByRole('button', { name: 'Push notifications' }));
    expect(screen.queryByText(/are off for CeenAiX/)).toBeNull();
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    show();
    expect(screen.getByRole('button', { name: 'إشعارات التطبيق' })).toBeInTheDocument();
    expect(screen.getByText(/ثبّت تطبيق CeenAiX/)).toBeInTheDocument();
  });
});
