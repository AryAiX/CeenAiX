import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RETRY_DELAY_MS,
  SLOW_MS,
  TIMEOUT_MS,
  buildProbes,
  runAllProbes,
  runProbe,
  type MonitorDeps,
  type Probe,
} from './platform-monitor';

const ENV: Record<string, string> = {
  SUPABASE_URL: 'http://api-gw:8000/',
  SUPABASE_ANON_KEY: 'anon-test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-test',
  SITE_URL: 'https://web.test/',
  AZURE_OPENAI_ENDPOINT: 'https://ai.test/',
  AZURE_OPENAI_API_KEY: 'ai-test-key',
  AZURE_OPENAI_DEPLOYMENT: 'model-test',
  AZURE_SPEECH_KEY: 'speech-test-key',
  AZURE_SPEECH_REGION: 'uaenorth',
  LIVEKIT_URL: 'wss://video.test',
  NABIDH_BASE_URL: 'https://nabidh.test/fhir',
};
const reader = (values: Record<string, string>) => (name: string) => values[name];

class FakeSocket {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  close = vi.fn();
}

/** `answer` runs per call; the clock moves by `took` ms on every request. */
const makeDeps = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>, took = 20) => {
  let clock = 0;
  const sockets: { url: string; socket: FakeSocket }[] = [];
  const deps = {
    fetchImpl: vi.fn(async (url: string, init?: RequestInit) => {
      clock += took;
      return answer(url, init);
    }),
    openSocket: vi.fn((url: string) => {
      const socket = new FakeSocket();
      sockets.push({ url, socket });
      queueMicrotask(() => socket.onopen?.());
      return socket as unknown as WebSocket;
    }),
    now: () => clock,
    wait: vi.fn(async () => undefined),
  };
  return { deps: deps as unknown as MonitorDeps, raw: deps, sockets };
};

const http: Probe = { kind: 'http', url: 'https://x.test', expect: 'ok' };
const reachable: Probe = { kind: 'http', url: 'https://x.test', expect: 'reachable' };

afterEach(() => {
  vi.useRealTimers();
});

