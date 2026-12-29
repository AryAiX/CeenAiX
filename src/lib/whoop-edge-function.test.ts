import { describe, expect, it, vi } from 'vitest';
import {
  buildWhoopAuthorizeUrl,
  buildWhoopDays,
  createWhoopHandler,
  readWhoopConfig,
  WHOOP_CONSENT_VERSION,
  type RpcResult,
  type WhoopConfig,
} from '../../supabase/functions/_shared/whoop.ts';

// QA-590: the `whoop` Edge Function (logic in supabase/functions/_shared/whoop.ts). This test lives
// under src/ so CI's `vitest run src` runs it.

const PATIENT = 'e1000000-0000-0000-0000-000000000001';
const OTHER = 'e1000000-0000-0000-0000-000000000002';
const NOW = Date.parse('2026-12-21T08:00:00.000Z');
/** QA-597: what the page sends when the patient ticks "I agree". */
const CONSENT = { version: WHOOP_CONSENT_VERSION, language: 'en' };

const config: WhoopConfig = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  redirectUri: 'https://app.example/patient/whoop/callback',
  apiBase: 'https://whoop.test',
};

interface Stored {
  access: string;
  refresh: string;
  expiresAt: number;
}

const createFakeDb = (opts: { flag?: boolean; tokens?: Stored | null; claimWins?: boolean } = {}) => {
  const state = {
    flag: opts.flag ?? true,
    tokens: opts.tokens ?? null,
    claimWins: opts.claimWins ?? true,
    states: new Map<string, { patientId: string; returnPath: string }>(),
    consents: [] as Array<{ patientId: string; version: string; language: string }>,
    calls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    onClaimLost: null as null | (() => void),
    /** Runs just before a claim succeeds, like another request finishing its refresh in between. */
    onClaimWon: null as null | (() => void),
    /** Makes the next database call throw, like an unexpected library error. */
    onUnexpected: null as null | (() => void),
  };
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<RpcResult> => {
    state.calls.push({ fn, args });
    state.onUnexpected?.();
    switch (fn) {
      case 'whoop_feature_enabled':
        return { data: state.flag, error: null };
      case 'whoop_begin_connect_with_consent':
        if (!state.flag) return { data: null, error: { code: 'P0001', message: 'WHOOP is not available.' } };
        state.consents.push({
          patientId: String(args.p_patient_id),
          version: String(args.p_consent_version),
          language: String(args.p_consent_language),
        });
        state.states.set(String(args.p_state), {
          patientId: String(args.p_patient_id),
          returnPath: (args.p_return_path as string) ?? '/patient/settings',
        });
        return { data: null, error: null };
      case 'whoop_consume_state': {
        const row = state.states.get(String(args.p_state));
        state.states.delete(String(args.p_state));
        return { data: row ? [{ patient_id: row.patientId, return_path: row.returnPath }] : [], error: null };
      }
      case 'whoop_save_tokens':
        state.tokens = {
          access: String(args.p_access_token),
          refresh: String(args.p_refresh_token),
          expiresAt: NOW + Number(args.p_expires_in_seconds) * 1000,
        };
        return { data: null, error: null };
      case 'whoop_get_tokens':
        return {
          data: state.tokens && args.p_patient_id === PATIENT
            ? [{
                access_token: state.tokens.access,
                refresh_token: state.tokens.refresh,
                access_expires_at: new Date(state.tokens.expiresAt).toISOString(),
              }]
            : [],
          error: null,
        };
      case 'whoop_claim_refresh':
        if (state.claimWins) state.onClaimWon?.();
        else state.onClaimLost?.();
        return { data: state.claimWins, error: null };
      case 'whoop_delete_connection': {
        const had = state.tokens !== null;
        state.tokens = null;
        return { data: had, error: null };
      }
      default:
        return { data: null, error: { message: `unexpected rpc ${fn}` } };
    }
  };
  return { state, rpc };
};

