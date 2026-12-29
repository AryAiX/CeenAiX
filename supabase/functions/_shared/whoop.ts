// QA-590 (B-M09): WHOOP connection for patients. No Deno-only imports so Vitest can test it; the
// Edge Function (supabase/functions/whoop/index.ts) only wires in Deno.env, fetch and Supabase.
//
// Configuration (Edge Function env). Until the three are set the function answers "not_configured":
//   WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET  from the WHOOP Developer Dashboard (AryAiX shared account)
//   WHOOP_REDIRECT_URI                    the portal's /whoop/callback URL, registered in
//                                         the WHOOP app exactly as written here
// Optional: WHOOP_API_BASE (default https://api.prod.whoop.com).
//
// Actions (POST, JSON body, the patient's own sign-in in the Authorization header):
//   { action: 'start', returnPath?, consent: { version, language } }
//                                       -> { url }  WHOOP sign-in page; a one-time state is stored and
//                                          the patient's consent (time, language, text version) is
//                                          recorded in the same database call (QA-597)
//   { action: 'complete', code, state } -> { returnPath }  after WHOOP sends the patient back; needs the
//                                          sign-in of the patient who pressed Connect (QA-647)
//   { action: 'data' }                  -> { days }  last 7 days, read live from WHOOP, not stored
//   { action: 'disconnect' }            -> { disconnected, revoked }  revoke at WHOOP, then delete
//
// Rules (Tooraj 21 Dec 2026, WHOOP API terms):
//   * The patient id always comes from the verified sign-in, never from the request body, so tokens
//     are only used for the patient's own WHOOP account. 'complete' also needs the one-time state
//     that 'start' stored for that same patient. Tokens never leave the server.
//   * WHOOP data is never stored (terms 4.2): every 'data' call reads WHOOP and returns only the
//     numbers the page shows; responses are Cache-Control: no-store.
//   * Feature flag and patient role are checked by the database functions (QA-589). Disconnect
//     works even with the flag off.
//   * WHOOP refresh tokens are single-use, so only one request refreshes at a time (lease).

export interface WhoopConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  apiBase: string;
}

export type EnvReader = (name: string) => string | undefined;

export const WHOOP_SCOPES = 'offline read:recovery read:cycles read:sleep';
export const WHOOP_DAYS = 7;

/**
 * QA-597: version of the consent text the patient agrees to (Parnia's EN / AR text, 22 Dec 2026).
 * Change it whenever patient.whoop.consent.* changes; src/lib/whoop.ts sends the same value and
 * src/lib/whoop-consent.test.ts ties it to the exact words.
 */
export const WHOOP_CONSENT_VERSION = 'whoop-consent-2026-12-22';
export const WHOOP_CONSENT_LANGUAGES = ['en', 'ar'] as const;

export const readWhoopConfig = (env: EnvReader): WhoopConfig | null => {
  const clientId = env('WHOOP_CLIENT_ID')?.trim();
  const clientSecret = env('WHOOP_CLIENT_SECRET')?.trim();
  const redirectUri = env('WHOOP_REDIRECT_URI')?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  return {
    clientId,
    clientSecret,
    redirectUri,
    apiBase: (env('WHOOP_API_BASE')?.trim() || 'https://api.prod.whoop.com').replace(/\/$/, ''),
  };
};

