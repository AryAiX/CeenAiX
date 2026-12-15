import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CheckCheck, ChevronRight, Clock, Loader2, RefreshCcw, X } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { DateTile } from '../../components/patient-ui/DateTile';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { EmptyInline } from '../../components/patient-ui/SectionParts';
import { ui } from '../../components/patient-ui/ui';
import { usePatientNotifications } from '../../hooks';
import type { PatientDerivedNotification } from '../../hooks/use-patient-notifications';
import { useAuth } from '../../lib/auth-context';
import { safePortalActionPath } from '../../lib/notification-links';
import { dateTimeFormatWithNumerals, formatLocaleDigits, formatRelativeTime, resolveLocale } from '../../lib/i18n-ui';
import { stripEmoji } from '../../lib/strip-emoji';
import { supabase } from '../../lib/supabase';
import { useAppLook } from '../../lib/app-look';
import type { Notification } from '../../types';

type NotificationFilter = 'all' | 'unread' | 'appointment' | 'medication' | 'lab_result';

/** Box around each part of the page (patient redesign 2026-12): white, radius 20, thin edge, light shadow. */
const BOX = ui.card;

const TYPE_STYLE: Record<Notification['type'], { icon: ToneIconName; hue: ToneHue }> = {
  appointment: { icon: 'calendar', hue: 'teal' },
  medication: { icon: 'pill', hue: 'amber' },
  lab_result: { icon: 'lab', hue: 'violet' },
  system: { icon: 'bell', hue: 'slate' },
  alert: { icon: 'bell', hue: 'slate' },
};

const DERIVED_STYLE: Record<Exclude<PatientDerivedNotification['kind'], 'upcoming_appointment'>, { icon: ToneIconName; hue: ToneHue }> = {
  message: { icon: 'chat', hue: 'sky' },
  lab_result: { icon: 'lab', hue: 'violet' },
};

/**
 * General notices are filed without a section, so they would all show the bell.
 * When such a notice leads to a section's page, it shows that section's icon instead (display only).
 */
const LINK_STYLE: { path: string; icon: ToneIconName; hue: ToneHue }[] = [
  { path: '/patient/prescriptions', icon: 'pill', hue: 'amber' },
  { path: '/patient/lab-results', icon: 'lab', hue: 'violet' },
  { path: '/patient/appointments', icon: 'calendar', hue: 'teal' },
  { path: '/patient/messages', icon: 'chat', hue: 'sky' },
  { path: '/patient/insurance', icon: 'shield', hue: 'navy' },
];

const styleFor = (notification: Notification, byLink: boolean) => {
  const byType = TYPE_STYLE[notification.type];
  if (!byLink) return byType ?? TYPE_STYLE.system;
  if (byType && notification.type !== 'system' && notification.type !== 'alert') return byType;
  const link = notification.action_url ?? '';
  return LINK_STYLE.find((entry) => link.startsWith(entry.path)) ?? byType ?? TYPE_STYLE.system;
};

const isSameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();

/**
 * Box title with its short note on the same line (approved option B, 2026-12-07):
 * no icon tile (the bell repeated the top bar) and no description line underneath.
 */
const BoxHeader = ({ title, meta }: { title: string; meta: string }) => (
  <div className="mb-2.5 flex items-baseline gap-2.5">
    <h2 className={ui.sectionTitle}>{title}</h2>
    <span className="ms-auto whitespace-nowrap text-[13px] font-semibold text-slate-500">{meta}</span>
  </div>
);

