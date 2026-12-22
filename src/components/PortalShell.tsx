import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Bell,
  Bot,
  Calendar,
  CalendarCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  FolderOpen,
  Heart,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PenLine,
  Pill,
  Scan,
  Settings,
  ShieldCheck,
  Stethoscope,
  TrendingUp,
  UserCircle2,
  Users,
  X,
  type LucideIcon,
  Moon,
  Sun,
} from 'lucide-react';
import { useAuth } from '../lib/auth-context';
import { useDoctorPortalChrome, useDoctorClinicMembership } from '../hooks';
import { usePatientDashboardAlert } from '../hooks/use-patient-dashboard-alert';
import { LanguageSwitcher } from './LanguageSwitcher';
import { stripEmoji } from '../lib/strip-emoji';
import { supabase } from '../lib/supabase';
import {
  CLINIC_TIME_ZONE,
  dateTimeFormatWithNumerals,
  formatLocaleCurrency,
  formatLocaleDigits,
  resolveLocale,
} from '../lib/i18n-ui';
import { NOTIFICATIONS_CHANGED_EVENT } from '../lib/notification-events';
import { setAppDarkMode, setAppUnreadMessages, setPatientPortal, useAppLook } from '../lib/app-look';
import { safePortalActionPath } from '../lib/notification-links';
import { AppTabBar, APP_MENU_PATH } from './app-shell/AppTabBar';
import { appTabForPath } from './app-shell/app-tab-path';
import { AppArtDefs } from './app-shell/AppArt';
import { APP_DIAL_SMALL } from './app-shell/app-art-data';

/** The Menu page (app look) asks the shell to show the log out question with this event. */
export const APP_LOGOUT_REQUEST_EVENT = 'ceenaix:request-logout';

type PortalRole = 'patient' | 'doctor';

interface PortalShellProps {
  role: PortalRole;
  children: ReactNode;
  /**
   * When true, the patient portal skips the 1320px centered content wrapper so the
   * page can render full-bleed (e.g. the dark AI Assistant canvas).
   */
  contentBleed?: boolean;
  /**
   * Replaces the default `max-w-[1320px] mx-auto px-6 py-6` main content wrapper.
   * Ignored when `contentBleed` is true.
   */
  contentClassName?: string;
}

interface PortalNavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  badge?: number;
  disabled?: boolean;
  action?: () => void;
  /** Patient side menu (option B, 2026-12): icon colour = that section's own colour. */
  hue?: string;
}

const isActivePath = (pathname: string, href?: string) => {
  if (!href) {
    return false;
  }

  if (pathname === href) {
    return true;
  }

  if (href.endsWith('/dashboard')) {
    return false;
  }

  return pathname.startsWith(`${href}/`);
};

const getInitials = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2) || 'CX';

