// CLN-02: UAE Pass (OpenID Connect) adapter. No Deno-only imports so Vitest can test it.
//
// Configuration (Edge Function secrets). Until all four are set the adapter reports
// "not_configured" and nothing calls UAE Pass:
//   UAE_PASS_BASE_URL       e.g. https://stg-id.uaepass.ae (staging) or https://id.uaepass.ae
//   UAE_PASS_CLIENT_ID
//   UAE_PASS_CLIENT_SECRET
//   UAE_PASS_REDIRECT_URI   the app's /auth/uae-pass/callback URL registered with UAE Pass
// Optional: UAE_PASS_SCOPE (default urn:uae:digitalid:profile:general),
//           UAE_PASS_ACR_VALUES (default urn:safelayer:tws:policies:authentication:level:low).

export interface UaePassConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string;
  acrValues: string;
}

export type EnvReader = (name: string) => string | undefined;

export const readUaePassConfig = (env: EnvReader): UaePassConfig | null => {
  const baseUrl = env('UAE_PASS_BASE_URL')?.trim().replace(/\/$/, '');
  const clientId = env('UAE_PASS_CLIENT_ID')?.trim();
  const clientSecret = env('UAE_PASS_CLIENT_SECRET')?.trim();
  const redirectUri = env('UAE_PASS_REDIRECT_URI')?.trim();
  if (!baseUrl || !clientId || !clientSecret || !redirectUri) return null;
  return {
    baseUrl,
    clientId,
    clientSecret,
    redirectUri,
    scope: env('UAE_PASS_SCOPE')?.trim() || 'urn:uae:digitalid:profile:general',
    acrValues: env('UAE_PASS_ACR_VALUES')?.trim() || 'urn:safelayer:tws:policies:authentication:level:low',
  };
};

export const buildUaePassAuthorizeUrl = (config: UaePassConfig, state: string, uiLocale: 'en' | 'ar' = 'en'): string => {
  const url = new URL(`${config.baseUrl}/idshub/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('scope', config.scope);
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('acr_values', config.acrValues);
  url.searchParams.set('ui_locales', uiLocale);
  return url.toString();
};

/** What CeenAiX uses from the UAE Pass profile. */
export interface UaePassIdentity {
  uaePassId: string;
  /** Normalised 15-digit Emirates ID. */
  emiratesId: string;
  fullName: string;
  email: string | null;
  mobile: string | null;
  gender: string | null;
  userType: string;
}

export class UaePassError extends Error {
  constructor(
    message: string,
    readonly code: 'not_configured' | 'token_failed' | 'userinfo_failed' | 'unverified_account' | 'no_emirates_id'
  ) {
    super(message);
  }
}

const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const normalizeGender = (value: string | null): 'male' | 'female' | null => {
  const lower = value?.toLowerCase();
  return lower === 'male' || lower === 'm' ? 'male' : lower === 'female' || lower === 'f' ? 'female' : null;
};

/**
 * Maps the UAE Pass userinfo response. Only verified accounts (SOP2 / SOP3) with an Emirates ID are
 * accepted: a basic SOP1 account is self-registered and does not prove the Emirates ID.
 */
export const parseUaePassUserInfo = (info: Record<string, unknown>): UaePassIdentity => {
  const userType = text(info.userType) ?? '';
  if (userType !== 'SOP2' && userType !== 'SOP3') {
    throw new UaePassError('UAE Pass account is not verified.', 'unverified_account');
  }
  const emiratesId = (text(info.idn) ?? '').replace(/[\s-]/g, '');
  if (!/^784\d{12}$/.test(emiratesId)) {
    throw new UaePassError('UAE Pass did not return an Emirates ID.', 'no_emirates_id');
  }
  const first = text(info.firstnameEN);
  const last = text(info.lastnameEN);
  const fullName = text(info.fullnameEN) ?? ([first, last].filter(Boolean).join(' ') || 'UAE Pass user');
  return {
    uaePassId: text(info.uuid) ?? text(info.sub) ?? emiratesId,
    emiratesId,
    fullName,
    email: text(info.email)?.toLowerCase() ?? null,
    mobile: text(info.mobile),
    gender: normalizeGender(text(info.gender)),
    userType,
  };
};

const basicAuth = (clientId: string, clientSecret: string) => {
  const raw = `${clientId}:${clientSecret}`;
  return `Basic ${btoa(raw)}`;
};

export const fetchUaePassIdentity = async (
  config: UaePassConfig,
  code: string,
  fetchImpl: typeof fetch = fetch
): Promise<UaePassIdentity> => {
  const tokenResponse = await fetchImpl(`${config.baseUrl}/idshub/token`, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(config.clientId, config.clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: config.redirectUri }).toString(),
  });
  if (!tokenResponse.ok) {
    throw new UaePassError(`UAE Pass token request failed (${tokenResponse.status}).`, 'token_failed');
  }
  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) {
    throw new UaePassError('UAE Pass returned no access token.', 'token_failed');
  }

  const infoResponse = await fetchImpl(`${config.baseUrl}/idshub/userinfo`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!infoResponse.ok) {
    throw new UaePassError(`UAE Pass userinfo request failed (${infoResponse.status}).`, 'userinfo_failed');
  }
  return parseUaePassUserInfo((await infoResponse.json()) as Record<string, unknown>);
};
