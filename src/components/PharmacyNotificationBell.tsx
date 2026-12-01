import { Bell } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePharmacyUnreadNotifications } from '../hooks/use-pharmacy-notifications';
import { formatLocaleDigits } from '../lib/i18n-ui';

/** QA-315: the pharmacy bell: a link to Notifications with the unread count (it did nothing before QA-308). */
export const PharmacyNotificationBell = () => {
  const { t, i18n } = useTranslation('common');
  const location = useLocation();
  const unread = usePharmacyUnreadNotifications() ?? 0;
  const label = unread
    ? t('pharmacy.notifications.bellUnread', { count: unread, defaultValue: 'Notifications, {{count}} unread' })
    : t('pharmacy.notifications.title', { defaultValue: 'Notifications' });
  const current = location.pathname === '/pharmacy/notifications';
  return (
    <Link
      to="/pharmacy/notifications"
      aria-label={label}
      title={label}
      aria-current={current ? 'page' : undefined}
      data-testid="pharmacy-bell"
      className={`relative rounded-lg p-2 transition hover:bg-slate-100 ${current ? 'bg-emerald-50 text-emerald-700' : 'text-slate-500'}`}
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      {unread > 0 ? (
        <span
          className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white"
          aria-hidden="true"
        >
          {unread > 99 ? '99+' : formatLocaleDigits(unread, i18n.language)}
        </span>
      ) : null}
    </Link>
  );
};

/**
 * QA-316: the same unread count as a menu badge (Notifications in the Account section). Renders
 * nothing when there is nothing unread.
 */
export const PharmacyUnreadNotificationsBadge = ({ className }: { className: string }) => {
  const { i18n } = useTranslation('common');
  const unread = usePharmacyUnreadNotifications() ?? 0;
  if (unread <= 0) return null;
  return (
    <span className={className} data-testid="nav-notifications-badge">
      {unread > 99 ? '99+' : formatLocaleDigits(unread, i18n.language)}
    </span>
  );
};
