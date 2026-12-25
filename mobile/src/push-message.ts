/**
 * Push notifications (QA-632). The portal asks the app to turn push on for the signed-in patient, or
 * off when they sign out. This file only checks the message; it has no native code, so it is easy to test.
 */

export const PUSH_MESSAGE_TYPE = 'ceenaix:push';

export interface PushRequest {
  on: boolean;
  language: 'en' | 'ar';
}

/** The request, or null when the message is something else. */
export function parsePushMessage(data: string): PushRequest | null {
  try {
    const message = JSON.parse(data) as Record<string, unknown> | null;
    if (message?.type !== PUSH_MESSAGE_TYPE || typeof message.on !== 'boolean') return null;
    return { on: message.on, language: message.language === 'ar' ? 'ar' : 'en' };
  } catch {
    return null;
  }
}
