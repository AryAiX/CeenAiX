import { useEffect, useState } from 'react';
import { isInsideMobileApp } from './save-file';

/**
 * QA-631 (B-M07): medicine reminders ring on the phone itself, so they work without internet.
 * The portal sends the CeenAiX app only the times of day and the language, never a medicine name.
 * The app's side is mobile/src/medicine-reminders.ts; it answers with a status event.
 */

export const REMINDERS_MESSAGE_TYPE = 'ceenaix:medicine-reminders';
export const OPEN_SETTINGS_MESSAGE_TYPE = 'ceenaix:open-notification-settings';
export const REMINDERS_STATUS_EVENT = 'ceenaix:medicine-reminders-status';

declare global {
  interface Window {
    /** Set by the phone app before the page loads. Versions before reminders have no `medicineReminders`. */
    CeenAiXApp?: { platform?: string; medicineReminders?: boolean };
  }
}

/**
 * Where the person is: a browser (nothing can ring), an app version without reminders, or the app,
 * with the phone's answer ('waiting' until it comes).
 */
export type PhoneRemindersState =
  | 'browser'
  | 'old-app'
  | 'waiting'
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'failed';

export const phoneCanRing = (): boolean => isInsideMobileApp() && window.CeenAiXApp?.medicineReminders === true;

/** Replaces every medicine reminder on this phone with these times. An empty list turns them all off. */
export function sendRemindersToPhone(times: string[], language: string): void {
  if (!phoneCanRing()) return;
  window.ReactNativeWebView?.postMessage(
    JSON.stringify({ type: REMINDERS_MESSAGE_TYPE, times, language: language.startsWith('ar') ? 'ar' : 'en' })
  );
}

export function openPhoneNotificationSettings(): void {
  window.ReactNativeWebView?.postMessage(JSON.stringify({ type: OPEN_SETTINGS_MESSAGE_TYPE }));
}

const ANSWERS = ['granted', 'denied', 'undetermined', 'failed'] as const;
type PhoneAnswer = (typeof ANSWERS)[number];

/** The phone's latest answer, kept so a page opened later knows it too. */
let lastAnswer: PhoneAnswer | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener(REMINDERS_STATUS_EVENT, (event) => {
    const permission = (event as CustomEvent<{ permission?: string } | null>).detail?.permission;
    lastAnswer = ANSWERS.find((answer) => answer === permission) ?? 'failed';
  });
}

const currentState = (): PhoneRemindersState => {
  if (!isInsideMobileApp()) return 'browser';
  if (!phoneCanRing()) return 'old-app';
  return lastAnswer ?? 'waiting';
};

export function usePhoneRemindersState(): PhoneRemindersState {
  const [state, setState] = useState(currentState);
  useEffect(() => {
    const update = () => setState(currentState());
    update();
    window.addEventListener(REMINDERS_STATUS_EVENT, update);
    return () => window.removeEventListener(REMINDERS_STATUS_EVENT, update);
  }, []);
  return state;
}