const cyclesBody = {
  records: [
    {
      id: 1001,
      start: '2026-12-20T22:00:00.000Z',
      end: null,
      timezone_offset: '+04:00',
      score_state: 'PENDING_SCORE',
      score: { strain: 99 },
    },
    {
      id: 1000,
      start: '2026-12-19T22:00:00.000Z',
      end: '2026-12-20T22:00:00.000Z',
      timezone_offset: '+04:00',
      score_state: 'SCORED',
      score: { strain: 12.5, kilojoule: 9000, average_heart_rate: 68, max_heart_rate: 151 },
    },
  ],
};
const recoveryBody = {
  records: [
    {
      cycle_id: 1000,
      sleep_id: 'sleep-main',
      score_state: 'SCORED',
      score: { user_calibrating: false, recovery_score: 67, resting_heart_rate: 54, hrv_rmssd_milli: 61.2, spo2_percentage: 97 },
    },
  ],
};
const sleepBody = {
  records: [
    {
      id: 'sleep-nap',
      cycle_id: 1000,
      nap: true,
      start: '2026-12-20T12:00:00.000Z',
      end: '2026-12-20T12:30:00.000Z',
      score_state: 'SCORED',
      score: { sleep_performance_percentage: 10, stage_summary: {} },
    },
    {
      id: 'sleep-main',
      cycle_id: 1000,
      nap: false,
      start: '2026-12-19T19:00:00.000Z',
      end: '2026-12-20T03:00:00.000Z',
      score_state: 'SCORED',
      score: {
        sleep_performance_percentage: 88,
        respiratory_rate: 15.1,
        stage_summary: {
          total_in_bed_time_milli: 28_800_000,
          total_awake_time_milli: 1_800_000,
          total_light_sleep_time_milli: 13_000_000,
          total_slow_wave_sleep_time_milli: 6_000_000,
          total_rem_sleep_time_milli: 7_000_000,
        },
      },
    },
  ],
};

const lastCall = <T,>(list: T[]): T | undefined => list[list.length - 1];

type Route = (url: URL, init: RequestInit) => Response | Promise<Response>;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const createFakeWhoop = (overrides: Partial<Record<string, Route>> = {}) => {
  const calls: Array<{ method: string; url: URL; init: RequestInit }> = [];
  const routes: Record<string, Route> = {
    'POST /oauth/oauth2/token': () =>
      jsonResponse({ access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600, scope: 'offline read:recovery' }),
    'GET /developer/v2/cycle': () => jsonResponse(cyclesBody),
    'GET /developer/v2/recovery': () => jsonResponse(recoveryBody),
    'GET /developer/v2/activity/sleep': () => jsonResponse(sleepBody),
    'DELETE /developer/v2/user/access': () => new Response(null, { status: 204 }),
    ...overrides,
  } as Record<string, Route>;
  const fetchFn = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    calls.push({ method, url, init });
    const route = routes[`${method} ${url.pathname}`];
    if (!route) throw new Error(`unexpected ${method} ${url.pathname}`);
    return route(url, init);
  });
  return { calls, fetchFn };
};

const setup = (
  opts: {
    db?: Parameters<typeof createFakeDb>[0];
    whoop?: Partial<Record<string, Route>>;
    config?: WhoopConfig | null;
    userId?: string | null;
  } = {},
) => {
  const db = createFakeDb(opts.db);
  const whoop = createFakeWhoop(opts.whoop);
  const log = vi.fn();
  const handler = createWhoopHandler({
    config: opts.config === undefined ? config : opts.config,
    getUserId: async (header) => {
      if (header === 'Bearer patient-jwt') return opts.userId === undefined ? PATIENT : opts.userId;
      return header === 'Bearer other-patient-jwt' ? OTHER : null;
    },
    rpc: db.rpc,
    fetch: whoop.fetchFn,
    randomState: () => 'random-state-0123456789',
    now: () => NOW,
    wait: async () => undefined,
    log,
  });
  const call = async (body: unknown, init: { method?: string; auth?: string | null } = {}) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    const auth = init.auth === undefined ? 'Bearer patient-jwt' : init.auth;
    if (auth) headers.set('Authorization', auth);
    const method = init.method ?? 'POST';
    const response = await handler(
      new Request('https://functions.test/whoop', {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body) : undefined,
      }),
    );
    const text = await response.text();
    return { response, text, body: text && text !== 'ok' ? JSON.parse(text) : null };
  };
  return { db, whoop, log, call };
};

const validTokens = (): Stored => ({ access: 'access-old', refresh: 'refresh-old', expiresAt: NOW + 30 * 60 * 1000 });
const expiredTokens = (): Stored => ({ access: 'access-old', refresh: 'refresh-old', expiresAt: NOW - 1000 });

