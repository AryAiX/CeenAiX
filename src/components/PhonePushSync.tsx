import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth-context';
import { isPushEnabled, turnOffPhonePush, turnOnPhonePush } from '../lib/phone-push';

/**
 * QA-632: inside the phone app, keeps push on for the signed-in patient: when the app opens, when it
 * comes back to the front (push may have been allowed in the phone's settings), and when the language
 * changes. A patient who switched push off in Settings is not asked. Another kind of user signing in on
 * this phone turns it off. A session that merely ends leaves it on.
 */
export const PhonePushSync = () => {
  const { user, role, profile } = useAuth();
  const { i18n } = useTranslation();
  const userId = user?.id ?? null;
  const language = i18n.language ?? 'en';
  const profileLoaded = profile !== null;
  const switchedOff = profile?.notification_preferences?.push === false;

  useEffect(() => {
    if (!isPushEnabled() || !userId || !role) return;
    if (role !== 'patient') {
      turnOffPhonePush();
      return;
    }
    if (!profileLoaded || switchedOff) return;
    const turnOn = () => turnOnPhonePush(language);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') turnOn();
    };
    turnOn();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [userId, role, language, profileLoaded, switchedOff]);

  return null;
};