export const buildWhoopAuthorizeUrl = (config: WhoopConfig, state: string): string => {
  const url = new URL(`${config.apiBase}/oauth/oauth2/auth`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', WHOOP_SCOPES);
  url.searchParams.set('state', state);
  return url.toString();
};

// ---------------------------------------------------------------------------
// What the page gets (only what it shows)
// ---------------------------------------------------------------------------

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

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

const asId = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : asText(value);

const asScoreState = (value: unknown): WhoopScoreState =>
  value === 'SCORED' || value === 'PENDING_SCORE' ? value : 'UNSCORABLE';

const records = (body: unknown): JsonRecord[] => {
  const list = asRecord(body)?.records;
  return Array.isArray(list) ? list.map(asRecord).filter((r): r is JsonRecord => r !== null) : [];
};

/** Joins WHOOP cycles with their recovery and main sleep (naps left out), newest first. */
export const buildWhoopDays = (cyclesBody: unknown, recoveryBody: unknown, sleepBody: unknown): WhoopDay[] => {
  const recoveryByCycle = new Map<string, JsonRecord>();
  for (const recovery of records(recoveryBody)) {
    const cycleId = asId(recovery.cycle_id);
    if (cycleId && !recoveryByCycle.has(cycleId)) recoveryByCycle.set(cycleId, recovery);
  }
  const sleepByCycle = new Map<string, JsonRecord>();
  for (const sleep of records(sleepBody)) {
    const cycleId = asId(sleep.cycle_id);
    if (!cycleId || sleep.nap === true || sleepByCycle.has(cycleId)) continue;
    sleepByCycle.set(cycleId, sleep);
  }

  const days: WhoopDay[] = [];
  for (const cycle of records(cyclesBody)) {
    const cycleId = asId(cycle.id);
    const start = asText(cycle.start);
    if (!cycleId || !start) continue;
    const scoreState = asScoreState(cycle.score_state);
    const score = scoreState === 'SCORED' ? asRecord(cycle.score) : null;

    const recoveryRow = recoveryByCycle.get(cycleId);
    const recoveryState = asScoreState(recoveryRow?.score_state);
    const recoveryScore = recoveryState === 'SCORED' ? asRecord(recoveryRow?.score) : null;

    const sleepRow = sleepByCycle.get(cycleId);
    const sleepState = asScoreState(sleepRow?.score_state);
    const sleepScore = sleepState === 'SCORED' ? asRecord(sleepRow?.score) : null;
    const stages = asRecord(sleepScore?.stage_summary);
    const stageParts = stages
      ? [stages.total_light_sleep_time_milli, stages.total_slow_wave_sleep_time_milli, stages.total_rem_sleep_time_milli].map(asNumber)
      : [];
    const asleepMs = stageParts.length === 3 && stageParts.every((part) => part !== null)
      ? (stageParts as number[]).reduce((sum, part) => sum + part, 0)
      : null;
    const sleepStart = asText(sleepRow?.start);
    const sleepEnd = asText(sleepRow?.end);

    days.push({
      cycleId,
      start,
      end: asText(cycle.end),
      timezoneOffset: asText(cycle.timezone_offset),
      scoreState,
      strain: asNumber(score?.strain),
      averageHeartRate: asNumber(score?.average_heart_rate),
      maxHeartRate: asNumber(score?.max_heart_rate),
      recovery: recoveryRow
        ? {
            scoreState: recoveryState,
            recoveryScore: asNumber(recoveryScore?.recovery_score),
            restingHeartRate: asNumber(recoveryScore?.resting_heart_rate),
            hrvMs: asNumber(recoveryScore?.hrv_rmssd_milli),
            calibrating: recoveryScore?.user_calibrating === true,
          }
        : null,
      sleep: sleepRow && sleepStart && sleepEnd
        ? {
            scoreState: sleepState,
            start: sleepStart,
            end: sleepEnd,
            performancePercent: asNumber(sleepScore?.sleep_performance_percentage),
            asleepMs,
          }
        : null,
    });
  }
  return days.sort((a, b) => b.start.localeCompare(a.start));
};

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export interface RpcResult {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

export interface WhoopHandlerDeps {
  config: WhoopConfig | null;
  /** The verified caller's user id for this Authorization header, or null. */
  getUserId: (authHeader: string) => Promise<string | null>;
  /** Service-role database call. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  randomState: () => string;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  log?: (message: string, detail?: unknown) => void;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export type WhoopErrorCode =
  | 'method_not_allowed'
  | 'invalid_body'
  | 'invalid_action'
  | 'unauthorized'
  | 'not_configured'
  | 'not_available'
  | 'invalid_state'
  | 'invalid_code'
  | 'consent_required'
  | 'not_connected'
  | 'reconnect_needed'
  | 'busy'
  | 'whoop_unreachable'
  | 'server_error';

const fail = (code: WhoopErrorCode, status: number) => json({ success: false, code }, status);

class WhoopFlowError extends Error {
  constructor(readonly code: WhoopErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
  }
}

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
}

const REFRESH_MARGIN_MS = 60_000;

/**
 * QA-597: what may go into a log line about an error. Our own flow errors carry our own words
 * (status codes, step names); anything else gives only its kind, because its message can quote
 * WHOOP's reply (a JSON parse error shows part of the body) and WHOOP values or tokens must never
 * reach the logs.
 */
const logSafeDetail = (error: unknown): string =>
  error instanceof WhoopFlowError ? error.message : error instanceof Error ? error.name : typeof error;

export const createWhoopHandler = (deps: WhoopHandlerDeps) => {
  const now = deps.now ?? (() => Date.now());
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = deps.log ?? ((message: string, detail?: unknown) => console.error(message, detail));

  const featureEnabled = async (): Promise<boolean> => {
    const { data, error } = await deps.rpc('whoop_feature_enabled', {});
    if (error) throw new WhoopFlowError('server_error', 500, `whoop_feature_enabled: ${error.message ?? ''}`);
    return data === true;
  };

  const readTokens = async (patientId: string): Promise<StoredTokens | null> => {
    const { data, error } = await deps.rpc('whoop_get_tokens', { p_patient_id: patientId });
    if (error) throw new WhoopFlowError('server_error', 500, `whoop_get_tokens: ${error.message ?? ''}`);
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    const accessToken = asText(row?.access_token);
    const refreshToken = asText(row?.refresh_token);
    const expires = Date.parse(asText(row?.access_expires_at) ?? '');
    if (!accessToken || !refreshToken || Number.isNaN(expires)) return null;
    return { accessToken, refreshToken, accessExpiresAt: expires };
  };

  const postToken = async (config: WhoopConfig, form: Record<string, string>) => {
    let response: Response;
    try {
      response = await deps.fetch(`${config.apiBase}/oauth/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ ...form, client_id: config.clientId, client_secret: config.clientSecret }).toString(),
      });
    } catch (error) {
      throw new WhoopFlowError('whoop_unreachable', 502, `token request failed: ${String(error)}`);
    }
    if (response.status === 400 || response.status === 401) {
      throw new WhoopFlowError('reconnect_needed', 409, `token request refused (${response.status})`);
    }
    if (!response.ok) {
      throw new WhoopFlowError('whoop_unreachable', 502, `token request status ${response.status}`);
    }
    const body = asRecord(await response.json().catch(() => null));
    const accessToken = asText(body?.access_token);
    const refreshToken = asText(body?.refresh_token);
    const expiresIn = asNumber(body?.expires_in);
    if (!accessToken || !refreshToken || !expiresIn || expiresIn <= 0) {
      throw new WhoopFlowError('whoop_unreachable', 502, 'token response incomplete (no refresh token?)');
    }
    return { accessToken, refreshToken, expiresIn: Math.floor(expiresIn), scope: asText(body?.scope) };
  };

  const saveTokens = async (
    patientId: string,
    tokens: { accessToken: string; refreshToken: string; expiresIn: number; scope: string | null },
    whoopUserId: string | null = null,
  ) => {
    const { error } = await deps.rpc('whoop_save_tokens', {
      p_patient_id: patientId,
      p_access_token: tokens.accessToken,
      p_refresh_token: tokens.refreshToken,
      p_expires_in_seconds: tokens.expiresIn,
      p_scopes: tokens.scope,
      p_whoop_user_id: whoopUserId,
    });
    if (error) {
      if (error.code === '42501') throw new WhoopFlowError('not_available', 403, 'save refused: not an active patient');
      throw new WhoopFlowError('server_error', 500, `whoop_save_tokens: ${error.message ?? ''}`);
    }
  };

  /** A usable access token: refreshes when expired (or when force is set), one request at a time. */
  const accessTokenFor = async (config: WhoopConfig, patientId: string, force = false): Promise<string> => {
    const tokens = await readTokens(patientId);
    if (!tokens) throw new WhoopFlowError('not_connected', 404);
    if (!force && tokens.accessExpiresAt - REFRESH_MARGIN_MS > now()) return tokens.accessToken;

    const { data: claimed, error } = await deps.rpc('whoop_claim_refresh', { p_patient_id: patientId, p_seconds: 30 });
    if (error) throw new WhoopFlowError('server_error', 500, `whoop_claim_refresh: ${error.message ?? ''}`);
    if (claimed !== true) {
      // Another request is refreshing: wait for its new token (up to ~5 s).
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await wait(500);
        const latest = await readTokens(patientId);
        if (!latest) throw new WhoopFlowError('not_connected', 404);
        if (latest.accessToken !== tokens.accessToken) return latest.accessToken;
      }
      throw new WhoopFlowError('busy', 503, 'refresh still running elsewhere');
    }

    // Another request may have finished its refresh between our read and our claim. Its refresh token
    // replaced the one we read, which is now spent: read again and use what is stored now.
    const current = await readTokens(patientId);
    if (!current) throw new WhoopFlowError('not_connected', 404);
    if (current.accessToken !== tokens.accessToken) return current.accessToken;

    const refreshed = await postToken(config, {
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
      scope: 'offline',
    });
    await saveTokens(patientId, refreshed);
    return refreshed.accessToken;
  };

  const whoopGet = async (config: WhoopConfig, accessToken: string, path: string, query: Record<string, string>) => {
    const url = new URL(`${config.apiBase}/developer${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    let response: Response;
    try {
      response = await deps.fetch(url.toString(), {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      });
    } catch (error) {
      throw new WhoopFlowError('whoop_unreachable', 502, `GET ${path} failed: ${String(error)}`);
    }
    if (response.status === 401) throw new WhoopFlowError('reconnect_needed', 409, `GET ${path} 401`);
    if (!response.ok) throw new WhoopFlowError('whoop_unreachable', 502, `GET ${path} status ${response.status}`);
    return response.json().catch(() => null);
  };

  const readDays = async (config: WhoopConfig, patientId: string): Promise<WhoopDay[]> => {
    const query = {
      start: new Date(now() - WHOOP_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      limit: '25',
    };
    const load = (token: string) =>
      Promise.all([
        whoopGet(config, token, '/v2/cycle', query),
        whoopGet(config, token, '/v2/recovery', query),
        whoopGet(config, token, '/v2/activity/sleep', query),
      ]);

    let token = await accessTokenFor(config, patientId);
    try {
      const [cycles, recovery, sleep] = await load(token);
      return buildWhoopDays(cycles, recovery, sleep);
    } catch (error) {
      // An access token WHOOP no longer accepts: refresh once and try again.
      if (!(error instanceof WhoopFlowError) || error.code !== 'reconnect_needed') throw error;
      token = await accessTokenFor(config, patientId, true);
      const [cycles, recovery, sleep] = await load(token);
      return buildWhoopDays(cycles, recovery, sleep);
    }
  };

  const revokeAtWhoop = async (config: WhoopConfig, patientId: string): Promise<boolean> => {
    let token: string;
    try {
      token = await accessTokenFor(config, patientId);
    } catch (error) {
      // Not connected, or no usable token: nothing to revoke, but the connection is still deleted.
      if (!(error instanceof WhoopFlowError && error.code === 'not_connected')) {
        log('whoop: no usable token to revoke', logSafeDetail(error));
      }
      return false;
    }
    try {
      const response = await deps.fetch(`${config.apiBase}/developer/v2/user/access`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.ok) return true;
      log('whoop: revoke refused', response.status);
      return false;
    } catch (error) {
      log('whoop: revoke failed', logSafeDetail(error));
      return false;
    }
  };

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return fail('method_not_allowed', 405);

    let body: JsonRecord;
    try {
      body = asRecord(await req.json()) ?? {};
    } catch {
      return fail('invalid_body', 400);
    }
    const action = body.action;
    if (action !== 'start' && action !== 'complete' && action !== 'data' && action !== 'disconnect') {
      return fail('invalid_action', 400);
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const signedInId = authHeader.startsWith('Bearer ') ? await deps.getUserId(authHeader).catch(() => null) : null;
    // QA-647: every action needs a sign-in, 'complete' too. Before, 'complete' trusted the state alone
    // (QA-591), so a patient could send their WHOOP link to someone signed out of CeenAiX and receive
    // that person's WHOOP data. Signed out, /whoop/callback hands code and state to the signed-in app.
    if (!signedInId) return fail('unauthorized', 401);
    const patientId = signedInId;

    const config = deps.config;

    try {
      if (action === 'disconnect') {
        // Revoke needs the WHOOP keys; without them the connection is still deleted here.
        const revoked = config ? await revokeAtWhoop(config, patientId) : false;
        const { data, error } = await deps.rpc('whoop_delete_connection', { p_patient_id: patientId, p_revoked: revoked });
        if (error) throw new WhoopFlowError('server_error', 500, `whoop_delete_connection: ${error.message ?? ''}`);
        return json({ success: true, disconnected: data === true, revoked });
      }

      if (!config) return fail('not_configured', 503);

      if (action === 'start') {
        // QA-597: no WHOOP sign-in without the patient's consent to the current text.
        const consent = asRecord(body.consent);
        const consentLanguage = consent?.language;
        if (
          consent?.version !== WHOOP_CONSENT_VERSION ||
          typeof consentLanguage !== 'string' ||
          !(WHOOP_CONSENT_LANGUAGES as readonly string[]).includes(consentLanguage)
        ) {
          return fail('consent_required', 400);
        }
        const state = deps.randomState();
        const { error } = await deps.rpc('whoop_begin_connect_with_consent', {
          p_patient_id: patientId,
          p_state: state,
          p_return_path: typeof body.returnPath === 'string' ? body.returnPath : null,
          p_consent_version: WHOOP_CONSENT_VERSION,
          p_consent_language: consentLanguage,
        });
        if (error) {
          if (error.code === 'P0001' || error.code === '42501') return fail('not_available', 403);
          throw new WhoopFlowError('server_error', 500, `whoop_begin_connect_with_consent: ${error.message ?? ''}`);
        }
        return json({ success: true, url: buildWhoopAuthorizeUrl(config, state) });
      }

      if (action === 'complete') {
        const state = typeof body.state === 'string' ? body.state : '';
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        if (!state || state.length > 200) return fail('invalid_state', 400);
        if (!code || code.length > 2048) return fail('invalid_code', 400);
        // The flag may have been turned off after 'start': then nothing new is connected.
        if (!(await featureEnabled())) return fail('not_available', 403);

        const { data, error } = await deps.rpc('whoop_consume_state', { p_state: state });
        if (error) throw new WhoopFlowError('server_error', 500, `whoop_consume_state: ${error.message ?? ''}`);
        const row = asRecord(Array.isArray(data) ? data[0] : data);
        const statePatientId = asText(row?.patient_id);
        // The state must exist, be fresh and belong to the signed-in patient. It is used up either way,
        // so a link sent to someone else cannot be tried again.
        if (!row || !statePatientId || statePatientId !== patientId) return fail('invalid_state', 400);

        const tokens = await postToken(config, {
          grant_type: 'authorization_code',
          code,
          redirect_uri: config.redirectUri,
        });
        await saveTokens(patientId, tokens);
        return json({ success: true, returnPath: asText(row.return_path) ?? '/patient/settings' });
      }

      // action === 'data'
      if (!(await featureEnabled())) return fail('not_available', 403);
      const days = await readDays(config, patientId);
      return json({ success: true, days });
    } catch (error) {
      if (error instanceof WhoopFlowError) {
        if (error.status >= 500 || error.code === 'reconnect_needed') log(`whoop ${String(action)}: ${error.message}`);
        return fail(error.code, error.status);
      }
      log(`whoop ${String(action)}: unexpected error`, logSafeDetail(error));
      return fail('server_error', 500);
    }
  };
};