describe('WHOOP config', () => {
  it('is not configured until client id, secret and redirect URL are set', () => {
    expect(readWhoopConfig(() => undefined)).toBeNull();
    expect(readWhoopConfig((name) => (name === 'WHOOP_CLIENT_ID' ? 'id' : undefined))).toBeNull();
    const env: Record<string, string> = {
      WHOOP_CLIENT_ID: ' id ',
      WHOOP_CLIENT_SECRET: 'secret',
      WHOOP_REDIRECT_URI: 'https://app.example/patient/whoop/callback',
    };
    expect(readWhoopConfig((name) => env[name])).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      redirectUri: 'https://app.example/patient/whoop/callback',
      apiBase: 'https://api.prod.whoop.com',
    });
  });

  it('asks WHOOP only for recovery, cycles, sleep and offline access', () => {
    const url = new URL(buildWhoopAuthorizeUrl(config, 'state-12345678'));
    expect(url.origin + url.pathname).toBe('https://whoop.test/oauth/oauth2/auth');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
    expect(url.searchParams.get('state')).toBe('state-12345678');
    expect(url.searchParams.get('scope')?.split(' ').sort()).toEqual(['offline', 'read:cycles', 'read:recovery', 'read:sleep']);
    expect(url.searchParams.has('client_secret')).toBe(false);
  });
});

describe('WHOOP Edge Function: requests', () => {
  it('answers CORS preflight and refuses other methods', async () => {
    const { call } = setup();
    expect((await call(null, { method: 'OPTIONS' })).response.status).toBe(200);
    expect((await call(null, { method: 'GET' })).body).toMatchObject({ code: 'method_not_allowed' });
  });

  it('needs a signed-in user and a known action', async () => {
    const { call, db } = setup();
    expect((await call({ action: 'data' }, { auth: null })).body).toMatchObject({ code: 'unauthorized' });
    expect((await call({ action: 'data' }, { auth: 'Bearer someone-else' })).response.status).toBe(401);
    expect((await call({ action: 'export' })).body).toMatchObject({ code: 'invalid_action' });
    expect(db.state.calls).toEqual([]);
  });
});

