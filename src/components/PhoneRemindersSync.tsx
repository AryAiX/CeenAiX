import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth-context';
import { clearPhoneReminders, syncPhoneReminders } from '../lib/medication-reminders';

/**
 * QA-631: inside the phone app, gives the phone the signed-in patient's reminder times when the app
 * opens, when it comes back to the front, and when the language changes. Another kind of user signing
 * in on this phone turns the reminders off. A session that merely ends leaves them ringing.
 */
export const PhoneRemindersSync = () => {
  const { user, role } = useAuth();
  const { i18n } = useTranslation();
  const userId = user?.id ?? null;
  const language = i18n.language ?? 'en';

  useEffect(() => {
    if (!userId || !role) return;
    if (role !== 'patient') {
      clearPhoneReminders();
      return;
    }
    const sync = () => {
      syncPhoneReminders(userId, language).catch((error: unknown) =>
        console.warn('[reminders] could not update this phone:', error)
      );
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') sync();
    };
    sync();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [userId, role, language]);

  return null;
};
