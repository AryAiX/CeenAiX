import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth-context';
import { countUnreadMessages, countUnreadNotifications } from '../../lib/clinic-unread-messages';
import { loadClinicTodayStats } from '../../lib/clinic-dashboard';
import { MESSAGES_READ_EVENT, NOTIFICATIONS_CHANGED_EVENT } from '../../lib/notification-events';
import ClinicSidebar from './ClinicSidebar';
import ClinicTopBar from './ClinicTopBar';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { BarChart2, Bell, CalendarDays, DollarSign, LayoutDashboard, LogOut, MessageSquare, Settings, Stethoscope, UserCog, Users, type LucideIcon } from 'lucide-react';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { isDhaLicenceBadgeVisible } from '../../lib/dha-licence';
import ClinicSignOutDialog from './ClinicSignOutDialog';
import ClinicDashboard from './ClinicDashboard';
import ClinicDoctors from './ClinicDoctors';
import ClinicAppointments from './ClinicAppointments';
import ClinicPatients from './ClinicPatients';
import ClinicPricing from './ClinicPricing';
import ClinicAnalytics from './ClinicAnalytics';
import ClinicMessages from './ClinicMessages';
import ClinicNotifications from './ClinicNotifications';
import ClinicSettings from './ClinicSettings';
import ClinicTeam from './ClinicTeam';

type ClinicPage = 'dashboard' | 'doctors' | 'appointments' | 'patients' | 'pricing' | 'analytics' | 'messages' | 'notifications' | 'team' | 'settings';

export interface ClinicPortalMeta {
  facilityName: string;
  facilityAddress: string;
  /** QA-238: CeenAiX recorded the clinic licence as active and it has not expired */
  dhaLicensed: boolean;
  userName: string;
  /** QA-240: the stored portal role (clinic_admin, …); the top bar shows it translated */
  userRole: string | null;
  pendingDoctors: number;
  todayApptCount: number;
  todayConfirmedCount: number;
  /** QA-239: estimated fees of today's completed visits; null when no fee is set */
  todayFees: number | null;
  unreadMessages: number;
  unreadNotifications: number;
}

const defaultMeta: ClinicPortalMeta = {
  facilityName: '',
  facilityAddress: '',
  dhaLicensed: false,
  userName: '',
  userRole: null,
  pendingDoctors: 0,
  todayApptCount: 0,
  todayConfirmedCount: 0,
  todayFees: null,
  unreadMessages: 0,
  unreadNotifications: 0,
};

// QA-250: icons and the same badges as the sidebar (the phone menu showed text only, so unread
// messages, notifications and doctors waiting for approval were invisible on phones)
const mobileNavItems: Array<{ page: ClinicPage; href: string; icon: LucideIcon; badge?: (meta: ClinicPortalMeta) => number; badgeColor?: string; adminOnly?: boolean }> = [
  { page: 'dashboard', href: '/clinic/dashboard', icon: LayoutDashboard },
  { page: 'doctors', href: '/clinic/doctors', icon: Stethoscope, badge: (m) => m.pendingDoctors, badgeColor: 'bg-amber-500' },
  { page: 'appointments', href: '/clinic/appointments', icon: CalendarDays, badge: (m) => m.todayApptCount, badgeColor: 'bg-teal-500' },
  { page: 'patients', href: '/clinic/patients', icon: Users },
  { page: 'pricing', href: '/clinic/pricing', icon: DollarSign },
  { page: 'messages', href: '/clinic/messages', icon: MessageSquare, badge: (m) => m.unreadMessages, badgeColor: 'bg-blue-500' },
  { page: 'notifications', href: '/clinic/notifications', icon: Bell, badge: (m) => m.unreadNotifications, badgeColor: 'bg-red-500' },
  { page: 'analytics', href: '/clinic/analytics', icon: BarChart2 },
  // QA-620 (B-C04): the team page is for the clinic admin only.
  { page: 'team', href: '/clinic/team', icon: UserCog, adminOnly: true },
  { page: 'settings', href: '/clinic/settings', icon: Settings },
];

function getPageFromPath(path: string): ClinicPage {
  if (path.includes('/clinic/doctors'))      return 'doctors';
  if (path.includes('/clinic/appointments')) return 'appointments';
  if (path.includes('/clinic/patients'))     return 'patients';
  if (path.includes('/clinic/pricing'))      return 'pricing';
  if (path.includes('/clinic/analytics'))    return 'analytics';
  if (path.includes('/clinic/messages'))     return 'messages';
  if (path.includes('/clinic/notifications')) return 'notifications';
  if (path.includes('/clinic/team'))         return 'team';
  if (path.includes('/clinic/settings'))     return 'settings';
  return 'dashboard';
}