describe('Platform monitor checks (QA-628)', () => {
  it('has one check for every service in the migration', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261225000002_platform_health_monitor.sql'),
      'utf8'
    );
    const keys = [...sql.matchAll(/^ {2}\('([a-z_]+)', '[^']+', '(?:core|ai|integration)', \d+\)/gm)].map((m) => m[1]);
    expect(keys).toHaveLength(9);
    expect(Object.keys(buildProbes(reader(ENV))).sort()).toEqual([...keys].sort());
  });

  it('asks the right addresses with the right keys', async () => {
    const { deps, raw, sockets } = makeDeps(() => new Response('ok'));
    const results = await runAllProbes(reader(ENV), deps);

    expect(results).toHaveLength(9);
    expect(results.every((r) => r.status === 'healthy' && r.latency_ms !== null && r.reason_code === null)).toBe(true);
    const calls = Object.fromEntries(raw.fetchImpl.mock.calls.map(([url, init]) => [url, init]));
    expect(Object.keys(calls).sort()).toEqual(
      [
        'https://web.test',
        'http://api-gw:8000/rest/v1/platform_monitored_services?select=service_key&limit=1',
        'http://api-gw:8000/auth/v1/health',
        'http://api-gw:8000/storage/v1/bucket',
        'https://ai.test/openai/v1/models',
        'https://uaenorth.api.cognitive.microsoft.com/sts/v1.0/issueToken',
        'https://video.test/',
        'https://nabidh.test/fhir/metadata',
      ].sort()
    );
    expect(calls['https://ai.test/openai/v1/models']?.headers).toEqual({ 'api-key': 'ai-test-key' });
    expect(calls['http://api-gw:8000/auth/v1/health']?.headers).toEqual({ apikey: 'anon-test' });
    expect(sockets.map((s) => s.url)).toEqual(['ws://api-gw:8000/realtime/v1/websocket?apikey=anon-test&vsn=1.0.0']);
    expect(sockets[0].socket.close).toHaveBeenCalled();
    // The service key never leaves the platform's own API.
    for (const [url, init] of raw.fetchImpl.mock.calls) {
      if (!url.startsWith('http://api-gw:8000/')) expect(JSON.stringify(init ?? {})).not.toContain('service-test');
    }
  });

  it('a service that is not set up is unknown, not down, and nothing is asked', async () => {
    const { deps, raw } = makeDeps(() => new Response('ok'));
    const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = ENV;
    const results = await runAllProbes(reader({ SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY }), deps);

    const unset = results.filter((r) => r.reason_code === 'not_configured');
    expect(unset.map((r) => r.service_key).sort()).toEqual(['ai_assistant', 'ai_speech', 'nabidh', 'video_visits', 'web_app']);
    expect(unset.every((r) => r.status === 'unknown' && r.latency_ms === null)).toBe(true);
    expect(raw.fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('wrong AI settings are down with their own reason', async () => {
    const { deps } = makeDeps(() => new Response('ok'));
    const probe = buildProbes(reader({ ...ENV, AZURE_OPENAI_REASONING_EFFORT: 'huge' })).ai_assistant;
    expect(await runProbe('ai_assistant', probe, deps)).toMatchObject({ status: 'down', reason_code: 'bad_settings' });
  });

  it('a slow answer is slow, not down', async () => {
    const { deps } = makeDeps(() => new Response('ok'), SLOW_MS + 1);
    expect(await runProbe('web_app', http, deps)).toEqual({
      service_key: 'web_app',
      status: 'degraded',
      latency_ms: SLOW_MS + 1,
      reason_code: 'slow',
    });
  });

  it('tries a failed check once more before calling it down', async () => {
    const answers = [new Response('no', { status: 503 }), new Response('ok')];
    const once = makeDeps(() => answers.shift() as Response);
    expect(await runProbe('web_app', http, once.deps)).toMatchObject({ status: 'healthy', latency_ms: 20 });
    expect(once.raw.wait).toHaveBeenCalledWith(RETRY_DELAY_MS);

    const always = makeDeps(() => new Response('no', { status: 503 }));
    expect(await runProbe('web_app', http, always.deps)).toEqual({
      service_key: 'web_app',
      status: 'down',
      latency_ms: null,
      reason_code: 'http_error',
    });
    expect(always.raw.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('names why a check failed', async () => {
    const refused = makeDeps(() => new Response('no', { status: 401 }));
    expect((await runProbe('ai_assistant', http, refused.deps)).reason_code).toBe('key_refused');

    const offline = makeDeps(() => {
      throw new TypeError('connect failed https://secret.test?key=abc');
    });
    const result = await runProbe('ai_assistant', http, offline.deps);
    expect(result.reason_code).toBe('unreachable');
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('for video and NABIDH any normal answer is enough, but not 406 or a server error', async () => {
    const status = async (code: number) =>
      (await runProbe('nabidh', reachable, makeDeps(() => new Response('x', { status: code })).deps)).status;
    expect(await status(401)).toBe('healthy');
    expect(await status(406)).toBe('down');
    expect(await status(502)).toBe('down');
  });

  it('no answer in time is a timeout, for a page and for live updates', async () => {
    vi.useFakeTimers();
    const { deps } = makeDeps(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })
    );
    const silent = { ...deps, openSocket: () => new FakeSocket() as unknown as WebSocket };
    const page = runProbe('web_app', http, silent);
    const socket = runProbe('live_updates', { kind: 'socket', url: 'ws://x.test' }, silent);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS * 2 + 10);
    expect(await page).toMatchObject({ status: 'down', reason_code: 'timeout' });
    expect(await socket).toMatchObject({ status: 'down', reason_code: 'timeout' });
  });

  it('a refused live-updates connection is down', async () => {
    const { deps } = makeDeps(() => new Response('ok'));
    const refusing = {
      ...deps,
      openSocket: () => {
        const socket = new FakeSocket();
        queueMicrotask(() => socket.onerror?.());
        return socket as unknown as WebSocket;
      },
    };
    expect(await runProbe('live_updates', { kind: 'socket', url: 'ws://x.test' }, refusing)).toMatchObject({
      status: 'down',
      reason_code: 'unreachable',
    });
  });

  it('is in the deploy list, without the login-token check the database could not pass', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'scripts/non-migration-deployables.manifest.json'), 'utf8'));
    const entry = manifest.deployables.find((d: { name: string }) => d.name === 'platform-monitor');
    expect(entry?.path).toBe('supabase/functions/platform-monitor');
    expect(entry?.deployCommand).toContain('--no-verify-jwt');
  });
});
