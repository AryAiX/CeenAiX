import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createPushSender, PUSH_TEXT, readPushConfig, type PushPhone } from './push.ts';

const toPem = (key: ArrayBuffer) =>
  `-----BEGIN PRIVATE KEY-----\n${Buffer.from(key).toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
const fromBase64Url = (value: string) => Buffer.from(value, 'base64url');

let apple: CryptoKeyPair;
let google: CryptoKeyPair;
let env: Record<string, string>;

beforeAll(async () => {
  apple = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  google = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  env = {
    APNS_KEY_ID: 'TESTKEY123',
    APNS_TEAM_ID: 'TESTTEAM12',
    // As it is written in an .env file: one line, with "\n" for the line breaks.
    APNS_PRIVATE_KEY: toPem(await crypto.subtle.exportKey('pkcs8', apple.privateKey)).replace(/\n/g, '\\n'),
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      project_id: 'test-project',
      client_email: 'push@test-project.example',
      private_key: toPem(await crypto.subtle.exportKey('pkcs8', google.privateKey)),
    }),
  };
});

const iphone: PushPhone = { device_id: 'd1', platform: 'ios', token: 'a'.repeat(64), language: 'ar' };
const android: PushPhone = { device_id: 'd2', platform: 'android', token: 'fcm:token_1'.padEnd(40, 'x'), language: 'en' };

type Call = { url: string; headers: Record<string, string>; body: string };
const setUp = (answer: (call: Call) => { status: number; body?: unknown }, settings = env) => {
  const calls: Call[] = [];
  const log = vi.fn();
  let now = 1_800_000_000;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
    calls.push(call);
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'google-access', expires_in: 3600 }));
    }
    const { status, body } = answer(call);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  const sender = createPushSender((name) => settings[name], { fetchImpl, nowSeconds: () => now }, log);
  return { calls, log, sender, later: (seconds: number) => (now += seconds) };
};

describe('push sender (QA-632)', () => {
  it('Apple: a signed request with only the fixed sentence, in the phone language', async () => {
    const { calls, sender } = setUp(() => ({ status: 200 }));
    expect(await sender.send(iphone)).toBe('sent');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://api.push.apple.com/3/device/${iphone.token}`);
    expect(calls[0].headers).toMatchObject({ 'apns-topic': 'com.ceenaix.patient', 'apns-push-type': 'alert' });
    expect(JSON.parse(calls[0].body)).toEqual({
      aps: { alert: PUSH_TEXT.ar, sound: 'default' },
      body: { open: 'notifications' },
    });
    const [header, claims, signature] = calls[0].headers.authorization.replace('bearer ', '').split('.');
    expect(JSON.parse(fromBase64Url(header).toString())).toEqual({ alg: 'ES256', kid: 'TESTKEY123' });
    expect(JSON.parse(fromBase64Url(claims).toString())).toEqual({ iss: 'TESTTEAM12', iat: 1_800_000_000 });
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        apple.publicKey,
        fromBase64Url(signature),
        Buffer.from(`${header}.${claims}`)
      )
    ).toBe(true);
  });

  it('Apple: the signature is reused for 40 minutes, then made again', async () => {
    const { calls, sender, later } = setUp(() => ({ status: 200 }));
    await sender.send(iphone);
    later(39 * 60);
    await sender.send(iphone);
    later(2 * 60);
    await sender.send(iphone);
    const used = calls.map((call) => call.headers.authorization);
    expect(used[1]).toBe(used[0]);
    expect(used[2]).not.toBe(used[0]);
  });

  it('Apple: tries the development host before it forgets a phone', async () => {
    const wrongHost = { status: 400, body: { reason: 'BadDeviceToken' } };
    const developer = setUp(({ url }) => (url.includes('sandbox') ? { status: 200 } : wrongHost));
    expect(await developer.sender.send(iphone)).toBe('sent');
    const unknown = setUp(() => wrongHost);
    expect(await unknown.sender.send(iphone)).toBe('gone');
    expect(unknown.calls).toHaveLength(2);
    const removed = setUp(() => ({ status: 410, body: { reason: 'Unregistered' } }));
    expect(await removed.sender.send(iphone)).toBe('gone');
  });

  it('Google: signs in once, and sends only the fixed sentence', async () => {
    const { calls, sender } = setUp(() => ({ status: 200, body: { name: 'x' } }));
    expect(await sender.send(android)).toBe('sent');
    expect(await sender.send(android)).toBe('sent');

    expect(calls.map((call) => call.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://fcm.googleapis.com/v1/projects/test-project/messages:send',
      'https://fcm.googleapis.com/v1/projects/test-project/messages:send',
    ]);
    const assertion = new URLSearchParams(calls[0].body).get('assertion') ?? '';
    const [header, claims, signature] = assertion.split('.');
    expect(JSON.parse(fromBase64Url(claims).toString())).toMatchObject({
      iss: 'push@test-project.example',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      exp: 1_800_003_600,
    });
    expect(
      await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        google.publicKey,
        fromBase64Url(signature),
        Buffer.from(`${header}.${claims}`)
      )
    ).toBe(true);
    expect(calls[1].headers.Authorization).toBe('Bearer google-access');
    expect(JSON.parse(calls[1].body).message).toMatchObject({
      token: android.token,
      notification: PUSH_TEXT.en,
      data: { open: 'notifications' },
      android: { notification: { channel_id: 'updates' } },
    });
  });

  it('Google: a removed app is forgotten, a busy service or a wrong project is tried again', async () => {
    const error = (status: number, code: string) => ({
      status,
      body: { error: { status: 'X', details: [{ '@type': 'other' }, { errorCode: code }] } },
    });
    expect(await setUp(() => error(404, 'UNREGISTERED')).sender.send(android)).toBe('gone');
    expect(await setUp(() => error(503, 'UNAVAILABLE')).sender.send(android)).toBe('failed');
    expect(await setUp(() => error(403, 'SENDER_ID_MISMATCH')).sender.send(android)).toBe('failed');
    // A mistake in our own message must never delete every phone.
    expect(await setUp(() => error(400, 'INVALID_ARGUMENT')).sender.send(android)).toBe('failed');
  });

  it('without keys nothing is sent, and one missing key does not stop the other', async () => {
    const none = setUp(() => ({ status: 200 }), {});
    expect(await none.sender.send(iphone)).toBe('failed');
    expect(await none.sender.send(android)).toBe('failed');
    expect(none.calls).toEqual([]);
    expect(readPushConfig((name) => ({ ...env, FCM_SERVICE_ACCOUNT: '{broken' })[name])).toMatchObject({
      apns: { keyId: 'TESTKEY123' },
      fcm: null,
    });
  });

  it('logs neither the phone address nor a key', async () => {
    const refused = setUp(() => ({ status: 403, body: { reason: 'InvalidProviderToken' } }));
    expect(await refused.sender.send(iphone)).toBe('failed');
    const broken = setUp(() => ({ status: 200 }), { ...env, APNS_PRIVATE_KEY: 'not-a-key!' });
    expect(await broken.sender.send(iphone)).toBe('failed');
    const lines = [...refused.log.mock.calls, ...broken.log.mock.calls].flat().join('\n');
    expect(lines).toContain('apple 403 InvalidProviderToken');
    expect(lines).not.toMatch(/aaaa|not-a-key|PRIVATE/);
  });
});
