// Sends one generic push to a phone through Apple (APNs) or Google (FCM). QA-632.
// The text is fixed here and never comes from the database, so no health data can leave with it.

export type PushOutcome =
  | 'sent'
  // The app was removed, or the address is no longer valid: forget this phone.
  | 'gone'
  // Not delivered this time (a busy service, a wrong key): the queue tries again later.
  | 'failed';

export interface PushPhone {
  device_id: string;
  platform: 'ios' | 'android';
  token: string;
  language: 'en' | 'ar';
}

export const PUSH_TEXT = {
  en: { title: 'CeenAiX', body: 'You have a new update. Open the app to see it.' },
  ar: { title: 'CeenAiX', body: 'لديك تحديث جديد. افتح التطبيق للاطلاع عليه.' },
} as const;

/** The app opens the Notifications page when this is in a tapped push (mobile/src/push.ts). */
export const PUSH_DATA = { open: 'notifications' } as const;
/** The channel the app creates on Android. */
export const PUSH_CHANNEL_ID = 'updates';
/** A newer push replaces the older one on the phone, because the text is the same. */
const COLLAPSE_ID = 'ceenaix-update';
const APNS_HOSTS = ['https://api.push.apple.com', 'https://api.sandbox.push.apple.com'];
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 10_000;
const DAY_SECONDS = 24 * 60 * 60;

type GetEnv = (name: string) => string | undefined;

export interface PushDeps {
  fetchImpl: typeof fetch;
  nowSeconds: () => number;
}

interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKey: string;
  topic: string;
}

interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function readPushConfig(getEnv: GetEnv): { apns: ApnsConfig | null; fcm: FcmConfig | null } {
  const env = (name: string) => getEnv(name)?.trim() ?? '';
  const keyId = env('APNS_KEY_ID');
  const teamId = env('APNS_TEAM_ID');
  const privateKey = env('APNS_PRIVATE_KEY');
  const topic = env('APNS_TOPIC') || 'com.ceenaix.patient';
  let fcm: FcmConfig | null = null;
  try {
    const account = JSON.parse(env('FCM_SERVICE_ACCOUNT') || 'null') as Record<string, unknown> | null;
    if (
      typeof account?.project_id === 'string' &&
      typeof account.client_email === 'string' &&
      typeof account.private_key === 'string'
    ) {
      fcm = { projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key };
    }
  } catch {
    // A broken value counts as not set up; the value itself is never logged.
  }
  return { apns: keyId && teamId && privateKey ? { keyId, teamId, privateKey, topic } : null, fcm };
}

const base64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const encodeJson = (value: unknown) => base64Url(new TextEncoder().encode(JSON.stringify(value)));