export default function ClinicPortal() {
  const { user } = useAuth();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [portalMeta, setPortalMeta] = useState<ClinicPortalMeta>(defaultMeta);
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const page = getPageFromPath(location.pathname);
  const { t, i18n } = useTranslation();

  // QA-238: titles and subtitles in the UI language; the Dashboard subtitle used to name
  // "Al Noor Medical Center" for every clinic
  const meta = {
    title: t(`clinic.portalPage.titles.${page}`),
    subtitle: t(`clinic.portalPage.subtitles.${page}`, { name: portalMeta.facilityName || t('clinic.facilityFallback') }),
  };

  useEffect(() => {
    if (!user?.id) return;

    void (async () => {
      try {
        const { data: memberData } = await supabase
          .from('clinic_portal_members')
          .select('facility_id, portal_role')
          .eq('user_id', user.id)
          .eq('is_active', true)
          .maybeSingle();

        if (!memberData?.facility_id) return;
        const facilityId = memberData.facility_id;
        setFacilityId(facilityId);

        const { data: facilityData } = await supabase
          .from('facilities')
          .select('name, address, dha_status, license_expiry')
          .eq('id', facilityId)
          .maybeSingle();

        const { data: profileData } = await supabase
          .from('user_profiles')
          .select('full_name')
          .eq('user_id', user.id)
          .maybeSingle();

        setPortalMeta(previous => ({
          ...previous,
          facilityName: facilityData?.name ?? '',
          facilityAddress: facilityData?.address ?? '',
          // only CeenAiX can set dha_status (QA-230)
          dhaLicensed: isDhaLicenceBadgeVisible(facilityData?.dha_status, facilityData?.license_expiry),
          userName: profileData?.full_name ?? '',
          userRole: memberData.portal_role ?? null,
          // QA-220 / QA-224 / QA-239: counts are kept up to date by the effect below
        }));
      } catch (err) {
        console.warn('[ClinicPortal] Failed to load portal meta:', err);
      }
    })();
  }, [user?.id]);

  // QA-220 / QA-224 / QA-239: the badges and the sidebar's "TODAY" numbers used to be counted once at
  // login. They now reload when you move to another page, when messages are marked as read, and when
  // notifications change (marked read, all read, dismissed).
  useEffect(() => {
    if (!user?.id) return;
    const userId = user.id;
    let cancelled = false;
    const refresh = () => {
      countUnreadMessages(supabase, userId)
        .then(count => {
          if (!cancelled) setPortalMeta(previous => ({ ...previous, unreadMessages: count }));
        })
        .catch(err => console.warn('[ClinicPortal] Failed to count unread messages:', err));
      countUnreadNotifications(supabase, userId)
        .then(count => {
          if (!cancelled) setPortalMeta(previous => ({ ...previous, unreadNotifications: count }));
        })
        .catch(err => console.warn('[ClinicPortal] Failed to count unread notifications:', err));
      if (facilityId) {
        loadClinicTodayStats(supabase, facilityId)
          .then(stats => {
            if (!cancelled) setPortalMeta(previous => ({ ...previous, ...stats }));
          })
          .catch(err => console.warn("[ClinicPortal] Failed to count today's visits:", err));
      }
    };
    refresh();
    window.addEventListener(MESSAGES_READ_EVENT, refresh);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(MESSAGES_READ_EVENT, refresh);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    };
  }, [user?.id, facilityId, location.pathname]);

  return (
    // QA-241: the whole portal follows the UI language's direction (right to left in Arabic)
    // QA-245: "relative" here and on <main> keeps hidden screen-reader labels (sr-only, position
    // absolute) inside the scrolling area. Without it they were placed against the whole page, which
    // made the page itself taller: a second scroll bar and an empty white area at the bottom.
    <div className="relative h-screen bg-slate-50 flex overflow-hidden" dir={i18n.dir()}>
      <div className="hidden lg:block">
        <ClinicSidebar isCollapsed={isCollapsed} onToggleCollapse={() => setIsCollapsed(c => !c)} activeTab={page} meta={portalMeta} />
      </div>
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {page !== 'messages' && <ClinicTopBar title={meta.title} subtitle={meta.subtitle} meta={portalMeta} />}
        <nav aria-label={t('clinic.portalPage.menuLabel')} className="lg:hidden flex shrink-0 items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          {/* QA-242: on phones the sidebar is hidden and Messages has no top bar.
              QA-247: the other pages already show the toggle in the top bar, so only Messages gets it here. */}
          {page === 'messages' && <LanguageSwitcher dense variant="light" className="shrink-0" />}
          {/* QA-248: same reason for Sign Out (elsewhere it is in the top bar's account menu) */}
          {page === 'messages' && (
            <button
              type="button"
              onClick={() => setConfirmSignOut(true)}
              aria-label={t('clinic.portalPage.signOut')}
              data-testid="clinic-mobile-signout"
              className="inline-flex shrink-0 items-center rounded-full bg-slate-100 p-2 text-slate-600 hover:bg-red-50 hover:text-red-600"
            >
              <LogOut size={14} className="rtl:rotate-180" aria-hidden="true" />
            </button>
          )}
          {mobileNavItems.filter((item) => !item.adminOnly || portalMeta.userRole === 'clinic_admin').map((item) => {
            const active = page === item.page;
            const Icon = item.icon;
            const badge = item.badge?.(portalMeta) ?? 0;
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => navigate(item.href)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-teal-50 hover:text-teal-700'
                }`}
              >
                <Icon size={14} className="shrink-0" aria-hidden="true" />
                <span>{t(`clinic.portalPage.titles.${item.page}`)}</span>
                {badge > 0 ? (
                  <span data-testid={`clinic-mobile-badge-${item.page}`} className={`${item.badgeColor} rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white min-w-[18px] text-center`}>
                    {badge > 99 ? `${formatLocaleDigits(99, i18n.language)}+` : formatLocaleDigits(badge, i18n.language)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <main className="relative flex-1 overflow-y-auto">
          {page === 'dashboard'    && <ClinicDashboard />}
          {page === 'doctors'      && <ClinicDoctors />}
          {page === 'appointments' && <ClinicAppointments />}
          {page === 'patients'     && <ClinicPatients />}
          {page === 'pricing'      && <ClinicPricing />}
          {page === 'analytics'    && <ClinicAnalytics />}
          {page === 'messages'     && <ClinicMessages />}
          {page === 'notifications' && <ClinicNotifications />}
          {page === 'team'         && <ClinicTeam />}
          {page === 'settings'     && <ClinicSettings />}
        </main>
      </div>
      <ClinicSignOutDialog open={confirmSignOut} onClose={() => setConfirmSignOut(false)} />
    </div>
  );
}
