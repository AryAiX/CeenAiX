import { render, screen } from '@testing-library/react';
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
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('../../components/auth/UaePassLinkCard', () => ({ UaePassLinkCard: () => null }));

const RAW = 'new row violates row-level security policy for table "user_profiles"';
const requestPasswordReset = vi.fn();

function setProfile(error: string | null = null) {
  vi.mocked(useUserProfile).mockReturnValue({
    data: error ? null : { user_id: 'patient-1', email: 'test.patient@example.test', notification_preferences: {} },
    loading: false,
    error,
    refetch: vi.fn(),
  } as never);
}

function renderSettings(section: string) {
  return render(
    <MemoryRouter initialEntries={[`/patient/settings?section=${section}`]}>
      <PatientSettings />
    </MemoryRouter>
  );
}

describe('Patient Settings plain error messages (QA-568)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 'patient-1', email: 'test.patient@example.test' },
      requestPasswordReset,
    } as never);
  });

  afterEach(async () => {
    consoleError.mockRestore();
    await i18n.changeLanguage('en');
  });

  it('shows a plain message when settings cannot load', () => {
    setProfile('permission denied for table user_profiles');
    renderSettings('account');

    expect(screen.getByText('Settings could not be loaded right now.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows a plain message when saving a setting fails', async () => {
    setProfile();
    vi.mocked(supabase.from).mockImplementation((() =>
      createSupabaseQueryBuilder({ data: null, error: { message: RAW, code: '42501' } })) as never);
    renderSettings('language');
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText('Language'), 'ar');

    expect(await screen.findByText('تعذّر حفظ إعداداتك. يرجى المحاولة مرة أخرى.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('row-level security');
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows a plain message when the password reset email fails', async () => {
    setProfile();
    requestPasswordReset.mockResolvedValue({ error: { message: 'For security purposes, you can only request this after 42 seconds.' } });
    renderSettings('security');
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Email me a password reset link' }));

    expect(await screen.findByText('We could not send the reset link. Please wait a minute and try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('For security purposes');
    expect(consoleError).toHaveBeenCalled();
  });
});