/** A PEM key, also when its line breaks were saved as the two characters "\n" (usual in .env files). */
const pemToBytes = (pem: string): Uint8Array<ArrayBuffer> => {
  const body = pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

async function signJwt(alg: 'ES256' | 'RS256', header: object, claims: object, privateKey: string): Promise<string> {
  const importAs =
    alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', pemToBytes(privateKey), importAs, false, ['sign']);
  const content = `${encodeJson({ alg, ...header })}.${encodeJson(claims)}`;
  const signature = await crypto.subtle.sign(
    alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(content)
  );
  return `${content}.${base64Url(new Uint8Array(signature))}`;
}

const withTimeout = (init: RequestInit): RequestInit => ({ ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

/** Apple allows a new provider token at most every 20 minutes and refuses one older than an hour. */
const APNS_TOKEN_LIFE_SECONDS = 40 * 60;
const FCM_TOKEN_MARGIN_SECONDS = 5 * 60;

export interface PushSender {
  send: (phone: PushPhone) => Promise<PushOutcome>;
}

/** Keep one sender for as long as the function instance lives, so its tokens are reused. */
export function createPushSender(getEnv: GetEnv, deps: PushDeps, log: (message: string) => void): PushSender {
  const config = readPushConfig(getEnv);
  let apnsToken: { value: string; madeAt: number } | null = null;
  let fcmToken: { value: string; endsAt: number } | null = null;

  const apnsBearer = async (apns: ApnsConfig): Promise<string> => {
    const now = deps.nowSeconds();
    if (!apnsToken || now - apnsToken.madeAt > APNS_TOKEN_LIFE_SECONDS) {
      const value = await signJwt('ES256', { kid: apns.keyId }, { iss: apns.teamId, iat: now }, apns.privateKey);
      apnsToken = { value, madeAt: now };
    }
    return apnsToken.value;
  };

  const fcmBearer = async (fcm: FcmConfig): Promise<string> => {
    const now = deps.nowSeconds();
    if (!fcmToken || now > fcmToken.endsAt - FCM_TOKEN_MARGIN_SECONDS) {
      const assertion = await signJwt(
        'RS256',
        { typ: 'JWT' },
        { iss: fcm.clientEmail, scope: FCM_SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
        fcm.privateKey
      );
      const response = await deps.fetchImpl(
        'https://oauth2.googleapis.com/token',
        withTimeout({
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
        })
      );
      const answer = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
      if (!response.ok || !answer?.access_token) throw new Error(`google sign-in ${response.status}`);
      fcmToken = { value: answer.access_token, endsAt: now + (answer.expires_in ?? 3600) };
    }
    return fcmToken.value;
  };

  const sendApple = async (phone: PushPhone, apns: ApnsConfig): Promise<PushOutcome> => {
    const { title, body } = PUSH_TEXT[phone.language];
    let reason = '';
    // Store and TestFlight builds use the first host, development builds the second. A phone doesn't
    // say which it is, and the wrong host answers BadDeviceToken.
    for (const host of APNS_HOSTS) {
      const response = await deps.fetchImpl(
        `${host}/3/device/${phone.token}`,
        withTimeout({
          method: 'POST',
          headers: {
            authorization: `bearer ${await apnsBearer(apns)}`,
            'apns-topic': apns.topic,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'apns-expiration': String(deps.nowSeconds() + DAY_SECONDS),
            'apns-collapse-id': COLLAPSE_ID,
          },
          // The app reads its own data from "body" next to "aps" (expo-notifications).
          body: JSON.stringify({ aps: { alert: { title, body }, sound: 'default' }, body: PUSH_DATA }),
        })
      );
      if (response.ok) {
        await response.body?.cancel();
        return 'sent';
      }
      const answer = (await response.json().catch(() => null)) as { reason?: string } | null;
      reason = answer?.reason ?? '';
      if (response.status === 410) return 'gone';
      if (reason === 'ExpiredProviderToken') apnsToken = null;
      if (reason !== 'BadDeviceToken') {
        log(`apple ${response.status} ${reason}`);
        return 'failed';
      }
    }
    return 'gone';
  };

  const sendGoogle = async (phone: PushPhone, fcm: FcmConfig): Promise<PushOutcome> => {
    const response = await deps.fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcm.projectId)}/messages:send`,
      withTimeout({
        method: 'POST',
        headers: { Authorization: `Bearer ${await fcmBearer(fcm)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: phone.token,
            notification: PUSH_TEXT[phone.language],
            data: PUSH_DATA,
            android: {
              priority: 'HIGH',
              ttl: `${DAY_SECONDS}s`,
              collapse_key: COLLAPSE_ID,
              notification: { channel_id: PUSH_CHANNEL_ID, tag: COLLAPSE_ID },
            },
          },
        }),
      })
    );
    if (response.ok) {
      await response.body?.cancel();
      return 'sent';
    }
    const answer = (await response.json().catch(() => null)) as {
      error?: { status?: string; details?: Array<{ errorCode?: string }> };
    } | null;
    const code = answer?.error?.details?.find((detail) => detail.errorCode)?.errorCode ?? answer?.error?.status ?? '';
    if (code === 'UNREGISTERED') return 'gone';
    if (response.status === 401) fcmToken = null;
    log(`google ${response.status} ${code}`);
    return 'failed';
  };

  return {
    send: async (phone) => {
      try {
        if (phone.platform === 'ios') return config.apns ? await sendApple(phone, config.apns) : 'failed';
        return config.fcm ? await sendGoogle(phone, config.fcm) : 'failed';
      } catch (error) {
        // Never the address of the phone, and never a key.
        log(`${phone.platform} ${error instanceof Error ? error.name : 'error'}`);
        return 'failed';
      }
    },
  };
}
