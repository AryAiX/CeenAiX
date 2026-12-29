import { supabase } from './supabase';

/**
 * QA-592 (B-M09): patient side of WHOOP. The `whoop` Edge Function (QA-590 / QA-647) holds the tokens
 * and reads WHOOP live; nothing from WHOOP is stored. The page is shown only when the
 * `whoop_integration` feature flag is on for a patient (whoop_connection_status, QA-589).
 */

export interface WhoopStatus {
  enabled: boolean;
  connected: boolean;
  connectedAt: string | null;
}

export type WhoopScoreState = 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE';

export interface WhoopDay {
  cycleId: string;
  start: string;
  end: string | null;
  timezoneOffset: string | null;
  scoreState: WhoopScoreState;
  strain: number | null;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  recovery: {
    scoreState: WhoopScoreState;
    recoveryScore: number | null;
    restingHeartRate: number | null;
    hrvMs: number | null;
    calibrating: boolean;
  } | null;
  sleep: {
    scoreState: WhoopScoreState;
    start: string;
    end: string;
    performancePercent: number | null;
    asleepMs: number | null;
  } | null;
}

/** Error codes the page has words for (patient.whoop.errors.*); anything else is "generic". */
export const WHOOP_ERROR_CODES = [
  'reconnect_needed',
  'not_connected',
  'not_available',
  'not_configured',
  'invalid_state',
  'cancelled',
  'busy',
  'generic',
] as const;
export type WhoopErrorCode = (typeof WHOOP_ERROR_CODES)[number];

export class WhoopClientError extends Error {
  constructor(readonly code: WhoopErrorCode, message: string = code) {
    super(message);
  }
}

const toKnownCode = (code: unknown): WhoopErrorCode =>
  typeof code === 'string' && (WHOOP_ERROR_CODES as readonly string[]).includes(code) ? (code as WhoopErrorCode) : 'generic';

export const whoopErrorCode = (error: unknown): WhoopErrorCode =>
  error instanceof WhoopClientError ? error.code : 'generic';

interface FunctionErrorWithContext {
  context?: { json?: () => Promise<unknown> };
}

const invokeWhoop = async <T>(body: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.functions.invoke('whoop', { body });
  if (error) {
    let code: WhoopErrorCode = 'generic';
    try {
      const payload = (await (error as FunctionErrorWithContext).context?.json?.()) as { code?: string } | undefined;
      code = toKnownCode(payload?.code);
    } catch {
      code = 'generic';
    }
    throw new WhoopClientError(code, error.message);
  }
  const result = data as (T & { success?: boolean; code?: string }) | null;
  if (!result || result.success !== true) throw new WhoopClientError(toKnownCode(result?.code));
  return result;
};

export const getWhoopStatus = async (): Promise<WhoopStatus> => {
  const { data, error } = await supabase.rpc('whoop_connection_status');
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as
    | { enabled?: boolean; connected?: boolean; connected_at?: string | null }
    | null
    | undefined;
  return {
    enabled: row?.enabled === true,
    connected: row?.connected === true,
    connectedAt: row?.connected_at ?? null,
  };
};

/**
 * QA-597: version of the consent text in patient.whoop.consent.* (Parnia's EN / AR text, 22 Dec 2026).
 * Must equal WHOOP_CONSENT_VERSION in supabase/functions/_shared/whoop.ts; change both whenever the
 * consent words change (src/lib/whoop-consent.test.ts checks the words and the match).
 */
export const WHOOP_CONSENT_VERSION = 'whoop-consent-2026-12-22';

/** The consent language as the database stores it: the page shows Arabic or English. */
export const whoopConsentLanguage = (language: string | undefined): 'en' | 'ar' =>
  language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';

/**
 * Sends the browser to WHOOP's sign-in page. In the phone app this opens the in-app browser.
 * The server records the patient's consent (time, language, text version) before it answers.
 */
export const startWhoopConnect = async (
  returnPath: string,
  consentLanguage: 'en' | 'ar',
  assign: (url: string) => void = (url) => window.location.assign(url),
): Promise<void> => {
  const { url } = await invokeWhoop<{ url: string }>({
    action: 'start',
    returnPath,
    consent: { version: WHOOP_CONSENT_VERSION, language: consentLanguage },
  });
  if (typeof url !== 'string' || !url.startsWith('https://')) throw new WhoopClientError('generic');
  assign(url);
};

/** Finishes the connection on the WHOOP return page (?code&state, or ?error when the patient said no). */
export const completeWhoopConnect = async (params: URLSearchParams): Promise<{ returnPath: string }> => {
  if (params.get('error')) {
    throw new WhoopClientError(params.get('error') === 'access_denied' ? 'cancelled' : 'generic');
  }
  const code = params.get('code') ?? '';
  const state = params.get('state') ?? '';
  if (!code || !state) throw new WhoopClientError('invalid_state');
  const { returnPath } = await invokeWhoop<{ returnPath?: string }>({ action: 'complete', code, state });
  return { returnPath: typeof returnPath === 'string' && returnPath.startsWith('/patient') ? returnPath : '/patient/records' };
};

/**
 * QA-647: finishing needs the patient's CeenAiX sign-in. The phone app opens WHOOP in the phone's
 * browser, which is not signed in, so there the return page hands code and state to the app at this
 * address; the app opens /whoop/callback with them in its signed-in portal.
 */
export const WHOOP_APP_RETURN_URL = 'ceenaix://whoop/callback';

/** The app address with WHOOP's answer (only code, state and error), for the signed-out return page. */
export const whoopAppReturnLink = (params: URLSearchParams): string => {
  const forwarded = new URLSearchParams();
  for (const key of ['code', 'state', 'error']) {
    const value = params.get(key);
    if (value) forwarded.set(key, value.slice(0, 2048));
  }
  const query = forwarded.toString();
  return query ? `${WHOOP_APP_RETURN_URL}?${query}` : WHOOP_APP_RETURN_URL;
};

/** Phones and tablets, where the CeenAiX app may be installed; a computer gets a button only. */
export const isPhoneBrowser = (userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean =>
  /Android|iPhone|iPad|iPod/i.test(userAgent);

export const loadWhoopDays = async (): Promise<WhoopDay[]> => {
  const { days } = await invokeWhoop<{ days?: WhoopDay[] }>({ action: 'data' });
  return Array.isArray(days) ? days : [];
};

export const disconnectWhoop = async (): Promise<void> => {
  await invokeWhoop<{ disconnected?: boolean }>({ action: 'disconnect' });
};

/**
 * QA-597: before a patient deletes their CeenAiX account, ask WHOOP to remove our access. Deleting
 * the account already deletes the stored key; this also revokes it at WHOOP. It never blocks the
 * deletion: when WHOOP or the function cannot be reached, the key is still deleted with the account.
 */
export const revokeWhoopBeforeAccountDeletion = async (): Promise<void> => {
  try {
    const status = await getWhoopStatus();
    if (!status.connected) return;
    await disconnectWhoop();
  } catch (error) {
    console.error('WHOOP revoke before account deletion failed', error instanceof Error ? error.name : typeof error);
  }
};
