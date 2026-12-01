import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * CLN-02: UAE Pass sign-in and account linking (Edge Function `uae-pass-auth`).
 * Hidden until VITE_UAE_PASS_ENABLED=true; the function also answers "not_configured" until the
 * UAE Pass credentials are set as Edge Function secrets.
 */
export const isUaePassEnabled = (): boolean => import.meta.env.VITE_UAE_PASS_ENABLED === 'true';

export type UaePassMode = 'login' | 'link';

const STORAGE_KEY = 'ceenaix.uaePass';

interface StoredAttempt {
  state: string;
  mode: UaePassMode;
  returnTo: string;
}

export class UaePassClientError extends Error {
  constructor(readonly code: string, message = code) {
    super(message);
  }
}

const randomState = (): string => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

interface FunctionErrorWithContext {
  context?: { json?: () => Promise<unknown> };
}

const invoke = async <T>(client: SupabaseClient, body: Record<string, unknown>): Promise<T> => {
  const { data, error } = await client.functions.invoke('uae-pass-auth', { body });
  if (error) {
    let code = 'generic';
    try {
      const payload = (await (error as FunctionErrorWithContext).context?.json?.()) as { code?: string } | undefined;
      code = payload?.code ?? code;
    } catch {
      code = 'generic';
    }
    throw new UaePassClientError(code, error.message);
  }
  return data as T;
};

/** Sends the browser to UAE Pass. The state is kept in this tab to check the callback. */
export const startUaePass = async (
  client: SupabaseClient,
  mode: UaePassMode,
  options: { locale: 'en' | 'ar'; returnTo: string; assign?: (url: string) => void }
): Promise<void> => {
  const state = randomState();
  const attempt: StoredAttempt = { state, mode, returnTo: options.returnTo };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt));
  const { url } = await invoke<{ url: string }>(client, { action: 'start', state, locale: options.locale });
  (options.assign ?? ((target: string) => window.location.assign(target)))(url);
};

export interface UaePassCompletion {
  mode: UaePassMode;
  returnTo: string;
}

/** Finishes the callback: checks the state, then signs in or links the signed-in account. */
export const completeUaePass = async (
  client: SupabaseClient,
  params: URLSearchParams
): Promise<UaePassCompletion> => {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  const attempt = raw ? (JSON.parse(raw) as StoredAttempt) : null;

  if (params.get('error')) {
    throw new UaePassClientError(params.get('error') === 'access_denied' ? 'cancelled' : 'generic');
  }
  const code = params.get('code');
  if (!attempt || !code || params.get('state') !== attempt.state) {
    throw new UaePassClientError('invalid_state');
  }

  if (attempt.mode === 'link') {
    await invoke(client, { action: 'complete', mode: 'link', code });
    return { mode: 'link', returnTo: attempt.returnTo };
  }

  const { token_hash: tokenHash } = await invoke<{ token_hash: string }>(client, {
    action: 'complete',
    mode: 'login',
    code,
  });
  const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
  if (error) throw new UaePassClientError('login_failed', error.message);
  return { mode: 'login', returnTo: attempt.returnTo };
};

/** Message key under auth.uaePass.errors. */
export const uaePassErrorKey = (error: unknown): string => {
  const code = error instanceof UaePassClientError ? error.code : 'generic';
  switch (code) {
    case 'cancelled':
    case 'invalid_state':
    case 'not_configured':
    case 'unverified_account':
    case 'no_emirates_id':
    case 'already_linked':
    case 'link_required':
      return code;
    default:
      return 'generic';
  }
};
