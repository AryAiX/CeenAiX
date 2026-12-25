// What the platform monitor checks and how (QA-628). No Deno-only imports so Vitest can test it.
//
// Every check is one small read that touches no patient data and costs nothing: a health address, a
// list call or a login-token call. A result has only a status, a response time and a reason code;
// addresses, keys and error texts are never saved.
import { readChatModelConfig, type EnvReader } from './ai-provider.ts';
import { readSpeechConfig } from './speech-to-text.ts';

export type CheckStatus = 'healthy' | 'degraded' | 'down' | 'unknown';
export type CheckReason =
  | 'slow'
  | 'timeout'
  | 'unreachable'
  | 'http_error'
  | 'key_refused'
  | 'bad_settings'
  | 'not_configured';

export interface CheckResult {
  service_key: string;
  status: CheckStatus;
  latency_ms: number | null;
  reason_code: CheckReason | null;
}

/** An answer slower than this counts as "Slow". */
export const SLOW_MS = 3_000;
/** No answer after this counts as down. */
export const TIMEOUT_MS = 8_000;
/** A failed check is tried once more after this, so one lost packet is not shown as "Down". */
export const RETRY_DELAY_MS = 1_000;

interface HttpProbe {
  kind: 'http';
  url: string;
  init?: RequestInit;
  /** 'ok': only a 2xx answer is good. 'reachable': any answer below 500 except 406 is good. */
  expect: 'ok' | 'reachable';
}
interface SocketProbe {
  kind: 'socket';
  url: string;
}
export type Probe = HttpProbe | SocketProbe | { kind: 'skip'; reason: 'not_configured' | 'bad_settings' };

const clean = (value: string | undefined) => value?.trim().replace(/\/+$/, '') ?? '';
const notConfigured: Probe = { kind: 'skip', reason: 'not_configured' };

const aiProbe = (env: EnvReader): Probe => {
  try {
    const config = readChatModelConfig(env);
    if (!config) return notConfigured;
    return { kind: 'http', url: `${config.baseUrl}/models`, init: { headers: config.headers }, expect: 'ok' };
  } catch {
    // readChatModelConfig refuses a wrong AZURE_OPENAI_REASONING_EFFORT; the AI functions fail too.
    return { kind: 'skip', reason: 'bad_settings' };
  }
};

const speechProbe = (env: EnvReader): Probe => {
  const config = readSpeechConfig(env);
  if (!config) return notConfigured;
  if (config.provider === 'openai') {
    return {
      kind: 'http',
      url: 'https://api.openai.com/v1/models',
      init: { headers: { Authorization: `Bearer ${config.apiKey}` } },
      expect: 'ok',
    };
  }
  return {
    kind: 'http',
    url: `${config.batchBaseUrl}/sts/v1.0/issueToken`,
    init: { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': config.apiKey }, body: '' },
    expect: 'ok',
  };
};

/** One probe per service in public.platform_monitored_services. */
export const buildProbes = (env: EnvReader): Record<string, Probe> => {
  const api = clean(env('SUPABASE_URL'));
  const anonKey = env('SUPABASE_ANON_KEY')?.trim() ?? '';
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const site = clean(env('SITE_URL'));
  const livekit = clean(env('LIVEKIT_URL')).replace(/^ws/i, 'http');
  const nabidh = clean(env('NABIDH_BASE_URL'));
  const asService = { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } };

  return {
    web_app: site ? { kind: 'http', url: site, expect: 'ok' } : notConfigured,
    database: {
      kind: 'http',
      url: `${api}/rest/v1/platform_monitored_services?select=service_key&limit=1`,
      init: asService,
      expect: 'ok',
    },
    sign_in: { kind: 'http', url: `${api}/auth/v1/health`, init: { headers: { apikey: anonKey } }, expect: 'ok' },
    file_storage: { kind: 'http', url: `${api}/storage/v1/bucket`, init: asService, expect: 'ok' },
    live_updates: {
      kind: 'socket',
      url: `${api.replace(/^http/i, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`,
    },
    ai_assistant: aiProbe(env),
    ai_speech: speechProbe(env),
    // LiveKit answers "OK" on "/", and 406 when it is running but not ready.
    video_visits: livekit ? { kind: 'http', url: `${livekit}/`, expect: 'reachable' } : notConfigured,
    // Only that the NABIDH server answers: /metadata may need a clinic's own login.
    nabidh: nabidh ? { kind: 'http', url: `${nabidh}/metadata`, expect: 'reachable' } : notConfigured,
  };
};

export interface MonitorDeps {
  fetchImpl: typeof fetch;
  openSocket: (url: string) => WebSocket;
  now: () => number;
  wait: (ms: number) => Promise<void>;
}

type Failure = Exclude<CheckReason, 'slow' | 'not_configured' | 'bad_settings'>;

const tryHttp = async (probe: HttpProbe, deps: MonitorDeps): Promise<Failure | null> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await deps.fetchImpl(probe.url, { ...probe.init, signal: controller.signal });
    await response.body?.cancel();
    if (response.ok) return null;
    if (probe.expect === 'reachable') return response.status < 500 && response.status !== 406 ? null : 'http_error';
    return response.status === 401 || response.status === 403 ? 'key_refused' : 'http_error';
  } catch {
    return controller.signal.aborted ? 'timeout' : 'unreachable';
  } finally {
    clearTimeout(timer);
  }
};

const trySocket = (probe: SocketProbe, deps: MonitorDeps): Promise<Failure | null> =>
  new Promise((resolve) => {
    let socket: WebSocket | null = null;
    let done = false;
    const finish = (result: Failure | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        // Already closed.
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish('timeout'), TIMEOUT_MS);
    try {
      socket = deps.openSocket(probe.url);
      socket.onopen = () => finish(null);
      socket.onerror = () => finish('unreachable');
      socket.onclose = () => finish('unreachable');
    } catch {
      finish('unreachable');
    }
  });

export const runProbe = async (serviceKey: string, probe: Probe, deps: MonitorDeps): Promise<CheckResult> => {
  if (probe.kind === 'skip') {
    return {
      service_key: serviceKey,
      // Wrong settings break the feature; a service that is not set up is simply not checked.
      status: probe.reason === 'bad_settings' ? 'down' : 'unknown',
      latency_ms: null,
      reason_code: probe.reason,
    };
  }

  let failure: Failure | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (attempt > 1) await deps.wait(RETRY_DELAY_MS);
    const startedAt = deps.now();
    failure = probe.kind === 'http' ? await tryHttp(probe, deps) : await trySocket(probe, deps);
    if (!failure) {
      const latency = Math.max(0, Math.round(deps.now() - startedAt));
      const slow = latency > SLOW_MS;
      return {
        service_key: serviceKey,
        status: slow ? 'degraded' : 'healthy',
        latency_ms: latency,
        reason_code: slow ? 'slow' : null,
      };
    }
  }
  return { service_key: serviceKey, status: 'down', latency_ms: null, reason_code: failure };
};

export const runAllProbes = (env: EnvReader, deps: MonitorDeps): Promise<CheckResult[]> =>
  Promise.all(Object.entries(buildProbes(env)).map(([key, probe]) => runProbe(key, probe, deps)));
