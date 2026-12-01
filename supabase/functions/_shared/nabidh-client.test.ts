import { describe, expect, it, vi } from 'vitest';
import {
  createNabidhClient,
  NABIDH_NOT_CONFIGURED_CREDENTIALS,
  NABIDH_NOT_CONFIGURED_ENDPOINT,
  nabidhNotConfiguredReason,
} from './nabidh-client';
import type { FhirBundle } from './nabidh-fhir';
import { isAuthorizedWorkerRequest } from './nabidh-worker-auth';

const BUNDLE: FhirBundle = { resourceType: 'Bundle', id: 'sub-1', type: 'transaction', timestamp: '2026-11-30T10:00:00.000Z', entry: [] };
const CREDS = { clientId: 'client-a', clientSecret: 's3cret' };

const tokenResponse = () => new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }), { status: 200 });

const fetchSequence = (...responses: (Response | Error)[]) => {
  const fn = vi.fn<typeof fetch>();
  for (const response of responses) {
    if (response instanceof Error) fn.mockRejectedValueOnce(response);
    else fn.mockResolvedValueOnce(response);
  }
  return fn;
};

describe('NABIDH adapter (QA-231)', () => {
  it('reports not configured, and sends nothing, without an endpoint or clinic credentials', async () => {
    expect(nabidhNotConfiguredReason({ baseUrl: '' }, CREDS)).toBe(NABIDH_NOT_CONFIGURED_ENDPOINT);
    expect(nabidhNotConfiguredReason({ baseUrl: 'https://nabidh.test/fhir' }, null)).toBe(NABIDH_NOT_CONFIGURED_CREDENTIALS);
    expect(nabidhNotConfiguredReason({ baseUrl: 'https://nabidh.test/fhir' }, CREDS)).toBeNull();

    const fetchMock = vi.fn<typeof fetch>();
    const noEndpoint = createNabidhClient({ baseUrl: null, fetch: fetchMock });
    expect(await noEndpoint.send(CREDS, BUNDLE)).toEqual({ outcome: 'not_configured', error: NABIDH_NOT_CONFIGURED_ENDPOINT });
    const noCreds = createNabidhClient({ baseUrl: 'https://nabidh.test/fhir', fetch: fetchMock });
    expect(await noCreds.send(null, BUNDLE)).toEqual({ outcome: 'not_configured', error: NABIDH_NOT_CONFIGURED_CREDENTIALS });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gets a client-credentials token, posts the bundle as FHIR JSON and reports accepted', async () => {
    const fetchMock = fetchSequence(tokenResponse(), new Response(JSON.stringify({ resourceType: 'Bundle', id: 'resp-1' }), { status: 200 }));
    const client = createNabidhClient({ baseUrl: 'https://nabidh.test/fhir/', fetch: fetchMock });

    expect(await client.send(CREDS, BUNDLE)).toEqual({ outcome: 'accepted', messageId: 'resp-1' });

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe('https://nabidh.test/fhir/oauth2/token');
    expect(tokenInit?.body).toBe('grant_type=client_credentials');
    expect((tokenInit?.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('client-a:s3cret')}`);

    const [postUrl, postInit] = fetchMock.mock.calls[1];
    expect(postUrl).toBe('https://nabidh.test/fhir');
    expect((postInit?.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
    expect((postInit?.headers as Record<string, string>)['Content-Type']).toBe('application/fhir+json');
    expect(JSON.parse(String(postInit?.body))).toEqual(BUNDLE);
  });

  it('uses NABIDH_TOKEN_URL when given and reuses the token for the same clinic', async () => {
    const fetchMock = fetchSequence(tokenResponse(), new Response('{}', { status: 201 }), new Response('{}', { status: 201 }));
    const client = createNabidhClient({ baseUrl: 'https://nabidh.test/fhir', tokenUrl: 'https://auth.nabidh.test/token', fetch: fetchMock });
    await client.send(CREDS, BUNDLE);
    await client.send(CREDS, BUNDLE);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://auth.nabidh.test/token', 'https://nabidh.test/fhir', 'https://nabidh.test/fhir',
    ]);
  });

  it('reports sent (not accepted) when NABIDH only queues the message', async () => {
    const client = createNabidhClient({
      baseUrl: 'https://nabidh.test/fhir',
      fetch: fetchSequence(tokenResponse(), new Response(null, { status: 202, headers: { Location: 'Bundle/queued-9' } })),
    });
    expect(await client.send(CREDS, BUNDLE)).toEqual({ outcome: 'sent', messageId: 'Bundle/queued-9' });
  });

  it('reports a validation refusal as rejected (no retry)', async () => {
    const client = createNabidhClient({
      baseUrl: 'https://nabidh.test/fhir',
      fetch: fetchSequence(tokenResponse(), new Response('Encounter.subject is required', { status: 422 })),
    });
    expect(await client.send(CREDS, BUNDLE)).toEqual({
      outcome: 'rejected',
      error: 'NABIDH returned HTTP 422. Encounter.subject is required',
    });
  });

  it.each([
    ['server error', [tokenResponse(), new Response('down', { status: 503 })], 'NABIDH returned HTTP 503. down'],
    ['rate limit', [tokenResponse(), new Response('', { status: 429 })], 'NABIDH returned HTTP 429.'],
    ['token refused', [new Response('bad client', { status: 401 })], 'NABIDH token request failed (HTTP 401). bad client'],
    ['network error', [new Error('connection reset')], 'Could not reach NABIDH: connection reset'],
  ] as const)('reports a %s as failed (retried)', async (_label, responses, error) => {
    const client = createNabidhClient({ baseUrl: 'https://nabidh.test/fhir', fetch: fetchSequence(...responses) });
    expect(await client.send(CREDS, BUNDLE)).toEqual({ outcome: 'failed', error });
  });
});

describe('NABIDH worker auth', () => {
  const secrets = { serviceRoleKey: 'service-key', workerSecret: 'worker-secret' };

  it('accepts the service role key or the worker secret', () => {
    expect(isAuthorizedWorkerRequest(new Headers({ Authorization: 'Bearer service-key' }), secrets)).toBe(true);
    expect(isAuthorizedWorkerRequest(new Headers({ 'x-nabidh-worker-secret': 'worker-secret' }), secrets)).toBe(true);
  });

  it('rejects user tokens, wrong secrets and an unset worker secret', () => {
    expect(isAuthorizedWorkerRequest(new Headers({ Authorization: 'Bearer user-jwt' }), secrets)).toBe(false);
    expect(isAuthorizedWorkerRequest(new Headers({ Authorization: 'Bearer service-ke' }), secrets)).toBe(false);
    expect(isAuthorizedWorkerRequest(new Headers({ 'x-nabidh-worker-secret': 'nope' }), secrets)).toBe(false);
    expect(isAuthorizedWorkerRequest(new Headers({ 'x-nabidh-worker-secret': '' }), { serviceRoleKey: 'k', workerSecret: '' })).toBe(false);
    expect(isAuthorizedWorkerRequest(new Headers(), secrets)).toBe(false);
  });
});