export const PatientNotifications: React.FC = () => {
  const appLook = useAppLook();
  // Phone app only (Parnia's review #12, #13); the website keeps design-principles' look.
  const appMode = appLook.app;
  const { t, i18n } = useTranslation('common');
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientNotifications(user?.id);
  useEffect(() => {
    if (error) console.error('[PatientNotifications] notifications failed to load:', error);
  }, [error]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>('all');
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  // Rows change on screen at once (fade out / turn read); the reload then runs quietly in the background.
  const [leavingIds, setLeavingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());
  const addTo = (setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>, ids: string[]) =>
    setter((previous) => new Set([...previous, ...ids]));

  const storedNotifications = useMemo(
    () =>
      (data?.notifications ?? [])
        .filter((n) => !hiddenIds.has(n.id))
        .map((n) => (readIds.has(n.id) && !n.is_read ? { ...n, is_read: true } : n)),
    [data?.notifications, hiddenIds, readIds]
  );

  const filteredNotifications = useMemo(() => {
    if (notificationFilter === 'all') return storedNotifications;
    if (notificationFilter === 'unread') return storedNotifications.filter((n) => !n.is_read);
    return storedNotifications.filter((n) => n.type === notificationFilter);
  }, [storedNotifications, notificationFilter]);

  const markRead = async (notificationId: string) => {
    if (!user?.id) return;
    setBusyId(notificationId);
    setActionError(null);
    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', notificationId)
      .eq('user_id', user.id);

    setBusyId(null);

    if (updateError) {
      // QA-566: a plain message for the patient; the database error only goes to the console.
      console.error('[PatientNotifications] update failed:', updateError);
      setActionError(t('patient.notifications.updateError'));
      return;
    }
    addTo(setReadIds, [notificationId]);
    refetch();
  };

  const markAllRead = async () => {
    if (!user?.id) return;
    setBusyId('all');
    setActionError(null);
    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', user.id)
      .eq('is_read', false);

    setBusyId(null);

    if (updateError) {
      // QA-566: a plain message for the patient; the database error only goes to the console.
      console.error('[PatientNotifications] update failed:', updateError);
      setActionError(t('patient.notifications.updateError'));
      return;
    }
    addTo(setReadIds, storedNotifications.filter((n) => !n.is_read).map((n) => n.id));
    refetch();
  };

  const handleDismiss = async (notificationId: string) => {
    if (!user?.id) return;
    setDismissingId(notificationId);
    setActionError(null);
    const { error: deleteError } = await supabase
      .from('notifications')
      .update({ is_deleted: true })
      .eq('id', notificationId)
      .eq('user_id', user.id);

    setDismissingId(null);

    if (deleteError) {
      console.error('[PatientNotifications] dismiss failed:', deleteError);
      setActionError(t('patient.notifications.dismissError'));
      return;
    }
    // Short fade, then the row is gone; no page reload flash (rezhina 2026-12-07).
    addTo(setLeavingIds, [notificationId]);
    window.setTimeout(() => {
      addTo(setHiddenIds, [notificationId]);
      refetch();
    }, 200);
  };

  const titleBlock = (
    <div className="min-w-0">
      <h1 className={ui.pageTitle}>{t('patient.notifications.title')}</h1>
      <p className={ui.pageSubtitle}>
        {t('patientUi.notifications.subtitleShort', { defaultValue: 'Updates from your care team, all in one place.' })}
      </p>
    </div>
  );

  // Skeleton only on the first load; later reloads keep the page on screen.
  if (loading && !data) {
    return (
      <div className="mx-auto w-full max-w-6xl pb-6 lg:pb-24">
        {titleBlock}
        <div className="mt-4 space-y-4">
          <Skeleton className="h-16 w-full rounded-[20px]" />
          <Skeleton className="h-56 w-full rounded-[20px]" />
          <Skeleton className="h-72 w-full rounded-[20px]" />
        </div>
      </div>
    );
  }

  const unreadCount = storedNotifications.filter((notification) => !notification.is_read).length;
  const liveAttentionItems = data?.derivedNotifications ?? [];
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);

  const countFor = (value: NotificationFilter) =>
    value === 'all'
      ? storedNotifications.length
      : value === 'unread'
        ? unreadCount
        : storedNotifications.filter((n) => n.type === value).length;

  const typeLabel = (type: Notification['type']) =>
    type === 'appointment'
      ? t('patient.notifications.filterAppointment', { defaultValue: 'Appointments' })
      : type === 'medication'
        ? t('patient.notifications.filterMedication', { defaultValue: 'Medications' })
        : type === 'lab_result'
          ? t('patient.notifications.filterLabResult', { defaultValue: 'Lab results' })
          : null;

  const filterOptions: { value: NotificationFilter; label: string }[] = [
    { value: 'all', label: t('patient.notifications.filterAll', { defaultValue: 'All' }) },
    { value: 'unread', label: t('patient.notifications.filterUnread', { defaultValue: 'Unread' }) },
    { value: 'appointment', label: t('patient.notifications.filterAppointment', { defaultValue: 'Appointments' }) },
    { value: 'medication', label: t('patient.notifications.filterMedication', { defaultValue: 'Medications' }) },
    { value: 'lab_result', label: t('patient.notifications.filterLabResult', { defaultValue: 'Lab results' }) },
  ];

  const visitWhen = (iso: string) => {
    const date = new Date(iso);
    const gap = Math.round(
      (new Date(date.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000
    );
    const day =
      gap <= 0
        ? t('patientUi.when.today', { defaultValue: 'Today' })
        : gap === 1
          ? t('patientUi.when.tomorrow', { defaultValue: 'Tomorrow' })
          : date.toLocaleDateString(resolveLocale(i18n.language), dateTimeFormatWithNumerals(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' }));
    const time = date.toLocaleTimeString(resolveLocale(i18n.language), dateTimeFormatWithNumerals(i18n.language, { hour: 'numeric', minute: '2-digit' }));
    return `${day} · ${time}`;
  };

  const summaryButtons = (
    <>
      <button type="button" onClick={() => void refetch()} className={`${ui.btnSmallSecondary} px-2.5 max-[374px]:px-2`}>
        <RefreshCcw className="h-4 w-4" />
        <span>{t('patient.notifications.refresh')}</span>
      </button>
      <button
        type="button"
        onClick={() => void markAllRead()}
        disabled={busyId === 'all' || unreadCount === 0}
        className={`${ui.btnSmallPrimary} px-2.5 max-[374px]:px-2`}
      >
        {busyId === 'all' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}
        <span>
          {busyId === 'all'
            ? t('patient.notifications.markingAllRead', { defaultValue: 'Marking...' })
            : t('patient.notifications.markAllRead')}
        </span>
      </button>
    </>
  );

  // Small label instead of a big number in its own box (approved option B, 2026-12-07).
  const unreadLabel = (
    <span
      className={`inline-flex min-h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold ${
        unreadCount > 0 ? 'bg-[#EAF5FB] text-[#0A6A96]' : 'bg-slate-100 text-slate-600'
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-[7px] w-[7px] rounded-full ${unreadCount > 0 ? 'bg-[#0A6A96]' : 'bg-slate-400'}`}
      />
      {unreadCount > 0
        ? `${digits(unreadCount)} ${t('patientUi.notifications.unread', { defaultValue: 'unread' })}`
        : t('patientUi.notifications.allRead', { defaultValue: 'All read' })}
    </span>
  );

  // ---------- What needs your attention ----------
  const attentionRows = liveAttentionItems.map((item, index) => {
    const previous = liveAttentionItems[index - 1];
    if (item.kind === 'upcoming_appointment') {
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => navigate(item.actionUrl)}
          className="mb-1 flex w-full items-center gap-3 rounded-[14px] border border-[#E8EDF3] bg-white p-2.5 text-start outline-none transition hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7]"
        >
          <DateTile date={new Date(item.createdAt)} language={i18n.language} size="sm" />
          <span className="min-w-0 flex-1">
            <b className="block text-base font-bold leading-[1.3] text-slate-900 [text-wrap:balance]">{item.title}</b>
            <span className="block truncate text-sm text-slate-600">{item.body}</span>
            <em className="mt-0.5 inline-flex items-center gap-[5px] text-[13px] font-bold not-italic text-teal-700">
              <Clock className="h-[13px] w-[13px]" />
              {visitWhen(item.createdAt)}
            </em>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 self-center text-slate-400 rtl:rotate-180" />
        </button>
      );
    }
    const style = DERIVED_STYLE[item.kind];
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => navigate(item.actionUrl)}
        className={`flex w-full items-start gap-3 p-3.5 text-start outline-none transition hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
          previous && previous.kind !== 'upcoming_appointment' ? 'border-t border-[#EEF2F6]' : ''
        }`}
      >
        <ToneIcon name={style.icon} hue={style.hue} size={40} flat plain={appLook.look} />
        <span className="min-w-0 flex-1">
          <b className="block text-base font-bold leading-[1.3] text-slate-900">{item.title}</b>
          <span className="mt-0.5 block text-sm leading-[1.45] text-slate-600">
            <bdi>{item.body}</bdi>
          </span>
          <em className="mt-1.5 inline-flex items-center gap-[5px] text-[13px] font-semibold not-italic text-slate-500">
            <Clock className="h-[13px] w-[13px]" />
            {formatRelativeTime(t, item.createdAt)}
          </em>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 self-center text-slate-400 rtl:rotate-180" />
      </button>
    );
  });

  const siteAttentionBox = (
    <section className={BOX}>
      <BoxHeader
        title={t('patient.notifications.liveAttention')}
        meta={t('patientUi.notifications.attentionHintShort', { defaultValue: 'Next 2 days' })}
      />
      {liveAttentionItems.length === 0 ? (
        <div className="flex items-start gap-3 rounded-[14px] bg-slate-50 p-3.5 ring-1 ring-inset ring-[#E8EDF3]">
          <ToneIcon name="bell" hue="navy" size={32} flat plain={appLook.look} />
          <div>
            <b className="block text-base font-bold text-slate-900">
              {t('patientUi.notifications.allCaughtUp', { defaultValue: "You're all caught up" })}
            </b>
            <p className="text-sm text-slate-500">{t('patient.notifications.noLiveAttention')}</p>
          </div>
        </div>
      ) : (
        <div>{attentionRows}</div>
      )}
    </section>
  );

  // Phone app (Parnia's review #12): the box never says "all caught up" while unread items wait. With nothing coming
  // up in the next 2 days it lists the unread notifications instead (newest first, up to 3); with neither, it is not shown.
  const unreadForAttention = appMode ? storedNotifications.filter((notification) => !notification.is_read).slice(0, 3) : [];
  const unreadAttentionRows = unreadForAttention.map((notification, index) => {
    const style = styleFor(notification, appLook.look);
    return (
      <button
        key={notification.id}
        type="button"
        onClick={() => {
          void markRead(notification.id);
          // QA-565 (A-004): only follow a stored link when it is a /patient/... path.
          const path = safePortalActionPath('patient', notification.action_url);
          if (path) navigate(path);
        }}
        className={`flex w-full items-start gap-3 p-3.5 text-start outline-none transition hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
          index > 0 ? 'border-t border-[#EEF2F6]' : ''
        }`}
      >
        <ToneIcon name={style.icon} hue={style.hue} size={40} flat plain={appLook.look} />
        <span className="min-w-0 flex-1">
          <b className="block whitespace-pre-line text-base font-bold leading-[1.3] text-slate-900">{stripEmoji(notification.title)}</b>
          {notification.body ? (
            <span className="mt-0.5 block whitespace-pre-line text-sm leading-[1.45] text-slate-600">
              <bdi>{notification.body}</bdi>
            </span>
          ) : null}
          <em className="mt-1.5 inline-flex items-center gap-[5px] text-[13px] font-semibold not-italic text-slate-500">
            <Clock className="h-[13px] w-[13px]" />
            {formatRelativeTime(t, notification.created_at)}
          </em>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 self-center text-slate-400 rtl:rotate-180" />
      </button>
    );
  });
  const appAttentionBox =
    liveAttentionItems.length === 0 && unreadForAttention.length === 0 ? null : (
      <section className={BOX}>
        <BoxHeader
          title={t('patient.notifications.liveAttention')}
          meta={
            liveAttentionItems.length > 0
              ? t('patientUi.notifications.attentionHintShort', { defaultValue: 'Next 2 days' })
              : t('patient.notifications.filterUnread', { defaultValue: 'Unread' })
          }
        />
        <div>{liveAttentionItems.length > 0 ? attentionRows : unreadAttentionRows}</div>
      </section>
    );
  const attentionBox = appMode ? appAttentionBox : siteAttentionBox;

  // ---------- Notification log ----------
  const segButton = (option: { value: NotificationFilter; label: string }) => {
    const active = notificationFilter === option.value;
    return (
      <button
        key={option.value}
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => setNotificationFilter(option.value)}
        className={`min-h-[40px] flex-auto whitespace-nowrap rounded-[11px] px-2.5 max-[374.98px]:px-1.5 text-sm font-semibold transition ${
          active ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-600 hover:bg-white/70'
        }`}
      >
        {option.label}{' '}
        <span className={`ms-0.5 text-[13px] font-bold ${active ? 'text-white/75' : 'text-slate-500'}`}>
          {digits(countFor(option.value))}
        </span>
      </button>
    );
  };

  const typeFilterActive = !['all', 'unread'].includes(notificationFilter);
  const filters = (
    <>
      <div
        role="tablist"
        aria-label={t('patientUi.notifications.filterLabel', { defaultValue: 'Filter notifications' })}
        className="mb-2.5 hidden gap-1 rounded-[14px] bg-slate-100 p-1 sm:flex"
      >
        {filterOptions.map(segButton)}
      </div>
      <div className="mb-2.5 flex gap-2 sm:hidden">
        <div role="tablist" className="flex shrink-0 gap-1 rounded-[14px] bg-slate-100 p-1">
          {filterOptions.slice(0, 2).map(segButton)}
        </div>
        <div className="relative min-w-0 flex-1">
          <select
            aria-label={t('patientUi.notifications.typeLabel', { defaultValue: 'Type' })}
            value={typeFilterActive ? notificationFilter : 'all'}
            onChange={(event) => setNotificationFilter(event.target.value as NotificationFilter)}
            className={`${ui.select} max-[374.98px]:!pe-7 max-[374.98px]:!ps-2.5 ${typeFilterActive ? '!border-slate-800 font-semibold' : ''}`}
          >
            <option value="all">{t('patientUi.notifications.allTypes', { defaultValue: 'All types' })}</option>
            {filterOptions.slice(2).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({digits(countFor(option.value))})
              </option>
            ))}
          </select>
        </div>
      </div>
    </>
  );

  // Same empty-state look as every other page (review 6A), in CeenAiX ocean blue.
  const emptyState = (title: string, body: string) => <EmptyInline icon="bell" tone="ocean" art="bell" title={title} body={body} />;

  const renderNotification = (notification: Notification, withDivider: boolean) => {
    const style = styleFor(notification, appLook.look);
    const tag = typeLabel(notification.type);
    const unread = !notification.is_read;
    return (
      <article
        key={notification.id}
        className={`relative grid ${appLook.look ? 'grid-cols-[24px_minmax(0,1fr)]' : 'grid-cols-[40px_minmax(0,1fr)]'} gap-x-3 py-3.5 pe-0.5 ps-3.5 transition-opacity duration-200 motion-reduce:transition-none ${
          withDivider ? 'border-t border-[#EEF2F6]' : ''
        } ${leavingIds.has(notification.id) ? 'pointer-events-none opacity-0' : ''}`}
      >
        {/* Phone app (Parnia's review #13): one dot marks an unread item (no "Unread" tag, no count in the header) */}
        {unread && appMode ? (
          <span
            role="img"
            aria-label={t('patient.notifications.unreadBadge')}
            className="absolute start-0 top-[30px] h-2 w-2 rounded-full bg-[#0A6A96]"
          />
        ) : unread ? (
          <span
            aria-hidden="true"
            className="absolute bottom-3.5 start-0 top-3.5 w-[3px] rounded-[3px] bg-gradient-to-b from-blue-600 to-cyan-500"
          />
        ) : null}
        <ToneIcon name={style.icon} hue={style.hue} size={40} flat plain={appLook.look} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="whitespace-pre-line text-base font-bold text-slate-900">{stripEmoji(notification.title)}</p>
            {unread && !appMode ? (
              <span className="inline-flex items-center rounded-full bg-gradient-to-r from-blue-50 to-cyan-50 px-2.5 py-[3px] text-[13px] font-semibold text-cyan-700">
                {t('patient.notifications.unreadBadge')}
              </span>
            ) : null}
          </div>
          {notification.body ? (
            <p className="mt-[3px] whitespace-pre-line text-sm leading-normal text-slate-700">
              <bdi>{notification.body}</bdi>
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-[5px] text-[13px] font-semibold text-slate-600">
              <Clock className="h-3.5 w-3.5" />
              {formatRelativeTime(t, notification.created_at)}
              {tag ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[13px] font-bold text-slate-700">{tag}</span>
                </>
              ) : null}
            </span>
            <div className="flex w-full items-center gap-1.5 pt-1 sm:ms-auto sm:w-auto sm:pt-0">
              {safePortalActionPath('patient', notification.action_url) ? (
                <button
                  type="button"
                  onClick={() => navigate(safePortalActionPath('patient', notification.action_url) ?? '/patient/dashboard')}
                  className={ui.btnSmallSecondary}
                >
                  {t('patient.notifications.open')}
                </button>
              ) : null}
              {unread ? (
                <button
                  type="button"
                  onClick={() => void markRead(notification.id)}
                  disabled={busyId === notification.id}
                  className={ui.btnSmallPrimary}
                >
                  {busyId === notification.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCheck className="h-4 w-4" />
                  )}
                  <span>{t('patient.notifications.markRead')}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleDismiss(notification.id)}
                disabled={dismissingId === notification.id}
                className="ms-auto inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-[14px] px-2.5 text-sm font-semibold text-slate-500 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-60 sm:ms-0"
                title={t('patient.notifications.dismiss', { defaultValue: 'Dismiss' })}
                aria-label={t('patient.notifications.dismiss', { defaultValue: 'Dismiss' })}
              >
                {dismissingId === notification.id ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin" />
                ) : (
                  <X className="h-[18px] w-[18px]" />
                )}
                <span className="hidden sm:inline">{t('patient.notifications.dismiss', { defaultValue: 'Dismiss' })}</span>
              </button>
            </div>
          </div>
        </div>
      </article>
    );
  };

  let logBody: React.ReactNode;
  if (storedNotifications.length === 0) {
    logBody = emptyState(
      t('patientUi.notifications.emptyTitle', { defaultValue: 'No notifications yet' }),
      t('patient.notifications.emptyLog')
    );
  } else if (filteredNotifications.length === 0) {
    logBody =
      notificationFilter === 'unread'
        ? emptyState(
            t('patientUi.notifications.noUnreadTitle', { defaultValue: 'No unread notifications' }),
            t('patientUi.notifications.noUnreadBody', { defaultValue: 'You have read everything.' })
          )
        : emptyState(
            t('patientUi.notifications.filterEmptyTitle', { defaultValue: 'Nothing here right now' }),
            t('patientUi.notifications.filterEmptyBody', { defaultValue: 'Try another filter to see the rest of your log.' })
          );
  } else {
    const now = new Date();
    const groups = [
      {
        key: 'today',
        label: t('patientUi.when.today', { defaultValue: 'Today' }),
        items: filteredNotifications.filter((n) => isSameDay(new Date(n.created_at), now)),
      },
      {
        key: 'earlier',
        label: t('patientUi.notifications.earlier', { defaultValue: 'Earlier' }),
        items: filteredNotifications.filter((n) => !isSameDay(new Date(n.created_at), now)),
      },
    ].filter((group) => group.items.length > 0);
    logBody = groups.map((group) => (
      <div key={group.key}>
        <div className="mx-0.5 mb-1.5 mt-3 flex items-center gap-2.5 text-[13px] font-bold text-slate-500 after:h-px after:flex-1 after:bg-gradient-to-r after:from-slate-200 after:to-transparent rtl:after:bg-gradient-to-l">
          {group.label}
        </div>
        {group.items.map((notification, index) => renderNotification(notification, index > 0))}
      </div>
    ));
  }

  const logBox = (
    <section className={BOX}>
      <BoxHeader
        title={t('patient.notifications.logTitle')}
        meta={t('patientUi.notifications.logHintShort', { defaultValue: 'Newest first' })}
      />
      {filters}
      {logBody}
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-6xl pb-6 lg:pb-24">
      {/* Phone: title, then a slim summary card. Desktop: summary sits beside the title. */}
      <div className="lg:mb-[18px] lg:flex lg:items-end lg:justify-between lg:gap-4">
        {titleBlock}
        <div className="hidden shrink-0 items-center gap-2 lg:flex">
          {appMode ? null : unreadLabel}
          {summaryButtons}
        </div>
      </div>
      {/* Phone: one slim line under the title, with no box around it (approved option B, 2026-12-07). */}
      <div className="mb-3.5 mt-3 flex items-center gap-2 max-[374px]:gap-1.5 lg:hidden">
        {appMode ? null : unreadLabel}
        <span className="flex-1" />
        {summaryButtons}
      </div>

      {error ? (
        <div role="alert" className="mb-3 rounded-[14px] border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-700">
          {t('patient.notifications.loadError')}
          <button type="button" onClick={refetch} className="ms-2 font-semibold underline">
            {t('shared.retry')}
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div role="alert" className="mb-3 rounded-[14px] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {actionError}
        </div>
      ) : null}

      <div
        className={`space-y-3.5 lg:grid lg:items-start lg:gap-7 lg:space-y-0 ${
          attentionBox ? 'lg:grid-cols-[minmax(0,1fr)_360px]' : 'lg:grid-cols-1'
        }`}
      >
        {attentionBox ? <div className="lg:order-2">{attentionBox}</div> : null}
        <div className="lg:order-1">{logBox}</div>
      </div>
    </div>
  );
};
