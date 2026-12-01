// NABIDH adapter (QA-231). Pure fetch code, no Deno APIs, so vitest can import it.
// POSTs a FHIR transaction bundle to NABIDH_BASE_URL with an OAuth2 client-credentials token.
// Without an endpoint or clinic credentials it reports 'not_configured' and sends nothing.
import type { FhirBundle } from './nabidh-fhir.ts';

export interface NabidhClientConfig {
  baseUrl?: string | null;
  tokenUrl?: string | null;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface NabidhCredentials {
  clientId: string;
  clientSecret: string;
}

export type NabidhSendResult =
  | { outcome: 'sent' | 'accepted'; messageId: string | null }
  | { outcome: 'failed' | 'rejected' | 'not_configured'; error: string };

export const NABIDH_NOT_CONFIGURED_ENDPOINT = 'NABIDH endpoint is not configured (NABIDH_BASE_URL is not set).';
export const NABIDH_NOT_CONFIGURED_CREDENTIALS = 'NABIDH credentials are not set for this clinic.';

const RETRYABLE_STATUSES = new Set([401, 403, 408, 409, 425, 429]);

const trimSlash = (value: string) => value.replace(/\/+$/, '');

export const nabidhNotConfiguredReason = (
  config: NabidhClientConfig,
  credentials: NabidhCredentials | null
): string | null => {
  if (!config.baseUrl?.trim()) return NABIDH_NOT_CONFIGURED_ENDPOINT;
  if (!credentials?.clientId.trim() || !credentials.clientSecret) return NABIDH_NOT_CONFIGURED_CREDENTIALS;
  return null;
};

const readText = async (response: Response) => {
  try {
    return (await response.text()).slice(0, 500);
  } catch {
    return '';
  }
};

const toBase64 = (value: string) => btoa(String.fromCharCode(...new TextEncoder().encode(value)));

interface CachedToken {
  token: string;
  expiresAt: number;
}

/** One client per worker run; it caches each clinic's access token until shortly before expiry. */
export const createNabidhClient = (config: NabidhClientConfig) => {
  const doFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? 20_000;
  const tokens = new Map<string, CachedToken>();

  const request = async (url: string, init: RequestInit) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await doFetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  const getToken = async (credentials: NabidhCredentials): Promise<{ token: string } | { error: string }> => {
    const cached = tokens.get(credentials.clientId);
    if (cached && cached.expiresAt > Date.now()) return { token: cached.token };

    const tokenUrl = config.tokenUrl?.trim() || `${trimSlash(config.baseUrl ?? '')}/oauth2/token`;
    const response = await request(tokenUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${toBase64(`${credentials.clientId}:${credentials.clientSecret}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
    });
    if (!response.ok) {
      return { error: `NABIDH token request failed (HTTP ${response.status}). ${await readText(response)}`.trim() };
    }
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string' || !body.access_token) {
      return { error: 'NABIDH token response had no access token.' };
    }
    const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 300;
    tokens.set(credentials.clientId, {
      token: body.access_token,
      expiresAt: Date.now() + Math.max(expiresIn - 30, 0) * 1000,
    });
    return { token: body.access_token };
  };

  const send = async (credentials: NabidhCredentials | null, bundle: FhirBundle): Promise<NabidhSendResult> => {
    const notConfigured = nabidhNotConfiguredReason(config, credentials);
    if (notConfigured || !credentials) {
      return { outcome: 'not_configured', error: notConfigured ?? NABIDH_NOT_CONFIGURED_CREDENTIALS };
    }

    try {
      const token = await getToken(credentials);
      if ('error' in token) return { outcome: 'failed', error: token.error };

      const response = await request(trimSlash(config.baseUrl ?? ''), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token.token}`,
          'Content-Type': 'application/fhir+json',
          Accept: 'application/fhir+json',
        },
        body: JSON.stringify(bundle),
      });

      if (response.status === 401) tokens.delete(credentials.clientId);

      if (response.status === 200 || response.status === 201) {
        let messageId: string | null = null;
        try {
          const body = (await response.json()) as { id?: unknown };
          messageId = typeof body.id === 'string' ? body.id : null;
        } catch {
          messageId = null;
        }
        return { outcome: 'accepted', messageId: messageId ?? response.headers.get('Location') };
      }
      if (response.status === 202) {
        return { outcome: 'sent', messageId: response.headers.get('Location') ?? response.headers.get('Content-Location') };
      }

      const detail = `NABIDH returned HTTP ${response.status}. ${await readText(response)}`.trim();
      if (response.status >= 400 && response.status < 500 && !RETRYABLE_STATUSES.has(response.status)) {
        return { outcome: 'rejected', error: detail };
      }
      return { outcome: 'failed', error: detail };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { outcome: 'failed', error: `Could not reach NABIDH: ${message}`.slice(0, 500) };
    }
  };

  return { send };
};