describe('WHOOP Edge Function: connect', () => {
  it('start stores a state for the signed-in patient (never a patient id from the body) and returns the WHOOP URL', async () => {
    const { call, db } = setup();
    const { body, response } = await call({ action: 'start', returnPath: '/patient/records', patientId: OTHER, consent: CONSENT });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(db.state.calls).toEqual([
      {
        fn: 'whoop_begin_connect_with_consent',
        args: {
          p_patient_id: PATIENT,
          p_state: 'random-state-0123456789',
          p_return_path: '/patient/records',
          p_consent_version: WHOOP_CONSENT_VERSION,
          p_consent_language: 'en',
        },
      },
    ]);
    const url = new URL(body.url);
    expect(url.searchParams.get('state')).toBe('random-state-0123456789');
  });

  it('start records the consent (patient, language, text version) in the same database call (QA-597)', async () => {
    const { call, db } = setup();
    await call({ action: 'start', returnPath: '/patient/records', consent: { version: WHOOP_CONSENT_VERSION, language: 'ar' } });
    expect(db.state.consents).toEqual([{ patientId: PATIENT, version: WHOOP_CONSENT_VERSION, language: 'ar' }]);
    expect(db.state.calls.map((c) => c.fn)).toEqual(['whoop_begin_connect_with_consent']);
  });

  it('start without consent to the current text sends nobody to WHOOP and records nothing (QA-597)', async () => {
    const { call, db } = setup();
    for (const consent of [
      undefined,
      null,
      'yes',
      {},
      { version: WHOOP_CONSENT_VERSION },
      { version: 'whoop-consent-draft', language: 'en' },
      { version: WHOOP_CONSENT_VERSION, language: 'fr' },
      { version: WHOOP_CONSENT_VERSION, language: 7 },
    ]) {
      const { body, response } = await call({ action: 'start', returnPath: '/patient/records', consent });
      expect(response.status).toBe(400);
      expect(body).toEqual({ success: false, code: 'consent_required' });
    }
    expect(db.state.calls).toEqual([]);
    expect(db.state.consents).toEqual([]);
  });

  it('start is refused when the feature is off or the account is not a patient', async () => {
    const { call } = setup({ db: { flag: false } });
    const { body, response } = await call({ action: 'start', consent: CONSENT });
    expect(response.status).toBe(403);
    expect(body).toEqual({ success: false, code: 'not_available' });
  });

  it('says not configured (and calls nothing) until the WHOOP keys are set', async () => {
    const { call, db, whoop } = setup({ config: null });
    for (const action of ['start', 'complete', 'data']) {
      expect((await call({ action, code: 'c', state: 's' })).body).toMatchObject({ code: 'not_configured' });
    }
    expect(db.state.calls).toEqual([]);
    expect(whoop.calls).toEqual([]);
  });

  it('complete swaps the code for tokens, saves them for this patient and returns only the return path', async () => {
    const { call, db, whoop } = setup();
    await call({ action: 'start', returnPath: '/patient/records', consent: CONSENT });
    const { body, text } = await call({ action: 'complete', code: ' the-code ', state: 'random-state-0123456789' });

    expect(body).toEqual({ success: true, returnPath: '/patient/records' });
    expect(text).not.toMatch(/access-new|refresh-new|client-secret/);

    expect(whoop.calls).toHaveLength(1);
    const form = new URLSearchParams(String(whoop.calls[0].init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: config.redirectUri,
      client_id: 'client-id',
      client_secret: 'client-secret',
    });
    expect(db.state.calls.find((c) => c.fn === 'whoop_save_tokens')?.args).toMatchObject({
      p_patient_id: PATIENT,
      p_access_token: 'access-new',
      p_refresh_token: 'refresh-new',
      p_expires_in_seconds: 3600,
    });
  });

  it('complete needs a sign-in (QA-647): signed out it connects nothing, and the state still works in the app', async () => {
    const { call, db, whoop } = setup();
    await call({ action: 'start', returnPath: '/patient/records', consent: CONSENT });
    const signedOut = await call({ action: 'complete', code: 'c', state: 'random-state-0123456789' }, { auth: null });
    expect(signedOut.response.status).toBe(401);
    expect(signedOut.body).toEqual({ success: false, code: 'unauthorized' });
    expect(whoop.calls).toEqual([]);
    expect(db.state.tokens).toBeNull();

    // The callback page hands code and state to the signed-in app, which finishes it.
    const inApp = await call({ action: 'complete', code: 'c', state: 'random-state-0123456789' });
    expect(inApp.body).toEqual({ success: true, returnPath: '/patient/records' });
    expect(db.state.calls.find((c) => c.fn === 'whoop_save_tokens')?.args.p_patient_id).toBe(PATIENT);
  });

  it('a Connect link sent to someone else never puts their WHOOP on the sender\'s account (QA-647)', async () => {
    const { call, db, whoop } = setup();
    await call({ action: 'start', returnPath: '/patient/records', consent: CONSENT });

    // The other person approves on WHOOP while signed out of CeenAiX: refused before anything is used.
    expect((await call({ action: 'complete', code: 'their-code', state: 'random-state-0123456789' }, { auth: null })).response.status).toBe(401);
    // Signed in as themselves (their own app): the state is not theirs, so it is refused and used up.
    expect(
      (await call({ action: 'complete', code: 'their-code', state: 'random-state-0123456789' }, { auth: 'Bearer other-patient-jwt' })).body,
    ).toMatchObject({ code: 'invalid_state' });
    expect((await call({ action: 'complete', code: 'their-code', state: 'random-state-0123456789' })).body).toMatchObject({
      code: 'invalid_state',
    });

    expect(whoop.calls).toEqual([]);
    expect(db.state.calls.filter((c) => c.fn === 'whoop_save_tokens')).toEqual([]);
    expect(db.state.tokens).toBeNull();
  });

  it('every action needs a sign-in, complete included (QA-647)', async () => {
    const { call, db } = setup({ db: { tokens: validTokens() } });
    for (const action of ['start', 'complete', 'data', 'disconnect']) {
      expect((await call({ action, code: 'c', state: 'random-state-0123456789' }, { auth: null })).response.status).toBe(401);
    }
    expect(db.state.calls).toEqual([]);
  });

  it('complete refuses a state that is unknown, used, or started by another patient', async () => {
    const { call, db, whoop } = setup();
    db.state.states.set('state-of-other-patient', { patientId: OTHER, returnPath: '/patient/settings' });

    expect((await call({ action: 'complete', code: 'c', state: 'state-of-other-patient' })).body).toMatchObject({ code: 'invalid_state' });
    expect((await call({ action: 'complete', code: 'c', state: 'never-issued-state' })).body).toMatchObject({ code: 'invalid_state' });
    expect((await call({ action: 'complete', code: '', state: 'x' })).body).toMatchObject({ code: 'invalid_code' });
    expect(whoop.calls).toEqual([]);
    expect(db.state.tokens).toBeNull();
  });

  it('complete is refused when the feature was turned off after start', async () => {
    const { call, db, whoop } = setup();
    await call({ action: 'start', consent: CONSENT });
    db.state.flag = false;
    const { body, response } = await call({ action: 'complete', code: 'c', state: 'random-state-0123456789' });
    expect(response.status).toBe(403);
    expect(body).toEqual({ success: false, code: 'not_available' });
    expect(whoop.calls).toEqual([]);
    expect(db.state.tokens).toBeNull();
  });

  it('complete saves nothing when WHOOP sends no refresh token (offline scope missing)', async () => {
    const { call, db } = setup({
      whoop: { 'POST /oauth/oauth2/token': () => jsonResponse({ access_token: 'a', expires_in: 3600 }) },
    });
    await call({ action: 'start', consent: CONSENT });
    const { body, response } = await call({ action: 'complete', code: 'c', state: 'random-state-0123456789' });
    expect(response.status).toBe(502);
    expect(body).toEqual({ success: false, code: 'whoop_unreachable' });
    expect(db.state.tokens).toBeNull();
  });

  it('complete reports reconnect when WHOOP refuses the code', async () => {
    const { call } = setup({ whoop: { 'POST /oauth/oauth2/token': () => jsonResponse({ error: 'invalid_grant' }, 400) } });
    await call({ action: 'start', consent: CONSENT });
    expect((await call({ action: 'complete', code: 'c', state: 'random-state-0123456789' })).body).toMatchObject({
      code: 'reconnect_needed',
    });
  });
});

