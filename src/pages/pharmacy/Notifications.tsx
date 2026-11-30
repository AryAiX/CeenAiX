import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Bell, CheckCheck, Loader2, RefreshCcw } from 'lucide-react';
import { OpsShell } from '../../components/OpsShell';
import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { formatLocaleDigits, formatRelativeTime } from '../../lib/i18n-ui';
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
      {/* QA-317: the same layout as the patient Notifications page — full width, a summary card, then the list. */}
      <div className="min-h-full space-y-6 bg-slate-50 p-4 sm:p-6" data-testid="pharmacy-notifications-page">
        {error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
            {error}{' '}
            <button type="button" className="ms-2 font-semibold underline" onClick={() => void load()}>
              {t('pharmacy.dashboard.retry', { defaultValue: 'Try again' })}
            </button>
          </div>
        ) : null}

        <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" data-testid="notifications-summary">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-sm font-medium text-slate-500">
                {t('pharmacy.notifications.unreadTitle', { defaultValue: 'Unread notifications' })}
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">{loading ? '—' : formatLocaleDigits(unread.length, uiLang)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => void load()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {t('pharmacy.notifications.refresh', { defaultValue: 'Refresh' })}
              </button>
              <button
                type="button"
                disabled={unread.length === 0 || busy !== null}
                onClick={() => void markRead(unread.map((row) => row.id), 'all')}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy === 'all' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t('pharmacy.notifications.markAllRead', { defaultValue: 'Mark all as read' })}
              </button>
            </div>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" aria-labelledby="pharmacy-notifications-list">
          <div className="mb-4 flex items-center gap-2">
            <Bell className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <h2 id="pharmacy-notifications-list" className="text-base font-semibold text-slate-900">
              {t('pharmacy.notifications.listTitle', { defaultValue: 'All notifications' })}
            </h2>
          </div>

          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('pharmacy.notifications.filter', { defaultValue: 'Show' })}>
            {(['all', 'unread'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  filter === value ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {value === 'all'
                  ? t('pharmacy.notifications.filterAll', { defaultValue: 'All' })
                  : t('pharmacy.notifications.filterUnread', { count: unread.length, defaultValue: 'Unread ({{count}})' })}
              </button>
            ))}
          </div>

          {loading ? (
            <p className="py-6 text-center text-sm text-slate-400" role="status">
              {t('pharmacy.notifications.loading', { defaultValue: 'Loading…' })}
            </p>
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-200 py-12 text-center">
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
            <ul className="space-y-3">
              {shown.map((row) => {
                const path = safePortalActionPath('pharmacy', row.action_url);
                return (
                  <li
                    key={row.id}
                    data-testid="notification-row"
                    className={`rounded-2xl border p-4 ${row.is_read ? 'border-slate-200 bg-slate-50' : 'border-emerald-200 bg-emerald-50/50'}`}
                  >
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-900">{titleFor(t, row.title)}</p>
                          {row.is_read ? null : (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                              {t('pharmacy.notifications.unreadBadge', { defaultValue: 'Unread' })}
                            </span>
                          )}
                        </div>
                        {row.body ? (
                          <p className="mt-2 break-words text-sm text-slate-600" dir="auto">
                            {row.body}
                          </p>
                        ) : null}
                        <p className="mt-2 text-xs font-semibold text-slate-500">{timeFor(t, row.created_at, uiLang)}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {path ? (
                          <Link
                            to={path}
                            onClick={() => {
                              if (!row.is_read) void markRead([row.id], row.id);
                            }}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
                          >
                            {t('pharmacy.notifications.open', { defaultValue: 'Open' })}
                          </Link>
                        ) : null}
                        {row.is_read ? null : (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void markRead([row.id], row.id)}
                            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                          >
                            {busy === row.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCheck className="h-4 w-4" aria-hidden="true" />
                            )}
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
        </section>
      </div>
    </OpsShell>
  );
};
