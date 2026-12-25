/**
 * Medicine reminders (QA-631). The portal posts the times the patient turned on, and the app rings on
 * the phone itself, so reminders work without internet. The message carries only times and a language:
 * no medicine, doctor or clinic ever reaches the lock screen.
 * This file only checks the message; it has no native code, so it is easy to test.
 */

export const REMINDERS_MESSAGE_TYPE = 'ceenaix:medicine-reminders';
export const OPEN_SETTINGS_MESSAGE_TYPE = 'ceenaix:open-notification-settings';

/** iOS keeps at most 64 scheduled notifications; one daily notification is used for each time of day. */
export const MAX_REMINDER_TIMES = 48;

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface MedicineRemindersRequest {
  /** Times of day on this phone, "HH:MM", sorted and without repeats. An empty list turns all reminders off. */
  times: string[];
  language: 'en' | 'ar';
}

const parseObject = (data: string): Record<string, unknown> | null => {
  try {
    const message: unknown = JSON.parse(data);
    return typeof message === 'object' && message !== null ? (message as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The full list of times, or null when the message is not a valid reminders request (the phone then keeps what it has). */
export function parseMedicineRemindersMessage(data: string): MedicineRemindersRequest | null {
  const message = parseObject(data);
  if (message?.type !== REMINDERS_MESSAGE_TYPE || !Array.isArray(message.times)) return null;
  const times = message.times as unknown[];
  if (!times.every((time): time is string => typeof time === 'string' && TIME_PATTERN.test(time))) return null;
  const unique = [...new Set(times)].sort();
  if (unique.length > MAX_REMINDER_TIMES) return null;
  return { times: unique, language: message.language === 'ar' ? 'ar' : 'en' };
}

export const isOpenSettingsMessage = (data: string): boolean => parseObject(data)?.type === OPEN_SETTINGS_MESSAGE_TYPE;