describe('WHOOP Edge Function: data', () => {
  it('reads the last 7 days live from WHOOP with the stored token and returns only what the page shows', async () => {
    const { call, whoop } = setup({ db: { tokens: validTokens() } });
    const { body, response, text } = await call({ action: 'data' });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(whoop.calls.map((c) => c.url.pathname).sort()).toEqual([
      '/developer/v2/activity/sleep',
      '/developer/v2/cycle',
      '/developer/v2/recovery',
    ]);
    for (const c of whoop.calls) {
      expect(new Headers(c.init.headers).get('Authorization')).toBe('Bearer access-old');
      expect(c.url.searchParams.get('start')).toBe('2026-12-14T08:00:00.000Z');
    }
    expect(text).not.toMatch(/access-old|refresh-old|kilojoule|spo2|respiratory/);
    expect(body.days).toEqual([
      {
        cycleId: '1001',
        start: '2026-12-20T22:00:00.000Z',
        end: null,
        timezoneOffset: '+04:00',
        scoreState: 'PENDING_SCORE',
        strain: null,
        averageHeartRate: null,
        maxHeartRate: null,
        recovery: null,
        sleep: null,
      },
      {
        cycleId: '1000',
        start: '2026-12-19T22:00:00.000Z',
        end: '2026-12-20T22:00:00.000Z',
        timezoneOffset: '+04:00',
        scoreState: 'SCORED',
        strain: 12.5,
        averageHeartRate: 68,
        maxHeartRate: 151,
        recovery: { scoreState: 'SCORED', recoveryScore: 67, restingHeartRate: 54, hrvMs: 61.2, calibrating: false },
        sleep: {
          scoreState: 'SCORED',
          start: '2026-12-19T19:00:00.000Z',
          end: '2026-12-20T03:00:00.000Z',
          performancePercent: 88,
          asleepMs: 26_000_000,
        },
      },
    ]);
  });

  it('is refused while the feature flag is off, without calling WHOOP', async () => {
    const { call, whoop } = setup({ db: { flag: false, tokens: validTokens() } });
    expect((await call({ action: 'data' })).body).toEqual({ success: false, code: 'not_available' });
    expect(whoop.calls).toEqual([]);
  });

  it('says not connected when the patient has no WHOOP connection', async () => {
    const { call, whoop } = setup();
    const { body, response } = await call({ action: 'data' });
    expect(response.status).toBe(404);
    expect(body.code).toBe('not_connected');
    expect(whoop.calls).toEqual([]);
  });

  it('only ever reads the signed-in patient\'s own tokens', async () => {
    const { call, db } = setup({ db: { tokens: validTokens() }, userId: OTHER });
    expect((await call({ action: 'data', patientId: PATIENT })).body.code).toBe('not_connected');
    expect(db.state.calls.filter((c) => c.fn === 'whoop_get_tokens').map((c) => c.args.p_patient_id)).toEqual([OTHER]);
  });

  it('refreshes an expired token first (one refresh, new tokens saved) and uses the new one', async () => {
    const { call, db, whoop } = setup({ db: { tokens: expiredTokens() } });
    const { response } = await call({ action: 'data' });
    expect(response.status).toBe(200);

    expect(db.state.calls.some((c) => c.fn === 'whoop_claim_refresh' && c.args.p_patient_id === PATIENT)).toBe(true);
    const tokenCalls = whoop.calls.filter((c) => c.url.pathname === '/oauth/oauth2/token');
    expect(tokenCalls).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(String(tokenCalls[0].init.body)))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-old',
      scope: 'offline',
      client_id: 'client-id',
      client_secret: 'client-secret',
    });
    expect(db.state.tokens).toMatchObject({ access: 'access-new', refresh: 'refresh-new' });
    const dataCalls = whoop.calls.filter((c) => c.url.pathname.startsWith('/developer/'));
    expect(dataCalls.every((c) => new Headers(c.init.headers).get('Authorization') === 'Bearer access-new')).toBe(true);
  });

  it('waits for a refresh already running elsewhere instead of using the single-use refresh token twice', async () => {
    const { call, db, whoop } = setup({ db: { tokens: expiredTokens(), claimWins: false } });
    db.state.onClaimLost = () => {
      db.state.tokens = { access: 'access-from-other-request', refresh: 'refresh-x', expiresAt: NOW + 3_600_000 };
    };
    const { response } = await call({ action: 'data' });
    expect(response.status).toBe(200);
    expect(whoop.calls.some((c) => c.url.pathname === '/oauth/oauth2/token')).toBe(false);
    const dataCalls = whoop.calls.filter((c) => c.url.pathname.startsWith('/developer/'));
    expect(dataCalls.every((c) => new Headers(c.init.headers).get('Authorization') === 'Bearer access-from-other-request')).toBe(true);
  });

  it('does not send a spent refresh token when another request refreshed just before the claim', async () => {
    const { call, db, whoop } = setup({ db: { tokens: expiredTokens() } });
    db.state.onClaimWon = () => {
      db.state.tokens = { access: 'access-from-other-request', refresh: 'refresh-x', expiresAt: NOW + 3_600_000 };
    };
    const { response } = await call({ action: 'data' });
    expect(response.status).toBe(200);
    expect(whoop.calls.some((c) => c.url.pathname === '/oauth/oauth2/token')).toBe(false);
    const dataCalls = whoop.calls.filter((c) => c.url.pathname.startsWith('/developer/'));
    expect(dataCalls.every((c) => new Headers(c.init.headers).get('Authorization') === 'Bearer access-from-other-request')).toBe(true);
  });

  it('says busy when the other refresh does not finish', async () => {
    const { call, whoop } = setup({ db: { tokens: expiredTokens(), claimWins: false } });
    const { body, response } = await call({ action: 'data' });
    expect(response.status).toBe(503);
    expect(body.code).toBe('busy');
    expect(whoop.calls).toEqual([]);
  });

  it('refreshes once and retries when WHOOP rejects the access token', async () => {
    let cycleCalls = 0;
    const { call, whoop } = setup({
      db: { tokens: validTokens() },
      whoop: {
        'GET /developer/v2/cycle': () => {
          cycleCalls += 1;
          return cycleCalls === 1 ? jsonResponse({}, 401) : jsonResponse(cyclesBody);
        },
      },
    });
    const { response } = await call({ action: 'data' });
    expect(response.status).toBe(200);
    expect(whoop.calls.filter((c) => c.url.pathname === '/oauth/oauth2/token')).toHaveLength(1);
    expect(cycleCalls).toBe(2);
  });

  it('asks the patient to reconnect when WHOOP refuses the refresh token', async () => {
    const { call, log } = setup({
      db: { tokens: expiredTokens() },
      whoop: { 'POST /oauth/oauth2/token': () => jsonResponse({ error: 'invalid_grant' }, 400) },
    });
    const { body, response } = await call({ action: 'data' });
    expect(response.status).toBe(409);
    expect(body).toEqual({ success: false, code: 'reconnect_needed' });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/refresh-old|access-old|client-secret/);
  });

  it('logs only the kind of an unexpected error, never its message (QA-597)', async () => {
    const { call, log, db } = setup({ db: { tokens: validTokens() } });
    db.state.onUnexpected = () => {
      throw new TypeError('recovery_score 67, resting_heart_rate 54, refresh-old');
    };
    const { body, response } = await call({ action: 'data' });
    expect(response.status).toBe(500);
    expect(body).toEqual({ success: false, code: 'server_error' });
    expect(log).toHaveBeenCalledWith('whoop data: unexpected error', 'TypeError');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/recovery_score|resting_heart_rate|refresh-old/);
  });

  it('shows a plain code (no WHOOP details) when WHOOP is down', async () => {
    const { call } = setup({
      db: { tokens: validTokens() },
      whoop: { 'GET /developer/v2/recovery': () => jsonResponse({ message: 'internal details' }, 500) },
    });
    const { body, text } = await call({ action: 'data' });
    expect(body).toEqual({ success: false, code: 'whoop_unreachable' });
    expect(text).not.toMatch(/internal details/);
  });
});

