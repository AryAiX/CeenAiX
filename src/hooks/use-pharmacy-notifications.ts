import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth-context';
import { NOTIFICATIONS_CHANGED_EVENT } from '../lib/notification-events';
import { supabase } from '../lib/supabase';

/** How often the bell looks for new notifications while the page is open. */
export const PHARMACY_NOTIFICATIONS_REFRESH_MS = 60_000;

/** Unread, not dismissed notifications of the signed-in person. */
export const countUnreadPharmacyNotifications = async (userId: string): Promise<number> => {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false)
    .eq('is_deleted', false);
  if (error) throw error;
  return count ?? 0;
};

/**
 * QA-315: the pharmacy bell's unread count (QA-314 writes the notifications). Reloads when a page
 * marks notifications read, when the pharmacist comes back to the tab, and every minute.
 */
export function usePharmacyUnreadNotifications(): number | undefined {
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
          console.warn(`[pharmacy] could not count notifications: ${error instanceof Error ? error.message : String(error)}`)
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
