import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const signOut = vi.fn();
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabSettings } from './Portal';
import { labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderPortal = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter initialEntries={['/lab/settings']}>
      <Routes>
        <Route path="/lab/settings" element={<LabSettings />} />
        <Route path="/auth/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>
  );
};

describe('Signing out of the lab portal (QA-461)', () => {
  it('asks first, starting on Cancel, and signs out only on confirm', async () => {
    signOut.mockResolvedValue({ error: null });
    renderPortal();

    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Sign out' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(signOut).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /sign out/i }));
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });

  it('says so when signing out fails (it failed silently)', async () => {
    signOut.mockResolvedValue({ error: new Error('network') });
    renderPortal();

    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Sign out' }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /sign out/i }));
    });

    expect(within(screen.getByRole('alertdialog')).getByRole('alert')).toHaveTextContent(/try again/i);
    expect(screen.queryByText('Login page')).not.toBeInTheDocument();
  });

  it('can sign out from the top bar, which a phone shows (the side menu is hidden there)', () => {
    renderPortal();

    const topBar = screen.getByRole('banner');
    fireEvent.click(within(topBar).getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPortal();

    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'تسجيل الخروج' }));
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent(/Sign out|Cancel/);
  });
});
