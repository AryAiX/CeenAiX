import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Bell, CheckCheck, Loader2, RefreshCcw, X } from 'lucide-react';
import { useAuth } from '../../lib/auth-context';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits, formatRelativeTime } from '../../lib/i18n-ui';
import { announceNotificationsChanged } from '../../lib/notification-events';
import { safePortalActionPath } from '../../lib/notification-links';
import { supabase } from '../../lib/supabase';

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
export const LAB_NOTIFICATION_LIMIT = 200;

/** The titles QA-465 writes, shown in the page language (other titles are shown as stored). */
const KNOWN_TITLES: Record<string, string> = {
  'New lab order': 'newLabOrder',
  'New imaging order': 'newImagingOrder',
  'Report reviewed': 'reportReviewed',
  // QA-618 (Q5): a critical result the doctor has not acknowledged after 60 minutes.
  'Critical result not acknowledged': 'criticalNotAcknowledged',
};

const titleFor = (t: TFunction, title: string) =>
  KNOWN_TITLES[title] ? t(`lab.notifications.titles.${KNOWN_TITLES[title]}`, { defaultValue: title }) : title;

/** "5 minutes ago" for the last week, then the Dubai date and time. */
const timeFor = (t: TFunction, value: string, language: string) =>
  Date.now() - new Date(value).getTime() < 7 * 24 * 60 * 60 * 1000
    ? formatRelativeTime(t, value)
    : `${formatClinicDate(value, language)} · ${formatClinicTime(value, language)}`;

/**
 * QA-466: the lab Notifications page (the lab portal had none, and nothing reached the lab
 * team). Lists the signed-in person's notifications, newest first, with an Unread filter;
 * opening one marks it read and goes to its page (only lab pages are followed); "Mark all as
 * read" and "Dismiss". Each change is checked against what the database actually changed.
 */
export const LabNotificationsPanel = () => {
  const { t, i18n } = useTranslation();
  const uiLang = i18n.language;
  const { user } = useAuth();
  const userId = user?.id ?? null;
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
        .limit(LAB_NOTIFICATION_LIMIT);
      if (loadError) throw loadError;
      setRows((found ?? []) as NotificationRow[]);
    } catch (err) {
      console.warn(`[lab] notifications load failed: ${err instanceof Error ? err.message : String(err)}`);
      setError(t('lab.notifications.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (ids: string[], key: string, patch: { is_read: true } | { is_deleted: true }) => {
    if (!userId || ids.length === 0) return;
    setBusy(key);
    setError(null);
    try {
      const { data: changed, error: updateError } = await supabase
        .from('notifications')
        .update(patch)
        .in('id', ids)
        .eq('user_id', userId)
        .select('id');
      if (updateError) throw updateError;
      if (!changed || changed.length === 0) throw new Error('notifications not changed (0 rows)');
      const done = new Set((changed as Array<{ id: string }>).map((row) => row.id));
      setRows((current) =>
        'is_deleted' in patch
          ? current.filter((row) => !done.has(row.id))
          : current.map((row) => (done.has(row.id) ? { ...row, is_read: true } : row))
      );
      announceNotificationsChanged();
    } catch (err) {
      console.warn(`[lab] notifications update failed: ${err instanceof Error ? err.message : String(err)}`);
      setError(t('lab.notifications.updateFailed'));
    } finally {
      setBusy(null);
    }
  };

  const unread = rows.filter((row) => !row.is_read);
  const shown = filter === 'unread' ? unread : rows;

  return (
    <div className="space-y-4" data-testid="lab-notifications-page">
      {error ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
          <span>{error}</span>
          <button type="button" className="font-semibold underline" onClick={() => void load()}>
            {t('lab.frame.retry')}
          </button>
        </div>
      ) : null}

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" data-testid="notifications-summary">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-medium text-slate-500">{t('lab.notifications.unreadTitle')}</p>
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
              {t('lab.notifications.refresh')}
            </button>
            <button
              type="button"
              disabled={unread.length === 0 || busy !== null}
              onClick={() => void change(unread.map((row) => row.id), 'all', { is_read: true })}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === 'all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t('lab.notifications.markAllRead')}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" aria-labelledby="lab-notifications-list">
        <div className="mb-4 flex items-center gap-2">
          <Bell className="h-4 w-4 text-indigo-600" aria-hidden="true" />
          <h2 id="lab-notifications-list" className="text-base font-semibold text-slate-900">
            {t('lab.notifications.listTitle')}
          </h2>
        </div>

        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('lab.notifications.filter')}>
          {(['all', 'unread'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                filter === value ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {value === 'all'
                ? t('lab.notifications.filterAll')
                : t('lab.notifications.filterUnread', { count: unread.length })}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-400" role="status">
            {t('lab.notifications.loading')}
          </p>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-200 py-12 text-center">
            <Bell className="h-8 w-8 text-slate-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-slate-600">
              {filter === 'unread' ? t('lab.notifications.emptyUnread') : t('lab.notifications.empty')}
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">{t('lab.notifications.emptyHint')}</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {shown.map((row) => {
              const path = safePortalActionPath('lab', row.action_url);
              const title = titleFor(t, row.title);
              return (
                <li
                  key={row.id}
                  data-testid="notification-row"
                  className={`rounded-2xl border p-4 ${row.is_read ? 'border-slate-200 bg-slate-50' : 'border-indigo-200 bg-indigo-50/50'}`}
                >
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">{title}</p>
                        {row.is_read ? null : (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                            {t('lab.notifications.unreadBadge')}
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
                            if (!row.is_read) void change([row.id], row.id, { is_read: true });
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
                        >
                          {t('lab.notifications.open')}
                        </Link>
                      ) : null}
                      {row.is_read ? null : (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void change([row.id], row.id, { is_read: true })}
                          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {busy === row.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <CheckCheck className="h-4 w-4" aria-hidden="true" />
                          )}
                          {t('lab.notifications.markRead')}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void change([row.id], `dismiss-${row.id}`, { is_deleted: true })}
                        aria-label={t('lab.notifications.dismissLabel', { title })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 disabled:opacity-60"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                        {t('lab.notifications.dismiss')}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
