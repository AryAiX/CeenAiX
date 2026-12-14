import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth-context';
import { NOTIFICATIONS_CHANGED_EVENT } from '../lib/notification-events';
import { countUnreadPharmacyNotifications, PHARMACY_NOTIFICATIONS_REFRESH_MS } from './use-pharmacy-notifications';

/**
 * QA-382: the insurance bell's unread count (QA-380 writes the notifications). The count is the
 * signed-in person's own unread notifications, the same query as the pharmacy bell. Reloads when a
 * page marks notifications read, when the officer comes back to the tab, and every minute.
 */
export function useInsuranceUnreadNotifications(): number | undefined {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [count, setCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const refresh = () => {
      countUnreadPharmacyNotifications(userId)
        .then((next) => {
          if (!cancelled) setCount(next);
        })
        .catch((error: unknown) =>
          console.warn(`[insurance] could not count notifications: ${error instanceof Error ? error.message : String(error)}`)
        );
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh();
    }, PHARMACY_NOTIFICATIONS_REFRESH_MS);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [userId]);

  return count;
}