export const PortalShell = ({
  role,
  children,
  contentBleed = false,
  contentClassName,
}: PortalShellProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation('common');
  const { profile, doctorProfile, user, signOut } = useAuth();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [portalMenuOpen, setPortalMenuOpen] = useState(false);
  const [patientMenuOpen, setPatientMenuOpen] = useState(false);
  // Phone menu: the row just tapped. It takes the blue highlight at once, before the next page has finished
  // drawing, so the old page's row no longer stays blue next to a grey tapped row (review item 14).
  const [patientMenuTapHref, setPatientMenuTapHref] = useState<string | null>(null);
  const [patientSidebarCollapsed, setPatientSidebarCollapsed] = useState(false);
  const [doctorSidebarCollapsed, setDoctorSidebarCollapsed] = useState(false);
  const [patientAlertDismissed, setPatientAlertDismissed] = useState(false);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [toastNotification, setToastNotification] = useState<{
    id: string;
    title: string;
    body: string | null;
    action_url: string | null;
  } | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  // QA-565 (A-004): the toast is patient-only; its stored link is followed only when it is a /patient/... path.
  const toastActionPath = safePortalActionPath('patient', toastNotification?.action_url);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  useEffect(() => {
    setAccountMenuOpen(false);
    setPortalMenuOpen(false);
    setPatientMenuOpen(false);
    setPatientAlertDismissed(false);
  }, [location.pathname]);

  // A newly opened page starts at its top. The patient pages scroll inside <main>, which kept the last page's
  // position, so a page opened from the menu could appear half-way down with its title hidden (review item 12).
  const patientMainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    patientMainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  // App look: only inside the phone app, and only for patients. The website is not changed.
  const appLook = useAppLook();
  // Website look: on for the patient portal only; doctor, clinic and other portals keep today's look.
  useLayoutEffect(() => {
    setPatientPortal(role === 'patient');
    return () => setPatientPortal(false);
  }, [role]);
  const appMode = role === 'patient' && appLook.app;
  // Website look: the app's styles on the website's own layout (top bar and side menu stay where they are).
  const lookMode = role === 'patient' && appLook.look;
  const siteChrome = lookMode ? 'cx-chrome' : '';
  // Website look: one light / dark switch for the whole site, in the top bar (it replaces the one on Ask CeenAI).
  const siteThemeButton =
    lookMode && !appMode ? (
      <button
        type="button"
        onClick={() => setAppDarkMode(!appLook.dark)}
        title={appLook.dark ? t('patient.aiChat.lightMode') : t('patient.aiChat.darkMode')}
        aria-label={appLook.dark ? t('patient.aiChat.switchToLight') : t('patient.aiChat.switchToDark')}
        data-testid="site-theme-toggle"
        className="group rounded-lg p-2 text-slate-600 transition-colors hover:bg-cyan-50 hover:text-cyan-600"
      >
        {appLook.dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
      </button>
    ) : null;
  useEffect(() => {
    if (!appMode) return;
    const ask = () => setShowLogoutConfirm(true);
    window.addEventListener(APP_LOGOUT_REQUEST_EVENT, ask);
    return () => window.removeEventListener(APP_LOGOUT_REQUEST_EVENT, ask);
  }, [appMode]);
  useEffect(() => {
    if (appMode) setAppUnreadMessages(unreadMessagesCount);
  }, [appMode, unreadMessagesCount]);
  // App look: the trail of pages from the open tab down to this page, each with its place in the phone's history.
  // Going to a page that is already in the trail returns to it (the pages after it drop off), so the back arrow
  // always goes up one step and can never bounce between two pages (for example a conversation and its list).
  const appTrailRef = useRef<Array<{ key: string; idx: number | null }>>([]);
  useEffect(() => {
    if (!appMode) {
      appTrailRef.current = [];
      return;
    }
    const key = location.pathname + location.search;
    const rawIdx = (window.history.state as { idx?: number } | null)?.idx;
    const entry = { key, idx: typeof rawIdx === 'number' ? rawIdx : null };
    const roots = ['/patient/dashboard', '/patient/appointments', '/patient/ai-chat', APP_MENU_PATH];
    if (roots.includes(location.pathname)) {
      appTrailRef.current = [entry];
      return;
    }
    const trail = appTrailRef.current;
    const at = trail.findIndex((item) => item.key === key);
    appTrailRef.current = at >= 0 ? [...trail.slice(0, at), entry] : [...trail, entry];
  }, [appMode, location.pathname, location.search]);

  // App look: the top row shows the page's name, so a page title saying the same thing is hidden (not removed:
  // screen readers still get one title from the top row). Pages load their content late, so this watches for it.
  const appTopTitleRef = useRef('');
  const [appPageHeading, setAppPageHeading] = useState('');
  useEffect(() => {
    const main = patientMainRef.current;
    if (!appMode || !main) return;
    const isHome = location.pathname === '/patient/dashboard';
    const mark = () => {
      // The page's own big title (for example "My Medications") moves up into the top row.
      const keepOwn = isHome || location.pathname.startsWith('/patient/appointments/book');
      // A page that opens a part of itself as its own screen (a Settings section) marks that name with data-app-title.
      const own = keepOwn
        ? null
        : (main.querySelector<HTMLElement>('[data-app-title]') ?? main.querySelector<HTMLElement>('h1.cx-page-title'));
      const ownText = (own?.textContent ?? '').trim();
      setAppPageHeading(ownText);
      const wanted = ownText || appTopTitleRef.current.trim();
      main.querySelectorAll('h1, [data-app-title], .cx-title-dup').forEach((heading) => {
        const same = !isHome && wanted !== '' && (heading === own || (heading.textContent ?? '').trim() === wanted);
        heading.classList.toggle('cx-title-dup', same);
      });
    };
    mark();
    const observer = new MutationObserver(mark);
    observer.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-app-title'] });
    return () => observer.disconnect();
  }, [appMode, location.pathname, location.search, i18n.language]);

  useEffect(() => {
    if (!patientMenuOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPatientMenuOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [patientMenuOpen]);

  // Unread count for the bell: the same notifications the Notifications page lists (dismissed ones are left out,
  // review item 8). Read again on every page change, so marking things read there shows on the bell straight away.
  // On the Notifications page itself the bell stays clear, as before (opening the page clears the dot).
  const onNotificationsPage = location.pathname.startsWith('/patient/notifications');
  useEffect(() => {
    if (role !== 'patient' || !user?.id) return;
    if (onNotificationsPage) {
      setUnreadNotificationsCount(0);
      return;
    }
    let cancelled = false;
    void supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('is_read', false)
      .eq('is_deleted', false)
      .then(({ count }) => {
        if (!cancelled) setUnreadNotificationsCount(count ?? 0);
      });
    return () => {
      cancelled = true;
    };
  }, [role, user?.id, location.pathname, onNotificationsPage]);

  useEffect(() => {
    if (role !== 'patient' || !user?.id) return;

    // Subscribe to real-time new notifications
    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const notification = payload.new as {
            id: string;
            title: string;
            body: string | null;
            action_url: string | null;
            type: string;
          };
          if (notification.type !== 'message') {
            setUnreadNotificationsCount((prev) => prev + 1);
            setToastNotification(notification);
            setToastVisible(true);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [role, user?.id]);

  useEffect(() => {
    if (!toastVisible) return;
    const timer = setTimeout(() => {
      setToastVisible(false);
      setTimeout(() => setToastNotification(null), 300);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toastVisible]);

  useEffect(() => {
    if (role !== 'patient' || !user?.id) return;

    const fetchUnreadMessages = async () => {
      const { data: conversations } = await supabase
        .from('conversations')
        .select('id');

      if (!conversations || conversations.length === 0) return;

      const conversationIds = conversations.map((c) => c.id);

      const { count } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .in('conversation_id', conversationIds)
        .is('read_at', null)
        .neq('sender_id', user.id);

      setUnreadMessagesCount(count ?? 0);
    };

    void fetchUnreadMessages();

    const channel = supabase
      .channel(`messages:${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
        },
        () => {
          void fetchUnreadMessages();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [role, user?.id]);

  useEffect(() => {
    if (location.pathname.startsWith('/patient/messages')) {
      setUnreadMessagesCount(0);
    }
  }, [location.pathname]);

  const isArabic = i18n.language.startsWith('ar');
  const accountDisplayName =
    profile?.full_name?.trim() || profile?.first_name?.trim() || user?.email?.split('@')[0] || 'Account';
  const accountDisplayEmail = profile?.email ?? user?.email ?? null;
  const accountPath = role === 'patient' ? '/patient/profile' : '/doctor/profile';
  const portalLabel = role === 'patient' ? t('nav.patientPortal') : t('nav.doctorPortal');
  const patientDashboardAlertEligible =
    role === 'patient' && location.pathname === '/patient/dashboard' && !patientAlertDismissed;
  const { data: patientDashboardAlerts } = usePatientDashboardAlert(
    patientDashboardAlertEligible ? user?.id : null
  );
  const showPatientDashboardAlert =
    patientDashboardAlertEligible && (patientDashboardAlerts?.length ?? 0) > 0;
  const { data: doctorChromeData, refetch: refetchDoctorChrome } = useDoctorPortalChrome(
    role === 'doctor' ? user?.id : null
  );
  const doctorUnreadNotifications = doctorChromeData?.unreadNotificationsCount ?? 0;

  // QA-161: reload the bell count when a page marks notifications read.
  useEffect(() => {
    if (role !== 'doctor') return;
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refetchDoctorChrome);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refetchDoctorChrome);
  }, [role, refetchDoctorChrome]);
  const { data: doctorClinicMembership } = useDoctorClinicMembership(role === 'doctor' ? user?.id : null);

  const handleSignOut = async () => {
    const { error } = await signOut();

    if (!error) {
      navigate('/auth/login', { replace: true });
    }
  };

  if (role === 'patient') {
    const patientNavItems: PortalNavItem[] = [
      { id: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard, href: '/patient/dashboard', hue: '#0A6A96' },
      { id: 'appointments', label: t('nav.appointments'), icon: Calendar, href: '/patient/appointments', hue: '#0F766E' },
      { id: 'my-health', label: t('nav.myHealth'), icon: Heart, href: '/patient/records', hue: '#0A6A96' },
      { id: 'medications', label: t('nav.medications'), icon: Pill, href: '/patient/prescriptions', hue: '#B45309' },
      { id: 'lab-results', label: t('nav.labResults'), icon: Activity, href: '/patient/lab-results', hue: '#6E3FD8' },
      { id: 'imaging', label: t('nav.imagingScans'), icon: Scan, href: '/patient/imaging', hue: '#3F4FD6' },
      { id: 'documents', label: t('nav.documents'), icon: FolderOpen, href: '/patient/documents', hue: '#0A6A96' },
      { id: 'messages', label: t('nav.messages'), icon: MessageSquare, href: '/patient/messages', badge: unreadMessagesCount > 0 ? unreadMessagesCount : undefined, hue: '#1E6FD9' },
      { id: 'ai-assistant', label: t('nav.aiAssistant'), icon: Bot, href: '/patient/ai-chat', hue: '#0078A8' },
      { id: 'insurance', label: t('nav.insurance'), icon: ShieldCheck, href: '/patient/insurance', hue: '#1E3A5F' },
    ];

    const patientBottomItems: PortalNavItem[] = [
      { id: 'profile', label: t('nav.profile'), icon: UserCircle2, href: '/patient/profile', hue: '#475569' },
      { id: 'settings', label: t('nav.settings'), icon: Settings, href: '/patient/settings', hue: '#475569' },
      { id: 'signout', label: t('nav.logOut'), icon: LogOut, action: () => setShowLogoutConfirm(true) },
    ];

    const portalItems: PortalNavItem[] = [
      { id: 'patient', label: t('nav.patientPortal'), icon: UserCircle2, href: '/patient/dashboard' },
      { id: 'doctor', label: t('nav.doctorPortal'), icon: Stethoscope, href: '/doctor/dashboard' },
      { id: 'pharmacy', label: t('header.pharmacy'), icon: Pill, href: '/pharmacy/dashboard' },
      { id: 'lab', label: t('header.laboratories'), icon: FlaskConical, href: '/lab/dashboard' },
      { id: 'insurance', label: t('header.insurance'), icon: ShieldCheck, href: '/insurance/dashboard' },
      { id: 'admin', label: t('auth.roleAccess.roles.admin.title'), icon: Settings, href: '/admin/dashboard' },
    ];

    /*
     * Patient side menu redesign (2026-12, rezhina option B): one row size everywhere (44 high, 14px, 20px icons),
     * icons in their section's colour, the live cyan-to-blue gradient for the selected page (unchanged), plain grey
     * hover. No gaps between groups (rezhina 12-07: rows evenly spaced). In Arabic the document is already rtl, so rows are not reversed again.
     */
    const patientActiveRowClass = `${isArabic ? 'bg-gradient-to-l' : 'bg-gradient-to-r'} from-cyan-600 to-blue-600 text-white shadow-md shadow-cyan-500/20`;
    // No colour transition on menu rows: the gradient (a background image) switches at once, so a fading text colour
    // showed a dark half-faded row and an empty old row for a moment on every click (rezhina 12-07: "strain on the eye").
    const patientRowBase = 'flex min-h-11 w-full items-center gap-3 rounded-[10px] text-start text-sm font-medium leading-5';

    const renderPatientNavItem = (item: PortalNavItem) => {
      const Icon = item.icon;
      const active = isActivePath(location.pathname, item.href);
      const isSignOut = item.id === 'signout';
      const collapsed = patientSidebarCollapsed;

      return (
        <Fragment key={item.id}>
          <button
            type="button"
            onClick={() => {
              if (item.disabled) {
                return;
              }

              item.action?.();

              if (item.href) {
                navigate(item.href);
              }
            }}
            disabled={item.disabled}
            title={collapsed ? item.label : undefined}
            aria-label={collapsed ? item.label : undefined}
            aria-current={active ? 'page' : undefined}
            className={`group relative ${patientRowBase} ${collapsed ? 'justify-center px-0' : 'px-3'} ${
              item.disabled
                ? 'cursor-not-allowed text-slate-400'
                : active
                  ? patientActiveRowClass
                  : isSignOut
                    ? 'text-slate-700 hover:bg-red-50 hover:text-red-600'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon
              className={`h-5 w-5 shrink-0 ${active ? 'text-white' : isSignOut ? 'text-slate-500 group-hover:text-red-600' : ''}`}
              style={!active && item.hue ? ({ color: item.hue, '--cx-hue': item.hue } as React.CSSProperties) : undefined}
            />
            {!collapsed ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
            {!collapsed && item.badge ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">
                {formatLocaleDigits(item.badge, i18n.language)}
              </span>
            ) : null}
            {collapsed && item.badge ? (
              <span
                className={`absolute start-[calc(50%+6px)] top-2.5 h-2 w-2 rounded-full bg-red-500 ring-2 ${active ? 'ring-blue-600' : 'ring-white'}`}
              />
            ) : null}
          </button>
        </Fragment>
      );
    };

    const patientRoleLabel = t('header.patient');
    const patientPageTitle =
      [...patientNavItems, ...patientBottomItems].find((item) => isActivePath(location.pathname, item.href))
        ?.label ??
      (location.pathname === '/patient/notifications' || location.pathname.startsWith('/patient/notifications/')
        ? t('nav.notifications')
        : 'CeenAiX');

    // App look: the top row shows the page's own name instead of the logo (Home keeps the logo). A page opened
    // from Menu or from another page gets a back arrow beside its name.
    const appTab = appTabForPath(location.pathname);
    const appIsHome = location.pathname === '/patient/dashboard';
    const appIsAi = location.pathname.startsWith('/patient/ai-chat');
    const appTopTitle = appIsAi
      ? t('patient.aiChat.heroBrand')
      : location.pathname === APP_MENU_PATH
        ? t('nav.menu')
        : appPageHeading || patientPageTitle;
    appTopTitleRef.current = appIsHome ? '' : appIsAi ? t('patient.aiChat.heroBrand') : location.pathname === APP_MENU_PATH ? t('nav.menu') : patientPageTitle;
    const appTabRoots = ['/patient/dashboard', '/patient/appointments', '/patient/ai-chat', APP_MENU_PATH];
    // Booking and an open conversation already have their own back button, so no second arrow there.
    const appOwnBack =
      location.pathname.startsWith('/patient/appointments/book') || /^\/patient\/messages\/.+/.test(location.pathname);
    const appShowBack = appMode && !appTabRoots.includes(location.pathname) && !appOwnBack;
    const appGoBack = () => {
      // Back goes to the page this one was opened from (see appTrailRef), by stepping the phone's own history back
      // to exactly that page, so the Android back button and the iPhone swipe stay in step with the arrow.
      const trail = appTrailRef.current;
      const parent = trail.length > 1 ? trail[trail.length - 2] : null;
      const idx = (window.history.state as { idx?: number } | null)?.idx;
      if (parent) {
        if (typeof idx === 'number' && typeof parent.idx === 'number' && parent.idx < idx) {
          const from = window.location.pathname + window.location.search;
          navigate(parent.idx - idx);
          // Some embedded browsers ignore a history step (it is silently dropped). If the page did not move,
          // open the parent page directly so the arrow always works.
          window.setTimeout(() => {
            if (window.location.pathname + window.location.search === from) navigate(parent.key, { replace: true });
          }, 280);
        } else navigate(parent.key, { replace: true });
        return;
      }
      // Opened directly (no earlier page): an open Settings section goes to the Settings list, others to their tab.
      if (location.pathname === '/patient/settings' && location.search.includes('section=')) {
        navigate('/patient/settings');
        return;
      }
      if (/^\/patient\/appointments\/.+/.test(location.pathname)) {
        navigate('/patient/appointments');
        return;
      }
      navigate(appTab === 'appointments' ? '/patient/appointments' : appTab === 'menu' ? APP_MENU_PATH : '/patient/dashboard');
    };

    const renderPatientMobileMenuRow = (item: PortalNavItem) => {
      const Icon = item.icon;
      const active = patientMenuTapHref ? patientMenuTapHref === item.href : isActivePath(location.pathname, item.href);

      return (
        <Fragment key={item.id}>
          <button
            type="button"
            onClick={() => {
              const href = item.href;
              if (!href) {
                setPatientMenuOpen(false);
                return;
              }
              setPatientMenuTapHref(href);
              // Let the browser paint the new highlight first, then close the menu and open the page.
              window.requestAnimationFrame(() => {
                window.setTimeout(() => {
                  setPatientMenuOpen(false);
                  navigate(href);
                }, 0);
              });
            }}
            aria-current={active ? 'page' : undefined}
            className={`${patientRowBase} px-3 ${active ? patientActiveRowClass : 'text-slate-700 hover:bg-slate-100'}`}
          >
            <Icon
              className={`h-5 w-5 shrink-0 ${active ? 'text-white' : ''}`}
              style={!active && item.hue ? ({ color: item.hue, '--cx-hue': item.hue } as React.CSSProperties) : undefined}
            />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.badge ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold text-white">
                {formatLocaleDigits(item.badge, i18n.language)}
              </span>
            ) : null}
          </button>
        </Fragment>
      );
    };

    return (
      // No grey iPhone tap flash: it showed on buttons as soon as a finger touched them, also when the touch
      // was the start of a scroll (review item 34). A real tap still shows the button's own pressed colour.
      <div
        className={`h-screen bg-gray-50 flex flex-col overflow-hidden [-webkit-tap-highlight-color:transparent] ${
          lookMode ? `cx-app-page ${appIsAi ? 'cx-app-page-ai' : ''}` : ''
        }`}
        data-app-tab={appMode ? (appTab ?? 'none') : undefined}
      >
        {lookMode ? <AppArtDefs /> : null}
        <div className={`z-50 hidden flex-shrink-0 border-b border-cyan-100 bg-white px-3 py-3 shadow-sm shadow-cyan-500/5 sm:px-6 sm:py-4 lg:block ${siteChrome}`}>
          <div className={`flex items-center justify-between gap-2 sm:gap-4 ${isArabic ? 'flex-row-reverse' : ''}`}>
            <div className={`flex min-w-0 items-center gap-2 ${isArabic ? 'flex-row-reverse' : ''}`}>
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="group rounded-lg p-2 transition-all duration-300 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50"
                aria-label={t('nav.goBack')}
                title={t('nav.goBack')}
              >
                <ArrowLeft
                  className={`h-5 w-5 text-slate-600 transition-colors duration-300 group-hover:text-cyan-600 ${isArabic ? 'rotate-180' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="group rounded-lg p-2 transition-all duration-300 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50"
                aria-label={t('nav.goHome')}
                title={t('nav.goHome')}
              >
                <Home className="h-5 w-5 text-slate-600 transition-colors duration-300 group-hover:text-cyan-600" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/patient/dashboard')}
                className={`flex min-w-0 items-center gap-3 ${isArabic ? 'flex-row-reverse' : ''}`}
              >
                {/* Patient redesign (2026-12, rezhina option B): desktop uses the phone's mark + wordmark, larger, with the tagline as real text. */}
                <img src="/ceenaix-logo-mark.png" alt="" className="h-[38px] w-[38px] shrink-0" />
                <span className={`flex flex-col ${isArabic ? 'items-end' : 'items-start'}`}>
                  <img src="/ceenaix-logo-word.png" alt="CeenAiX" className="h-[22px] w-auto" />
                  <span className="mt-0.5 whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.02em] text-slate-500">
                    {t('nav.brandTagline', { defaultValue: 'AI That Sees Health' })}
                  </span>
                </span>
              </button>
            </div>

            <div className={`flex items-center gap-1.5 sm:gap-4 ${isArabic ? 'flex-row-reverse' : ''}`}>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPortalMenuOpen((current) => !current)}
                  className={`flex items-center gap-2 rounded-lg px-3 py-2 transition-all duration-300 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50 ${isArabic ? 'flex-row-reverse' : ''}`}
                >
                  <Menu className="h-5 w-5 text-slate-600 transition-colors duration-300" />
                  <span className="hidden text-sm font-medium text-slate-700 sm:inline">{t('nav.portals')}</span>
                </button>

                {portalMenuOpen ? (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setPortalMenuOpen(false)} />
                    <div className={`absolute z-50 mt-2 w-64 rounded-lg border border-cyan-100 bg-white py-2 shadow-xl shadow-cyan-500/10 ${isArabic ? 'left-0' : 'right-0'}`}>
                      {portalItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              if (item.disabled) {
                                return;
                              }

                              setPortalMenuOpen(false);

                              if (item.href) {
                                navigate(item.href);
                              }
                            }}
                            disabled={item.disabled}
                            className={`flex w-full items-center gap-2 px-4 py-2 text-sm font-medium transition-all duration-300 ${isArabic ? 'flex-row-reverse text-right' : 'text-left'} ${
                              item.disabled
                                ? 'cursor-not-allowed text-slate-400'
                                : 'text-slate-700 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null}
              </div>

              <LanguageSwitcher dense />

              {siteThemeButton}

              <button
                type="button"
                onClick={() => {
                  navigate('/patient/notifications');
                  setUnreadNotificationsCount(0);
                }}
                aria-label={t('nav.notifications')}
                title={t('nav.notifications')}
                className="group relative rounded-lg p-2 transition-all duration-300 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50"
              >
                <Bell className="h-5 w-5 text-slate-600 transition-colors duration-300 group-hover:text-cyan-600" />
                {unreadNotificationsCount > 0 ? (
                  <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                    {unreadNotificationsCount > 9
                      ? `${formatLocaleDigits(9, i18n.language)}+`
                      : formatLocaleDigits(unreadNotificationsCount, i18n.language)}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                onClick={() => navigate('/patient/profile')}
                className={`flex items-center gap-2 transition-opacity hover:opacity-80 ${
                  isArabic ? 'flex-row-reverse border-r pr-4' : 'border-l pl-4'
                } border-slate-200`}
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-blue-600 text-sm font-bold text-white">
                  {getInitials(accountDisplayName)}
                </div>
                <div className={`hidden md:block ${isArabic ? 'text-right' : 'text-left'}`}>
                  <p className="text-sm font-semibold leading-none text-slate-800">{accountDisplayName}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{patientRoleLabel}</p>
                </div>
              </button>
            </div>
          </div>
        </div>

        <div className={`flex h-14 shrink-0 items-center gap-2 border-b border-cyan-100 bg-white px-3 lg:hidden ${appMode ? 'cx-app-top' : siteChrome}`}>
          {appShowBack ? (
            <button
              type="button"
              onClick={appGoBack}
              aria-label={t('nav.goBack')}
              title={t('nav.goBack')}
              data-testid="app-back-button"
              className="-me-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-700 transition-colors active:bg-slate-900/5"
            >
              <ChevronLeft className="h-6 w-6 rtl:rotate-180" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setPatientMenuTapHref(null);
              setPatientMenuOpen(true);
            }}
            aria-label={t('nav.openMenu')}
            data-testid="patient-menu-button"
            className={`relative rounded-lg p-2 text-slate-600 transition-colors hover:bg-slate-50 ${appMode ? 'hidden' : ''}`}
          >
            <Menu className="h-5 w-5" />
            {unreadMessagesCount > 0 ? (
              <span className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500" />
            ) : null}
          </button>
          {/* Patient redesign (2026-12): phones show the CeenAiX logo here; each page keeps its own big title. */}
          <div className="flex min-w-0 flex-1 items-center">
            <button
              type="button"
              onClick={() => navigate('/patient/dashboard')}
              aria-label={t('nav.dashboard', { defaultValue: 'Dashboard' })}
              title={t('nav.dashboard', { defaultValue: 'Dashboard' })}
              data-testid="patient-topbar-logo"
              className={`inline-flex shrink-0 items-center gap-[7px] rounded-lg py-1 outline-none focus-visible:ring-[3px] focus-visible:ring-teal-200 ${
                appMode && !appIsHome ? 'hidden' : ''
              } ${appMode ? 'ms-1' : ''}`}
            >
              <img src="/ceenaix-logo-mark.png" alt="" className="h-[30px] w-[30px] shrink-0" />
              <img src="/ceenaix-logo-word.png" alt="CeenAiX" className="h-5 w-auto" />
            </button>
            {appMode && !appIsHome ? (
              <p
                data-testid="app-top-title"
                className={`cx-app-top-title flex min-w-0 items-center ${appIsAi ? 'gap-2' : 'gap-2.5'} text-[22px] font-bold leading-7 tracking-[-0.01em] text-slate-900 ${
                  appShowBack ? '' : 'ms-1.5'
                }`}
              >
                {appIsAi ? (
                  <span aria-hidden="true" className="shrink-0 max-[389px]:hidden [&>svg]:block [&>svg]:h-8 [&>svg]:w-8" dangerouslySetInnerHTML={{ __html: APP_DIAL_SMALL }} />
                ) : null}
                {appIsAi ? (
                  // Parnia's review #22: the app header keeps the dial and the name only (no subtitle line)
                  <span className="block min-w-0 truncate">{appTopTitle}</span>
                ) : (
                  <span className="truncate">{appTopTitle}</span>
                )}
              </p>
            ) : null}
            <p data-testid="patient-page-title" className="sr-only">
              {patientPageTitle}
            </p>
          </div>
          {/* On phones the AI Assistant lives here instead of a floating button, which covered buttons such as Mark Taken (QA-108). */}
          <button
            type="button"
            onClick={() => navigate('/patient/ai-chat')}
            aria-label={t('nav.aiAssistant')}
            title={t('nav.aiAssistant')}
            data-testid="patient-ai-button"
            aria-current={location.pathname === '/patient/ai-chat' ? 'page' : undefined}
            className={`${appMode ? 'hidden ' : ''}rounded-lg p-2 transition-colors ${
              location.pathname === '/patient/ai-chat'
                ? 'bg-cyan-50 text-cyan-600'
                : 'text-slate-600 hover:bg-cyan-50 hover:text-cyan-600'
            }`}
          >
            {lookMode ? (
              <span aria-hidden="true" className="block [&>svg]:block [&>svg]:h-7 [&>svg]:w-7" dangerouslySetInnerHTML={{ __html: APP_DIAL_SMALL }} />
            ) : (
              <Bot className="h-5 w-5" />
            )}
          </button>
          {/* App look, Ask CeenAI: the page's own Chats button is shown here beside the bell (AIChat.tsx fills this). */}
          {appMode ? <span id="cx-app-top-tools" data-testid="app-top-tools" className="cx-app-top-tools flex shrink-0 items-center empty:hidden" /> : null}
          {siteThemeButton}
          {/* Parnia's review #14 (phone app only): no bell on the Notifications page itself */}
          {appMode && onNotificationsPage ? null : (
            <button
              type="button"
              onClick={() => {
                navigate('/patient/notifications');
                setUnreadNotificationsCount(0);
              }}
              aria-label={t('nav.notifications')}
              title={t('nav.notifications')}
              className="cx-app-bell group relative rounded-lg p-2 transition-all duration-300 hover:bg-gradient-to-r hover:from-cyan-50 hover:to-blue-50"
            >
              <Bell className="h-5 w-5 text-slate-600 transition-colors duration-300 group-hover:text-cyan-600" />
              {unreadNotificationsCount > 0 ? (
                <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                  {unreadNotificationsCount > 9
                    ? `${formatLocaleDigits(9, i18n.language)}+`
                    : formatLocaleDigits(unreadNotificationsCount, i18n.language)}
                </span>
              ) : null}
            </button>
          )}
        </div>

        {patientMenuOpen ? (
          <div className="fixed inset-0 z-[70] lg:hidden" data-hide-chatbot>
            <div className="absolute inset-0 bg-black/40" onClick={() => setPatientMenuOpen(false)} />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('nav.menu')}
              data-testid="patient-mobile-menu"
              className={`safe-bottom absolute inset-y-0 start-0 flex w-[85%] max-w-xs flex-col bg-white shadow-xl ${siteChrome}`}
            >
              <div className="flex items-center gap-2 border-b border-gray-200 py-3.5 pe-3 ps-4">
                <button
                  type="button"
                  onClick={() => {
                    setPatientMenuOpen(false);
                    navigate('/patient/profile');
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-start"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-600 to-blue-600 text-sm font-bold text-white">
                    {getInitials(accountDisplayName)}
                  </div>
                  <span className="min-w-0">
                    <span className="block truncate text-base font-semibold text-slate-800">{accountDisplayName}</span>
                    <span className="block truncate text-[13px] text-slate-500">{t('header.patient')}</span>
                  </span>
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setPatientMenuOpen(false)}
                  aria-label={t('shared.close')}
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-2.5">
                <nav className="space-y-0.5">{patientNavItems.map((item) => renderPatientMobileMenuRow(item))}</nav>
                <div className="mx-1 my-2 border-t border-gray-200" />
                <nav className="space-y-0.5">
                  {patientBottomItems
                    .filter((item) => item.id === 'profile' || item.id === 'settings')
                    .map((item) => renderPatientMobileMenuRow(item))}
                </nav>
              </div>

              <div className="border-t border-gray-200 px-3 pb-2.5 pt-2">
                <div className="flex min-h-11 items-center justify-between gap-3 px-3">
                  <span className="text-sm font-medium text-slate-700">{t('nav.language')}</span>
                  <LanguageSwitcher size="menu" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPatientMenuOpen(false);
                    setShowLogoutConfirm(true);
                  }}
                  className={`group ${patientRowBase} px-3 text-slate-700 hover:bg-red-50 hover:text-red-600`}
                >
                  <LogOut className="h-5 w-5 shrink-0 text-slate-500 group-hover:text-red-600" />
                  <span>{t('nav.logOut')}</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-1 overflow-hidden">
          <div
            className={`hidden flex-shrink-0 flex-col overflow-hidden border-e border-slate-200 bg-white transition-all duration-300 lg:flex ${siteChrome} ${
              patientSidebarCollapsed ? 'w-20' : 'w-60'
            }`}
          >
            <div className="flex-1 overflow-y-auto py-4">
              <nav className="space-y-0.5 px-3">{patientNavItems.map((item) => renderPatientNavItem(item))}</nav>
            </div>

            <div className="border-t border-slate-200">
              <nav className="space-y-0.5 px-3 py-2">
                {patientBottomItems.map((item) => renderPatientNavItem(item))}
              </nav>

              <div className="border-t border-slate-200 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setPatientSidebarCollapsed((current) => !current)}
                  title={patientSidebarCollapsed ? t('portalShell.expand', { defaultValue: 'Expand' }) : undefined}
                  aria-label={patientSidebarCollapsed ? t('portalShell.expandSidebar', { defaultValue: 'Expand sidebar' }) : undefined}
                  aria-expanded={!patientSidebarCollapsed}
                  className={`${patientRowBase} ${patientSidebarCollapsed ? 'justify-center px-0' : 'px-3'} text-slate-500 hover:bg-slate-100 hover:text-slate-700`}
                >
                  {patientSidebarCollapsed ? (
                    <ChevronRight className={`h-5 w-5 shrink-0 ${isArabic ? 'rotate-180' : ''}`} />
                  ) : (
                    <>
                      <ChevronLeft className={`h-5 w-5 shrink-0 ${isArabic ? 'rotate-180' : ''}`} />
                      <span className="min-w-0 flex-1 truncate">{t('nav.collapse')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <main ref={patientMainRef} className="min-w-0 flex-1 overflow-y-auto">
            {showPatientDashboardAlert ? (
              <div
                className={`flex items-center justify-between border-b border-red-100 bg-red-50 px-6 py-2.5 ${
                  isArabic ? 'flex-row-reverse' : ''
                }`}
              >
                <div className={`flex items-center gap-2.5 text-sm text-red-700 ${isArabic ? 'flex-row-reverse' : ''}`}>
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span className="font-medium">{isArabic ? 'تنبيه حساسية:' : 'Allergy alert:'}</span>
                  <span className="text-red-600">
                    <bdi>
                      {(patientDashboardAlerts ?? [])
                        .map((alert) => (alert.reaction ? `${alert.allergen} (${alert.reaction})` : alert.allergen))
                        .join(' · ')}
                    </bdi>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPatientAlertDismissed(true)}
                  className="ml-4 text-red-400 transition-colors hover:text-red-600"
                  aria-label={isArabic ? 'إغلاق التنبيه' : 'Dismiss alert'}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : null}
            {contentBleed ? (
              <div className="h-full">{children}</div>
            ) : (
              <div
                data-cx-page={lookMode ? location.pathname.split('/')[2] ?? '' : undefined}
                className={
                  contentClassName ??
                  'cx-app-content mx-auto w-full max-w-[1320px] space-y-6 px-4 py-4 pb-[calc(1rem+var(--safe-bottom))] sm:px-6 sm:py-6 sm:pb-[calc(1.5rem+var(--safe-bottom))]'
                }
              >
                {children}
              </div>
            )}
          </main>
        </div>
        {appMode ? (
          <div className="lg:hidden">
            <AppTabBar dark={appLook.dark} />
          </div>
        ) : null}
        {toastNotification && (
          <div
            className={`fixed bottom-[calc(1.5rem+var(--safe-bottom))] end-6 z-[100] w-full max-w-sm transition-all duration-300 ${
              toastVisible ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
            }`}
          >
            <div className="overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-100">
              <div className="flex items-start gap-3 p-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-500">
                  <Bell className="h-5 w-5 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-line text-sm font-bold text-slate-900">{stripEmoji(toastNotification.title)}</p>
                  {toastNotification.body ? (
                    <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-slate-500">{toastNotification.body}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setToastVisible(false);
                    setTimeout(() => setToastNotification(null), 300);
                  }}
                  className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {toastActionPath ? (
                <button
                  type="button"
                  onClick={() => {
                    navigate(toastActionPath);
                    setToastVisible(false);
                    setTimeout(() => setToastNotification(null), 300);
                  }}
                  className="w-full border-t border-slate-100 px-4 py-2.5 text-start text-xs font-semibold text-cyan-600 transition hover:bg-cyan-50"
                >
                  {t('shared.viewDetails')}
                </button>
              ) : null}
              <div className="h-1 bg-slate-100">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-[5000ms] ease-linear"
                  style={{ width: toastVisible ? '0%' : '100%' }}
                />
              </div>
            </div>
          </div>
        )}
        {showLogoutConfirm ? (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="logout-confirm"
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 sheet-backdrop"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-6 sheet-panel">
              <h3 className="text-lg font-bold text-gray-900">{t('nav.logOutConfirmTitle')}</h3>
              <p className="mt-2 text-sm text-gray-500">{t('nav.logOutConfirmBody')}</p>
              <div className="mt-6 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowLogoutConfirm(false)}
                  className="flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
                >
                  {t('shared.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLogoutConfirm(false);
                    void handleSignOut();
                  }}
                  className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700"
                >
                  {t('nav.logOutConfirmYes')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  type DoctorNavItem = {
    href?: string;
    label: string;
    icon: LucideIcon;
    badge?: number;
    badgeTone?: 'red' | 'amber' | 'blue' | 'teal';
    disabled?: boolean;
    action?: () => void;
  };

  const doctorTopNavGroups: Array<{
    id: string;
    title?: string;
    items: Array<DoctorNavItem>;
  }> = [
    {
      id: 'clinic',
      title: t('doctor.shell.groups.clinic'),
      items: [
        // QA-187: no red (alarm) count on Dashboard; today's count is on "Today's Appointments".
        { href: '/doctor/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
        { href: '/doctor/today', label: t('doctor.shell.items.todayAppointments'), icon: CalendarCheck, badge: doctorChromeData?.todayAppointmentsCount ?? undefined, badgeTone: 'amber' },
        { href: '/doctor/appointments', label: t('nav.appointments'), icon: CalendarDays },
        { href: '/doctor/schedule', label: t('nav.schedule'), icon: Calendar },
        { href: '/doctor/patients', label: t('doctor.shell.items.patientRecords'), icon: Users },
      ],
    },
    {
      id: 'workflow',
      items: [
        { href: '/doctor/prescriptions', label: t('nav.prescriptions'), icon: Pill },
        { href: '/doctor/prescriptions/new', label: t('doctor.shell.items.writePrescription'), icon: PenLine },
        { href: '/doctor/lab-orders', label: t('doctor.shell.items.labReferrals'), icon: FlaskConical, badge: doctorChromeData?.criticalResultsCount ?? undefined, badgeTone: 'red' },
        { href: '/doctor/imaging', label: t('doctor.shell.items.imaging'), icon: Scan },
        { href: '/doctor/messages', label: t('nav.messages'), icon: MessageSquare, badge: doctorChromeData?.unreadMessagesCount ?? undefined, badgeTone: 'blue' },
      ],
    },
    {
      id: 'analytics',
      title: t('doctor.shell.groups.analytics'),
      items: [{ href: '/doctor/earnings', label: t('doctor.shell.items.earnings'), icon: TrendingUp }],
    },
    {
      id: 'account',
      title: t('doctor.shell.groups.account'),
      items: [
        { href: '/doctor/notifications', label: t('nav.notifications'), icon: Bell },
        { href: '/doctor/profile', label: t('doctor.shell.items.myProfile'), icon: UserCircle2 },
        { href: '/doctor/settings', label: t('nav.settings'), icon: Settings },
      ],
    },
  ];
  const doctorMobileNavItems = doctorTopNavGroups.flatMap((group) => group.items);

  const doctorStatusChips = [
    doctorChromeData?.activeConsultationPatientName
      ? {
          id: 'consulting',
          label: t('doctor.shell.chips.consulting', { name: doctorChromeData.activeConsultationPatientName }),
          className: 'border border-emerald-200 bg-emerald-50 text-emerald-700',
        }
      : null,
    (doctorChromeData?.criticalResultsCount ?? 0) > 0
      ? {
          id: 'critical',
          // QA-188: counts lab orders with a critical result (QA-186), translated with plurals.
          label: t('doctor.shell.chips.criticalOrders', {
            count: doctorChromeData?.criticalResultsCount ?? 0,
            value: formatLocaleDigits(doctorChromeData?.criticalResultsCount ?? 0, i18n.language),
          }),
          className: 'border border-rose-200 bg-rose-50 text-rose-700',
        }
      : null,
  ].filter(Boolean) as Array<{ id: string; label: string; className: string }>;

  // QA-188: the clinic's date and time (Dubai) in the UI language and digits, not the device's.
  const formatDoctorNow = new Date().toLocaleString(
    resolveLocale(i18n.language),
    dateTimeFormatWithNumerals(i18n.language, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: CLINIC_TIME_ZONE,
    })
  );
  const doctorSpecialty = doctorProfile?.specialization?.trim() || t('shared.doctor');
  // QA-187: the clinic the doctor works at, else the city. Never the personal address from the
  // profile, and no made-up place ("Dubai Healthcare City") when nothing is set.
  const doctorFacility =
    doctorClinicMembership?.facilities?.name_en ??
    doctorClinicMembership?.facilities?.name ??
    (profile?.city?.trim() || null);
  const doctorLicense = doctorProfile?.license_number?.trim() || t('doctor.shell.licencePending');
  const todayAppointmentsCount = doctorChromeData?.todayAppointmentsCount ?? 0;
  const completedTodayAppointmentsCount = doctorChromeData?.completedTodayAppointmentsCount ?? 0;
  const doctorPageTitle =
    [
      { prefix: '/doctor/today', label: t('doctor.shell.items.todayAppointments') },
      // QA-187: these pages used to show "Dashboard" as their title.
      { prefix: '/doctor/schedule', label: t('nav.schedule') },
      { prefix: '/doctor/notifications', label: t('nav.notifications') },
      { prefix: '/doctor/telemedicine', label: t('doctor.shell.items.videoVisit') },
      { prefix: '/doctor/appointments', label: t('nav.appointments') },
      { prefix: '/doctor/patients', label: t('doctor.shell.items.patientRecords') },
      { prefix: '/doctor/prescribe', label: t('doctor.shell.items.writePrescription') },
      { prefix: '/doctor/prescriptions/new', label: t('doctor.shell.items.writePrescription') },
      { prefix: '/doctor/prescriptions', label: t('nav.prescriptions') },
      { prefix: '/doctor/labs', label: t('doctor.shell.items.labReferrals') },
      { prefix: '/doctor/lab-orders', label: t('doctor.shell.items.labReferrals') },
      { prefix: '/doctor/imaging', label: t('doctor.shell.items.imaging') },
      { prefix: '/doctor/messages', label: t('nav.messages') },
      { prefix: '/doctor/earnings', label: t('doctor.shell.items.earnings') },
      { prefix: '/doctor/profile', label: t('doctor.shell.items.myProfile') },
      { prefix: '/doctor/settings', label: t('nav.settings') },
    ].find((item) => location.pathname === item.prefix || location.pathname.startsWith(`${item.prefix}/`))
      ?.label ?? t('nav.dashboard');
  // QA-187: same estimate as Earnings and the Dashboard (QA-158 / QA-184): completed visits x fee.
  const doctorFee = doctorProfile?.consultation_fee ?? 0;
  const earnedTodayEstimate = doctorFee > 0 ? completedTodayAppointmentsCount * doctorFee : null;

  const doctorBadgeToneClass = (tone: DoctorNavItem['badgeTone']) => {
    switch (tone) {
      case 'red':
        return 'bg-red-500 text-white';
      case 'amber':
        return 'bg-amber-500 text-white';
      case 'blue':
        return 'bg-blue-500 text-white';
      case 'teal':
        return 'bg-teal-500 text-white';
      default:
        return 'bg-white/10 text-slate-200';
    }
  };

  const renderDoctorNavItem = (item: DoctorNavItem, key: string) => {
    const active = item.href ? isActivePath(location.pathname, item.href) : false;
    const Icon = item.icon;
    return (
      <button
        key={key}
        type="button"
        disabled={item.disabled}
        onClick={() => {
          if (item.disabled) {
            return;
          }
          item.action?.();
          if (item.href) {
            navigate(item.href);
          }
        }}
        className={`flex w-full items-center rounded-lg text-[13px] leading-5 font-medium transition-all duration-300 ${
          doctorSidebarCollapsed ? 'justify-center px-0 py-3' : 'justify-between px-4 py-2.5 text-start'
        } ${
          item.disabled
            ? 'cursor-not-allowed text-slate-500'
            : active
              ? 'bg-gradient-to-r from-teal-600 to-teal-500 text-white shadow-lg shadow-teal-500/20'
              : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
        }`}
      >
        <span className={`flex min-w-0 items-center ${doctorSidebarCollapsed ? 'justify-center' : 'gap-3'}`}>
          <Icon
            aria-hidden="true"
            className={`h-5 w-5 shrink-0 ${
              active ? 'text-white' : item.disabled ? 'text-slate-600' : 'text-slate-400'
            }`}
          />
          {!doctorSidebarCollapsed ? <span className="truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
        </span>
        {!doctorSidebarCollapsed && item.badge ? (
          <span
            className={`min-w-[18px] rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold ${
              active ? 'bg-white/20 text-white' : doctorBadgeToneClass(item.badgeTone)
            }`}
          >
            {formatLocaleDigits(item.badge, i18n.language)}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    // QA-580: "relative" here and on <main>, as in the clinic frame (QA-245), keeps hidden screen-reader
    // labels (sr-only, position absolute) inside the frame and the scrolling area, so they can never
    // make the page itself taller (a second scroll bar and an empty white area at the bottom).
    <div className="relative flex h-screen overflow-hidden bg-[#F8FAFC]">
      <aside className={`${doctorSidebarCollapsed ? 'w-[72px]' : 'w-[260px]'} hidden bg-[#0A1628] flex-col transition-all duration-300 shadow-2xl lg:flex`}>
        <div className="flex h-[72px] items-center justify-between border-b border-white/[0.06] px-6">
          {!doctorSidebarCollapsed ? (
            <>
              <button
                type="button"
                onClick={() => navigate('/doctor/dashboard')}
                className="min-w-0 text-start"
              >
                <h1 className="text-lg font-bold text-white">CeenAiX</h1>
                <p className="truncate text-[10px] uppercase tracking-wide text-teal-400">{portalLabel}</p>
              </button>
              <button
                type="button"
                onClick={() => setDoctorSidebarCollapsed(true)}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                aria-label={t('portalShell.collapseSidebar', { defaultValue: 'Collapse sidebar' })}
                title={t('portalShell.collapse', { defaultValue: 'Collapse' })}
              >
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setDoctorSidebarCollapsed(false)}
              className="mx-auto rounded-lg p-2 transition-colors hover:bg-white/10"
              aria-label={t('portalShell.expandSidebar', { defaultValue: 'Expand sidebar' })}
              title={t('portalShell.expand', { defaultValue: 'Expand' })}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-teal-500 to-teal-600 text-sm font-bold text-white">
                C
              </div>
            </button>
          )}
        </div>

        {!doctorSidebarCollapsed ? (
        <div className="px-4 py-4">
          <div className="rounded-xl border border-teal-500/20 bg-teal-500/10 p-3">
            <div className="flex items-start gap-3">
              <div className="relative">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-[#0A1628] to-teal-600 text-sm font-bold text-white shadow-lg">
                  {getInitials(accountDisplayName)}
                </div>
                <div className="absolute -bottom-0.5 -end-0.5 h-3 w-3 rounded-full border-2 border-[#0A1628] bg-emerald-500" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-bold text-white">{accountDisplayName}</p>
                <p className="truncate text-[11px] text-teal-300">{doctorSpecialty}</p>
                {doctorFacility ? (
                  <p className="mt-0.5 truncate text-[11px] text-slate-400" data-testid="doctor-sidebar-facility">
                    {doctorFacility}
                  </p>
                ) : null}
                <div
                  className={`mt-1.5 inline-flex items-center rounded px-2 py-0.5 text-[9px] font-medium ${
                    doctorProfile?.dha_license_verified
                      ? 'bg-emerald-900/50 text-emerald-300'
                      : 'bg-amber-900/50 text-amber-300'
                  }`}
                >
                  {doctorProfile?.dha_license_verified ? t('doctor.shell.licenceVerified') : t('doctor.shell.licencePendingBadge')}
                </div>
                <p className="mt-0.5 font-mono text-[9px] text-slate-500">{doctorLicense}</p>
              </div>
            </div>
          </div>
        </div>
        ) : null}

        <nav className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
          {doctorTopNavGroups.map((group) => (
            <div key={group.id} className="space-y-0.5">
              {group.title && !doctorSidebarCollapsed ? (
                <div className="px-3 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-[0.28em] text-slate-500/90">
                  {group.title}
                </div>
              ) : null}
              {group.items.map((item, index) => renderDoctorNavItem(item, `${group.id}-${index}`))}
            </div>
          ))}
        </nav>

        {!doctorSidebarCollapsed ? (
        <div className="border-t border-white/[0.06] p-3.5 space-y-2.5">
          <p className="px-2 text-[9px] font-semibold uppercase tracking-wider text-slate-500">{t('doctor.shell.groups.today')}</p>
          <div className="space-y-2 text-[12px]">
            <div className="flex items-center justify-between px-2">
              <div className="flex items-center gap-2 text-slate-400">
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {t('doctor.shell.today.appointments', {
                    count: todayAppointmentsCount,
                    value: formatLocaleDigits(todayAppointmentsCount, i18n.language),
                  })}
                </span>
              </div>
              <span className="font-mono text-[12px] font-semibold text-teal-400">
                {t('doctor.shell.today.done', {
                  done: formatLocaleDigits(completedTodayAppointmentsCount, i18n.language),
                  total: formatLocaleDigits(todayAppointmentsCount, i18n.language),
                })}
              </span>
            </div>
            <div className="flex items-center justify-between px-2">
              <div className="flex items-center gap-2 text-slate-400">
                <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('doctor.earnings.earnedTodayEstimate')}</span>
              </div>
              <span className="font-mono text-[12px] font-semibold text-emerald-400" data-testid="doctor-sidebar-earned">
                {earnedTodayEstimate !== null ? formatLocaleCurrency(earnedTodayEstimate, i18n.language) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between px-2">
              <div className="flex items-center gap-2 text-slate-400">
                <span
                  className={`h-2 w-2 rounded-full ${
                    (doctorChromeData?.criticalResultsCount ?? 0) > 0 ? 'animate-pulse bg-red-500' : 'bg-slate-500'
                  }`}
                />
                <span>{t('doctor.shell.today.criticalAlerts')}</span>
              </div>
              <span className="font-mono text-[12px] font-bold text-red-400">
                {formatLocaleDigits(doctorChromeData?.criticalResultsCount ?? 0, i18n.language)}
                {doctorChromeData?.criticalResultsCount ? ` ${t('doctor.shell.today.urgent')}` : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-red-400"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{t('portalShell.signOut')}</span>
          </button>
        </div>
        ) : (
          <button
            type="button"
            onClick={() => setDoctorSidebarCollapsed(false)}
            className="border-t border-white/[0.06] p-4 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            aria-label={t('portalShell.expandSidebar', { defaultValue: 'Expand sidebar' })}
            title={t('portalShell.expand', { defaultValue: 'Expand' })}
          >
            <ChevronRight className="mx-auto h-5 w-5 rtl:rotate-180" aria-hidden="true" />
          </button>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-slate-900" data-testid="doctor-page-title">
                {doctorPageTitle}
              </p>
              <p className="hidden text-xs text-slate-500 sm:block" data-testid="doctor-now">
                {formatDoctorNow}
              </p>
            </div>
          </div>

          <div className="hidden min-w-0 flex-1 items-center justify-center gap-2 px-6 lg:flex">
            {doctorStatusChips.map((chip) => (
              <span
                key={chip.id}
                className={`truncate rounded-lg px-3 py-1.5 text-[13px] font-medium ${chip.className}`}
              >
                {chip.label}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <LanguageSwitcher dense variant="light" />
            <button
              type="button"
              onClick={() => navigate('/doctor/notifications')}
              aria-label={
                doctorUnreadNotifications > 0
                  ? t('doctor.notifications.bellLabel', {
                      count: doctorUnreadNotifications,
                      value: formatLocaleDigits(doctorUnreadNotifications, i18n.language),
                    })
                  : t('nav.notifications')
              }
              title={t('nav.notifications')}
              data-testid="doctor-notifications-bell"
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {doctorUnreadNotifications > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white"
                >
                  {doctorUnreadNotifications > 9
                    ? `${formatLocaleDigits(9, i18n.language)}+`
                    : formatLocaleDigits(doctorUnreadNotifications, i18n.language)}
                </span>
              ) : null}
            </button>
            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((current) => !current)}
                className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-start"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 text-sm font-bold text-white">
                  {getInitials(accountDisplayName)}
                </div>
                <div className="hidden min-w-0 md:block">
                  <p className="truncate text-sm font-semibold text-slate-900">{accountDisplayName}</p>
                  <p className="truncate text-xs text-slate-500">{doctorSpecialty}</p>
                </div>
              </button>

              {accountMenuOpen ? (
                <div className="absolute end-0 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                  <div className="border-b border-slate-100 px-4 py-4">
                    <p className="text-sm font-semibold text-slate-900">{accountDisplayName}</p>
                    <p className="mt-1 text-xs text-slate-500">{accountDisplayEmail ?? doctorSpecialty}</p>
                  </div>
                  <div className="p-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        navigate(accountPath);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      <Settings className="h-4 w-4" aria-hidden="true" />
                      <span>{t('nav.profile')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setShowLogoutConfirm(true);
                      }}
                      className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>{t('nav.logOut')}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <nav className="lg:hidden flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          {doctorMobileNavItems.map((item) => {
            if (!item.href) {
              return null;
            }
            const Icon = item.icon;
            const active = isActivePath(location.pathname, item.href);
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => navigate(item.href!)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-teal-50 hover:text-teal-700'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.badge ? (
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${active ? 'bg-white/20 text-white' : doctorBadgeToneClass(item.badgeTone)}`}>
                    {formatLocaleDigits(item.badge, i18n.language)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <main className="relative min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</main>
      </div>
      {showLogoutConfirm ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-6">
            <h3 className="text-lg font-bold text-gray-900">{t('nav.logOutConfirmTitle')}</h3>
            <p className="mt-2 text-sm text-gray-500">{t('nav.logOutConfirmBody')}</p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
              >
                {t('shared.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  void handleSignOut();
                }}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700"
              >
                {t('nav.logOutConfirmYes')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
