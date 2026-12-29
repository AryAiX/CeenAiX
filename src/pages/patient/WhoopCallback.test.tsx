import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { WhoopCallback } from './WhoopCallback';

// QA-592: the page WHOOP sends the patient back to. QA-647: signed out, it hands WHOOP's answer to the app.

vi.mock('../../lib/supabase', () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../components/LanguageSwitcher', () => ({
  LanguageSwitcher: () => <div data-testid="language-switcher" />,
}));

const invokeMock = vi.mocked(supabase.functions.invoke);
const useAuthMock = vi.mocked(useAuth);

let answerDelayMs = 0;
const later = async <T,>(value: T): Promise<T> => {
  if (answerDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, answerDelayMs));
  return value;
};

const openAppMock = vi.fn();

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/whoop/callback" element={<WhoopCallback openApp={openAppMock} />} />
        <Route path="/patient/records" element={<h1>My Health page</h1>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(async () => {
  answerDelayMs = 0;
  await i18n.changeLanguage('en');
  useAuthMock.mockReturnValue({ isAuthenticated: true, isLoading: false } as never);
  invokeMock.mockImplementation((() => later({ data: { success: true, returnPath: '/patient/records' }, error: null })) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('WhoopCallback', () => {
  it('website (signed in): finishes the connection and goes back to My Health', async () => {
    renderAt('/whoop/callback?code=the-code&state=the-state-123');
    expect(await screen.findByRole('heading', { name: 'My Health page' })).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith('whoop', { body: { action: 'complete', code: 'the-code', state: 'the-state-123' } });
  });

  it('not signed in (the phone browser): finishes nothing itself and hands code and state to the app (QA-647)', async () => {
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false } as never);
    renderAt('/whoop/callback?code=the-code&state=the-state-123');
    expect(await screen.findByRole('heading', { name: 'Finish in the CeenAiX app' })).toBeInTheDocument();
    const appLink = 'ceenaix://whoop/callback?code=the-code&state=the-state-123';
    expect(screen.getByRole('link', { name: 'Open the CeenAiX app' })).toHaveAttribute('href', appLink);
    expect(openAppMock).toHaveBeenCalledTimes(1);
    expect(openAppMock).toHaveBeenCalledWith(appLink);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Back to My Health' })).not.toBeInTheDocument();
  });

  it('not signed in: passes on only what WHOOP sent (code, state, or a refusal)', async () => {
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false } as never);
    renderAt('/whoop/callback?error=access_denied&state=s-123&next=https://evil.example');
    expect(await screen.findByRole('link', { name: 'Open the CeenAiX app' })).toHaveAttribute(
      'href',
      'ceenaix://whoop/callback?state=s-123&error=access_denied',
    );
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('waits for the sign-in check before finishing', async () => {
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: true } as never);
    const view = renderAt('/whoop/callback?code=c&state=the-state-123');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(invokeMock).not.toHaveBeenCalled();
    useAuthMock.mockReturnValue({ isAuthenticated: true, isLoading: false } as never);
    view.rerender(
      <MemoryRouter initialEntries={['/whoop/callback?code=c&state=the-state-123']}>
        <Routes>
          <Route path="/whoop/callback" element={<WhoopCallback openApp={openAppMock} />} />
          <Route path="/patient/records" element={<h1>My Health page</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    expect(openAppMock).not.toHaveBeenCalled();
  });

  it('says nothing was connected when the patient refused on WHOOP', async () => {
    renderAt('/whoop/callback?error=access_denied&state=the-state-123');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "You didn't allow CeenAiX to read your WHOOP data, so nothing was connected.",
    );
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('shows a plain message for an expired or used link', async () => {
    invokeMock.mockImplementation((() =>
      later({
        data: null,
        error: Object.assign(new Error('Edge Function returned a non-2xx status code'), {
          context: { json: async () => ({ success: false, code: 'invalid_state' }) },
        }),
      })) as never);
    renderAt('/whoop/callback?code=c&state=old-state-123');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This WHOOP link has expired or was already used.');
    expect(alert).not.toHaveTextContent(/non-2xx/);
    expect(screen.getByRole('link', { name: 'Back to My Health' })).toHaveAttribute('href', '/patient/records');
  });

  it('shows the result in Arabic', async () => {
    await i18n.changeLanguage('ar');
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false } as never);
    renderAt('/whoop/callback?code=c&state=the-state-123');
    expect(await screen.findByRole('heading', { name: 'أكمل الربط في تطبيق CeenAiX' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'افتح تطبيق CeenAiX' })).toBeInTheDocument();
  });
});
