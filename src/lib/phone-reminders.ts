import { createPhoneState } from './phone-answer';
import { isInsideMobileApp } from './save-file';

/**
 * QA-631 (B-M07): medicine reminders ring on the phone itself, so they work without internet.
 * The portal sends the CeenAiX app only the times of day and the language, never a medicine name.
 * The app's side is mobile/src/medicine-reminders.ts; it answers with a status event.
 */

export const REMINDERS_MESSAGE_TYPE = 'ceenaix:medicine-reminders';
export const OPEN_SETTINGS_MESSAGE_TYPE = 'ceenaix:open-notification-settings';
export const REMINDERS_STATUS_EVENT = 'ceenaix:medicine-reminders-status';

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

export const usePhoneRemindersState = createPhoneState(REMINDERS_STATUS_EVENT, phoneCanRing);

/**
 * Reminders stay "Coming soon" until VITE_PHONE_REMINDERS_ENABLED=true: set it once the app version that
 * can ring is in the App Store and Google Play. Before that nothing would ring, and there is no update to install.
 */
const arePhoneRemindersReleased = (): boolean => import.meta.env.VITE_PHONE_REMINDERS_ENABLED === 'true';

/** QA-648: true while nothing can ring here yet. An app version that can ring (a test build) always works. */
export const usePhoneRemindersComingSoon = (): boolean => {
  const phone = usePhoneRemindersState();
  return !arePhoneRemindersReleased() && (phone === 'browser' || phone === 'old-app');
};
