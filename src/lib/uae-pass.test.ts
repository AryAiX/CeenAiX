import type { SupabaseClient } from '@supabase/supabase-js';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UaePassButton } from '../components/auth/UaePassButton';
import { completeUaePass, startUaePass, uaePassErrorKey, UaePassClientError } from './uae-pass';

vi.mock('./supabase', () => ({ supabase: {} }));

const makeClient = (responses: Record<string, unknown>[]) => {
  const invoke = vi.fn();
  for (const data of responses) invoke.mockResolvedValueOnce({ data, error: null });
  const verifyOtp = vi.fn().mockResolvedValue({ error: null });
  return { client: { functions: { invoke }, auth: { verifyOtp } } as unknown as SupabaseClient, invoke, verifyOtp };
};

const startAndGetState = async (mode: 'login' | 'link') => {
  const { client, invoke } = makeClient([{ url: 'https://stg-id.uaepass.ae/idshub/authorize?x=1' }]);
  const assign = vi.fn();
  await startUaePass(client, mode, { locale: 'en', returnTo: '/patient/settings', assign });
  expect(assign).toHaveBeenCalledWith('https://stg-id.uaepass.ae/idshub/authorize?x=1');
  return (invoke.mock.calls[0][1].body as { state: string }).state;
};

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllEnvs());

describe('UAE Pass client (CLN-02)', () => {
  it('sends a random state and refuses a callback with another state', async () => {
    const state = await startAndGetState('login');
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const { client, invoke } = makeClient([]);
    await expect(completeUaePass(client, new URLSearchParams({ code: 'c', state: 'forged' }))).rejects.toMatchObject({
      code: 'invalid_state',
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('signs in with the one-time token from the Edge Function', async () => {
    const state = await startAndGetState('login');
    const { client, invoke, verifyOtp } = makeClient([{ token_hash: 'hash-1' }]);
    await expect(completeUaePass(client, new URLSearchParams({ code: 'c1', state }))).resolves.toEqual({
      mode: 'login',
      returnTo: '/patient/settings',
    });
    expect(invoke).toHaveBeenCalledWith('uae-pass-auth', { body: { action: 'complete', mode: 'login', code: 'c1' } });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'hash-1', type: 'magiclink' });
  });

  it('links the signed-in account without signing in again', async () => {
    const state = await startAndGetState('link');
    const { client, verifyOtp } = makeClient([{ linked: true }]);
    await expect(completeUaePass(client, new URLSearchParams({ code: 'c2', state }))).resolves.toMatchObject({ mode: 'link' });
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('treats a cancelled UAE Pass screen as cancelled', async () => {
    await startAndGetState('login');
    const { client } = makeClient([]);
    await expect(completeUaePass(client, new URLSearchParams({ error: 'access_denied' }))).rejects.toMatchObject({
      code: 'cancelled',
    });
  });

  it('maps server codes to messages', () => {
    expect(uaePassErrorKey(new UaePassClientError('link_required'))).toBe('link_required');
    expect(uaePassErrorKey(new UaePassClientError('token_failed'))).toBe('generic');
    expect(uaePassErrorKey(new Error('x'))).toBe('generic');
  });

  it('keeps the button hidden until VITE_UAE_PASS_ENABLED is true', () => {
    const { container, rerender } = render(createElement(UaePassButton, { mode: 'login', returnTo: '' }));
    expect(container).toBeEmptyDOMElement();
    vi.stubEnv('VITE_UAE_PASS_ENABLED', 'true');
    rerender(createElement(UaePassButton, { mode: 'login', returnTo: '' }));
    expect(container).toHaveTextContent('Sign in with UAE Pass');
  });
});
