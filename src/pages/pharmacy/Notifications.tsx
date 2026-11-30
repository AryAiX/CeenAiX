import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Bell, CheckCheck } from 'lucide-react';
import { OpsShell } from '../../components/OpsShell';
import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { formatRelativeTime } from '../../lib/i18n-ui';
import { announceNotificationsChanged } from '../../lib/notification-events';
import { safePortalActionPath } from '../../lib/notification-links';
import { supabase } from '../../lib/supabase';
import { PHARMACY_NAV_ITEMS, pharmacyNavCounts } from './navItems';

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  action_url: string | null;
  is_read: boolean;
  created_at: string;
}

/** At most this many notifications are loaded (newest first). */
export const PHARMACY_NOTIFICATION_LIMIT = 200;

/** The titles QA-314 writes, shown in the page language (other titles are shown as stored). */
const KNOWN_TITLES: Record<string, string> = {
  'New prescription': 'newPrescription',
  'Medicine cancelled': 'medicineCancelled',
  'Prescription picked up': 'pickedUp',
  'Claim paid': 'claimPaid',
  'Claim denied': 'claimDenied',
};

const titleFor = (t: TFunction, title: string) =>
  KNOWN_TITLES[title] ? t(`pharmacy.notifications.titles.${KNOWN_TITLES[title]}`, { defaultValue: title }) : title;

/** "5 minutes ago" for the last week, then the (Dubai) date. */
const timeFor = (t: TFunction, value: string, language: string) =>
  Date.now() - new Date(value).getTime() < 7 * 24 * 60 * 60 * 1000 ? formatRelativeTime(t, value) : formatClinicDate(value, language);

/**
 * QA-315: the pharmacy Notifications page (the pharmacy portal had none). Lists the signed-in
 * person's notifications, newest first, with an Unread filter; opening one marks it read and goes to
 * its page (only pharmacy pages are followed); "Mark all as read"; each change is checked.
 */
export const PharmacyNotifications = () => {
  const { t, i18n } = useTranslation('common');
  const uiLang = i18n.language;
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { data } = usePharmacyPrescriptionQueue();
  const unreadMessages = usePharmacyUnreadMessages();
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError(null);
    try {
      const { data: found, error: loadError } = await supabase
        .from('notifications')
        .select('id, type, title, body, action_url, is_read, created_at')
        .eq('user_id', userId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(PHARMACY_NOTIFICATION_LIMIT);
      if (loadError) throw loadError;
      setRows((found ?? []) as NotificationRow[]);
    } catch (err) {
      console.warn(`[pharmacy] notifications load failed: ${err instanceof Error ? err.message : String(err)}`);
      setError(t('pharmacy.notifications.loadFailed', { defaultValue: 'Could not load the notifications. Please try again.' }));
    } finally {
      setLoading(false);
    }
  }, [t, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (ids: string[], key: string): Promise<boolean> => {
    if (!userId || ids.length === 0) return true;
    setBusy(key);
    setError(null);
    try {
      const { data: changed, error: updateError } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .in('id', ids)
        .eq('user_id', userId)
        .select('id');
      if (updateError) throw updateError;
      if (!changed || changed.length === 0) throw new Error('notifications not marked read (0 rows)');
      const done = new Set((changed as Array<{ id: string }>).map((row) => row.id));
      setRows((current) => current.map((row) => (done.has(row.id) ? { ...row, is_read: true } : row)));
      announceNotificationsChanged();
      return true;
    } catch (err) {
      console.warn(`[pharmacy] notifications update failed: ${err instanceof Error ? err.message : String(err)}`);
      setError(t('pharmacy.notifications.updateFailed', { defaultValue: 'Could not update the notifications. Please try again.' }));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const unread = rows.filter((row) => !row.is_read);
  const shown = filter === 'unread' ? unread : rows;

  return (
    <OpsShell
      title={t('pharmacy.notifications.title', { defaultValue: 'Notifications' })}
      subtitle={t('pharmacy.notifications.caption', {
        count: unread.length,
        defaultValue: '{{count}} unread',
      })}
      navItems={PHARMACY_NAV_ITEMS(t, pharmacyNavCounts(data, unreadMessages))}
      accent="emerald"
      variant="pharmacy"
    >
      <div className="min-h-full bg-slate-50 p-4 sm:p-6">
        <div className="mx-auto max-w-3xl">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label={t('pharmacy.notifications.filter', { defaultValue: 'Show' })}>
              {(['all', 'unread'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    filter === value ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {value === 'all'
                    ? t('pharmacy.notifications.filterAll', { defaultValue: 'All' })
                    : t('pharmacy.notifications.filterUnread', { count: unread.length, defaultValue: 'Unread ({{count}})' })}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={unread.length === 0 || busy !== null}
              onClick={() => void markRead(unread.map((row) => row.id), 'all')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              {t('pharmacy.notifications.markAllRead', { defaultValue: 'Mark all as read' })}
            </button>
          </div>

          {error ? (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}{' '}
              <button type="button" className="font-semibold underline" onClick={() => void load()}>
                {t('pharmacy.dashboard.retry', { defaultValue: 'Try again' })}
              </button>
            </div>
          ) : null}

          {loading ? (
            <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-400" role="status">
              {t('pharmacy.notifications.loading', { defaultValue: 'Loading…' })}
            </p>
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center">
              <Bell className="h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-slate-600">
                {filter === 'unread'
                  ? t('pharmacy.notifications.emptyUnread', { defaultValue: 'No unread notifications' })
                  : t('pharmacy.notifications.empty', { defaultValue: 'No notifications yet' })}
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                {t('pharmacy.notifications.emptyHint', {
                  defaultValue: 'New prescriptions, cancelled medicines, pickups and claim decisions will appear here.',
                })}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
              {shown.map((row) => {
                const path = safePortalActionPath('pharmacy', row.action_url);
                return (
                  <li
                    key={row.id}
                    data-testid="notification-row"
                    className={`flex items-start gap-3 px-4 py-3 ${row.is_read ? '' : 'bg-emerald-50/40'}`}
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${row.is_read ? 'bg-transparent' : 'bg-blue-600'}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className={`text-sm ${row.is_read ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>
                          {titleFor(t, row.title)}
                          {row.is_read ? null : (
                            <span className="sr-only"> ({t('pharmacy.notifications.unreadLabel', { defaultValue: 'unread' })})</span>
                          )}
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400">{timeFor(t, row.created_at, uiLang)}</span>
                      </div>
                      {row.body ? (
                        <p className="mt-0.5 break-words text-xs text-slate-500" dir="auto">
                          {row.body}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {path ? (
                          <Link
                            to={path}
                            onClick={() => {
                              if (!row.is_read) void markRead([row.id], row.id);
                            }}
                            className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            {t('pharmacy.notifications.open', { defaultValue: 'Open' })}
                          </Link>
                        ) : null}
                        {row.is_read ? null : (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void markRead([row.id], row.id)}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {t('pharmacy.notifications.markRead', { defaultValue: 'Mark as read' })}
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </OpsShell>
  );
};
