import { createPhoneState } from './phone-answer';
import { isInsideMobileApp } from './save-file';
import { supabase } from './supabase';

/**
 * QA-632 (B-M06): push notifications in the CeenAiX phone app. The app asks the phone for permission and
 * answers with the phone's Apple or Google address, which is saved for the signed-in patient. The app's
 * side is mobile/src/push.ts. The text of a push is always the same generic sentence and is made by the
 * server (supabase/functions/_shared/push.ts).
 */

/**
 * Push stays "Coming soon", and no phone is asked for permission, until VITE_PUSH_NOTIFICATIONS_ENABLED=true:
 * set it once the Apple and Google keys are in place (docs/runbooks/push-notifications.md).
 */
export const isPushEnabled = (): boolean => import.meta.env.VITE_PUSH_NOTIFICATIONS_ENABLED === 'true';

export const PUSH_MESSAGE_TYPE = 'ceenaix:push';
export const PUSH_STATUS_EVENT = 'ceenaix:push-status';
/** Signing out never waits longer than this for the server to forget the phone. */
const FORGET_WAIT_MS = 3000;

export const phoneCanReceivePush = (): boolean => isInsideMobileApp() && window.CeenAiXApp?.push === true;

export const usePhonePushState = createPhoneState(PUSH_STATUS_EVENT, phoneCanReceivePush);

function askPhone(on: boolean, language: string): void {
  window.ReactNativeWebView?.postMessage(
    JSON.stringify({ type: PUSH_MESSAGE_TYPE, on, language: language.startsWith('ar') ? 'ar' : 'en' })
  );
}

/** Set while push is wanted on this phone: an answer that comes after a sign-out must not save the phone again. */
let wantedLanguage: string | null = null;
let phoneToken: string | null = null;
let saving: Promise<void> = Promise.resolve();

async function savePhone(token: string, language: string): Promise<void> {
  const { error } = await supabase.rpc('register_push_device', {
    p_token: token,
    p_platform: window.CeenAiXApp?.platform === 'ios' ? 'ios' : 'android',
    p_language: language.startsWith('ar') ? 'ar' : 'en',
  });
  if (error) console.warn('[push] could not save this phone:', error);
}

if (typeof window !== 'undefined') {
  window.addEventListener(PUSH_STATUS_EVENT, (event) => {
    const token = (event as CustomEvent<{ token?: unknown } | null>).detail?.token;
    if (wantedLanguage === null || typeof token !== 'string' || !token) return;
    phoneToken = token;
    const language = wantedLanguage;
    saving = saving.then(() => (wantedLanguage === null ? undefined : savePhone(token, language))).catch(() => undefined);
  });
}

/** Asks for permission if the phone never asked, then saves the phone for the signed-in patient. */
export function turnOnPhonePush(language: string): void {
  if (!phoneCanReceivePush()) return;
  wantedLanguage = language;
  askPhone(true, language);
}

/** This phone stops receiving push, whoever it belonged to. */
export function turnOffPhonePush(): void {
  wantedLanguage = null;
  phoneToken = null;
  if (phoneCanReceivePush()) askPhone(false, 'en');
}

/** Before signing out, while the server still knows who this is: it forgets the phone, then the phone is turned off. */
export async function forgetPhonePush(): Promise<void> {
  if (!phoneCanReceivePush()) return;
  const token = phoneToken;
  wantedLanguage = null;
  if (token) {
    const forget = saving
      .then(() => supabase.rpc('unregister_push_device', { p_token: token }))
      .then(({ error }) => {
        if (error) console.warn('[push] could not forget this phone:', error);
      })
      .catch((error: unknown) => console.warn('[push] could not forget this phone:', error));
    await Promise.race([forget, new Promise((resolve) => setTimeout(resolve, FORGET_WAIT_MS))]);
  }
  turnOffPhonePush();
}