describe('WHOOP Edge Function: disconnect', () => {
  it('revokes the token at WHOOP, then deletes the connection and records the revoke', async () => {
    const { call, db, whoop } = setup({ db: { tokens: validTokens() } });
    const { body } = await call({ action: 'disconnect' });
    expect(body).toEqual({ success: true, disconnected: true, revoked: true });

    const revoke = whoop.calls.find((c) => c.method === 'DELETE');
    expect(revoke?.url.toString()).toBe('https://whoop.test/developer/v2/user/access');
    expect(new Headers(revoke?.init.headers).get('Authorization')).toBe('Bearer access-old');
    expect(lastCall(db.state.calls)).toEqual({ fn: 'whoop_delete_connection', args: { p_patient_id: PATIENT, p_revoked: true } });
    expect(db.state.tokens).toBeNull();
  });

  it('still deletes the connection when WHOOP cannot revoke, and records that', async () => {
    const { call, db } = setup({
      db: { tokens: validTokens() },
      whoop: { 'DELETE /developer/v2/user/access': () => new Response(null, { status: 500 }) },
    });
    expect((await call({ action: 'disconnect' })).body).toEqual({ success: true, disconnected: true, revoked: false });
    expect(lastCall(db.state.calls)?.args).toEqual({ p_patient_id: PATIENT, p_revoked: false });
    expect(db.state.tokens).toBeNull();
  });

  it('works with the feature flag off and without WHOOP keys', async () => {
    const { call, db, whoop } = setup({ db: { flag: false, tokens: validTokens() }, config: null });
    expect((await call({ action: 'disconnect' })).body).toEqual({ success: true, disconnected: true, revoked: false });
    expect(whoop.calls).toEqual([]);
    expect(db.state.tokens).toBeNull();
    expect(db.state.calls.some((c) => c.fn === 'whoop_feature_enabled')).toBe(false);
  });

  it('says nothing was disconnected when there is no connection (and still asks the database to clean up)', async () => {
    const { call, db, whoop } = setup();
    expect((await call({ action: 'disconnect' })).body).toEqual({ success: true, disconnected: false, revoked: false });
    expect(whoop.calls).toEqual([]);
    expect(lastCall(db.state.calls)).toEqual({ fn: 'whoop_delete_connection', args: { p_patient_id: PATIENT, p_revoked: false } });
  });
});

describe('buildWhoopDays', () => {
  it('ignores malformed records and leaves unscored values empty', () => {
    const days = buildWhoopDays(
      { records: [null, { id: 5 }, { id: 6, start: '2026-12-18T22:00:00Z', score_state: 'UNSCORABLE' }] },
      { records: [{ cycle_id: 6, score_state: 'PENDING_SCORE' }] },
      'not json',
    );
    expect(days).toEqual([
      {
        cycleId: '6',
        start: '2026-12-18T22:00:00Z',
        end: null,
        timezoneOffset: null,
        scoreState: 'UNSCORABLE',
        strain: null,
        averageHeartRate: null,
        maxHeartRate: null,
        recovery: { scoreState: 'PENDING_SCORE', recoveryScore: null, restingHeartRate: null, hrvMs: null, calibrating: false },
        sleep: null,
      },
    ]);
  });
});
