import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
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
  vi.restoreAllMocks();
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

const renderPortal = (overrides: Partial<ReturnType<typeof useLabOpsPortal>> = {}) => {
  const refetch = vi.fn();
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(), loading: false, error: null, refetch, ...overrides });
  render(
    <MemoryRouter initialEntries={['/lab/settings']}>
      <LabSettings />
    </MemoryRouter>
  );
  return refetch;
};

const noPhysicalSides = (element: HTMLElement) =>
  expect(element.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"], [class*="-right-"], [class*="-left-"]')).toBeNull();

describe('Lab frame language and load error (QA-462)', () => {
  it('has a language switch that turns the frame into Arabic', async () => {
    renderPortal();
    const header = screen.getByRole('banner');

    await act(async () => {
      // The Arabic button of the language switch (QA-463 added a bell label that also contains "ar").
      fireEvent.click(within(within(header).getByRole('group')).getAllByRole('button')[1]);
    });

    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).getByRole('button', { name: 'قائمة انتظار المختبر' })).toBeInTheDocument();
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent('الإعدادات');
    expect(sidebar).toHaveTextContent('بوابة المختبر والأشعة');
    expect(sidebar).not.toHaveTextContent(/Lab Queue|LABORATORY|samples|NABIDH pending|Sign out/);
  });

  it('follows the reading direction (no left/right-only layout)', () => {
    renderPortal();

    noPhysicalSides(screen.getByRole('complementary'));
    noPhysicalSides(screen.getByRole('banner'));
  });

  it('marks the current page in the menu', () => {
    renderPortal();

    expect(within(screen.getByRole('complementary')).getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows a plain load error with a way to try again, not the raw error', () => {
    const refetch = renderPortal({ data: null, error: 'PGRST301: JWT expired at column 7' });
    const alert = within(screen.getByRole('main')).getByRole('alert');

    expect(alert).toHaveTextContent('The lab data could not be loaded.');
    expect(alert).not.toHaveTextContent(/PGRST|JWT/);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
