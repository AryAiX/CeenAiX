import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth-context';
import { NOTIFICATIONS_CHANGED_EVENT } from '../lib/notification-events';
import { supabase } from '../lib/supabase';

/** How often the lab bell looks for new notifications while the page is open. */
export const LAB_NOTIFICATIONS_REFRESH_MS = 60_000;

/** Unread, not dismissed notifications of the signed-in person. */
export const countUnreadLabNotifications = async (userId: string): Promise<number> => {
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
 * QA-466: the lab bell's unread count (QA-465 writes the notifications). Reloads when the
 * Notifications page changes them, when the person comes back to the tab, and every minute.
 */
export function useLabUnreadNotifications(): number | undefined {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [count, setCount] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const refresh = () => {
      countUnreadLabNotifications(userId)
        .then((next) => {
          if (!cancelled) setCount(next);
        })
        .catch((error: unknown) =>
          console.warn(`[lab] could not count notifications: ${error instanceof Error ? error.message : String(error)}`)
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
    }, LAB_NOTIFICATIONS_REFRESH_MS);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [userId]);

  return count;
}
