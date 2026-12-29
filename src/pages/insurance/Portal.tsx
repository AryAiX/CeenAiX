import { type ReactNode, useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Download,
  FileText,
  LayoutDashboard,
  LogOut,
  Search,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  isClaimDecided,
  isPreAuthorizationDecided,
  updateInsuranceFraudAlertStatus,
  useInsurancePortal,
  type InsuranceClaim,
  type InsuranceFraudAlert,
  type InsuranceNetworkProvider,
  type InsurancePortalData,
  type InsurancePreAuthorization,
  type InsuranceReportRun,
} from '../../hooks';
import { useIsPhone } from '../../hooks/use-is-phone';
import { useInsuranceMemberTiers } from '../../hooks/use-insurance-member-tiers';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { OpsSignOutDialog } from '../../components/OpsSignOutDialog';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useInsuranceUnreadNotifications } from '../../hooks/use-insurance-notifications';
import { BulkApprove } from './BulkApprove';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleCurrency, resolveLocale, usesArabicEasternNumerals } from '../../lib/i18n-ui';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { ClaimDecisionDialog, type ClaimDecisionKind } from './ClaimDecisionDialog';
import { ContactDetailsCard } from './ContactDetailsCard';
import { FraudResolveDialog } from './FraudResolveDialog';
import { MemberTierBadge, MemberTierFilter, type MemberTierFilterValue } from './MemberTiers';
import { insuranceActionErrorMessage, insuranceLoadErrorMessage } from './insurance-errors';
import { PreAuthDecisionDialog, type PreAuthDecisionKind } from './PreAuthDecisionDialog';
import { PreAuthExportDialog } from './PreAuthExportDialog';
import { CreateReportDialog } from './CreateReportDialog';
import { PreAuthRequestTypeBadge, PreAuthRequestTypeDialog, PreAuthTargetsDialog } from './PreAuthTargetDialogs';
import { effectivePreAuthTargets, targetDurationLabel, type PreAuthTargets } from './pre-auth-targets';
import { ClaimPaymentStatus, MarkClaimPaidDialog } from './ClaimPayment';
import { CLAIM_PAYMENT_TARGET_DAYS, canMarkClaimPaid, isClaimPaymentOverdue } from './claim-payments';
import { downloadInsuranceReport, insuranceReportErrorKey } from './insurance-reports';
import {
  decidedPreAuthsNewestFirst,
  isPreAuthOpen,
  isPreAuthOverdue,
  openPreAuthsByUrgency,
  slaTimeParts,
} from './pre-auth-status';
import {
  AVG_DECISION_WINDOW_DAYS,
  CLAIMS_CHART_MONTHS,
  formatChartMonth,
  formatCompactAed,
  insuranceDashboardFigures,
  monthOverMonthPercent,
  monthlyClaimsVolume,
  type MonthlyClaimsPoint,
} from './dashboard-figures';

type BadgeTone = 'red' | 'amber' | 'blue';
type PillTone = 'red' | 'amber' | 'emerald' | 'blue' | 'violet' | 'slate';

interface InsuranceNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  section: 'main' | 'intelligence' | 'admin';
  badge?: number;
  badgeTone?: BadgeTone;
  pulse?: boolean;
}

// QA-331: numbers and money follow the UI language (Arabic digits and "د.إ." in Arabic).
const formatNumber = (value: number | null | undefined) =>
  typeof value === 'number'
    ? new Intl.NumberFormat(resolveLocale(i18n.language), {
        maximumFractionDigits: 2,
        ...(usesArabicEasternNumerals(i18n.language) ? { numberingSystem: 'arab' } : {}),
      }).format(value)
    : '—';

const formatCurrency = (value: number | null | undefined) =>
  typeof value === 'number' ? formatLocaleCurrency(value, i18n.language) : '—';

// QA-379: page titles in the page language (were fixed English).
const routeTitleKeys: Record<string, string> = {
  '/insurance/portal': 'insurance.frame.dashboardTitle',
  '/insurance/dashboard': 'insurance.frame.dashboardTitle',
  '/insurance/preauth': 'insurance.frame.nav.preauth',
  '/insurance/pre-authorizations': 'insurance.frame.nav.preauth',
  '/insurance/claims': 'insurance.frame.nav.claims',
  '/insurance/members': 'insurance.frame.nav.members',
  '/insurance/fraud': 'insurance.frame.nav.fraud',
  '/insurance/analytics': 'insurance.frame.nav.analytics',
  '/insurance/risk-analytics': 'insurance.frame.nav.analytics',
  '/insurance/network': 'insurance.frame.nav.network',
  '/insurance/reports': 'insurance.frame.nav.reports',
  '/insurance/settings': 'insurance.frame.nav.settings',
  '/insurance/notifications': 'insurance.frame.nav.notifications',
};

const badgeClasses: Record<BadgeTone, string> = {
  red: 'border-red-400/30 bg-red-500/15 text-red-300',
  amber: 'border-amber-400/30 bg-amber-500/15 text-amber-200',
  blue: 'border-blue-400/30 bg-blue-500/15 text-blue-300',
};

const pillClasses: Record<PillTone, string> = {
  red: 'bg-red-50 text-red-700',
  amber: 'bg-amber-50 text-amber-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  blue: 'bg-blue-50 text-blue-700',
  violet: 'bg-violet-50 text-violet-700',
  slate: 'bg-slate-100 text-slate-600',
};

const statusTone = (status: string): PillTone => {
  if (['overdue', 'denied', 'open', 'high'].includes(status)) return 'red';
  if (['review', 'under_review', 'investigating', 'medium'].includes(status)) return 'amber';
  if (['approved', 'resolved', 'ready'].includes(status)) return 'emerald';
  if (['appealed'].includes(status)) return 'violet';
  if (['submitted', 'routine', 'low'].includes(status)) return 'blue';
  return 'slate';
};

const StatusPill = ({ children, tone }: { children: ReactNode; tone: PillTone }) => (
  <span className={`w-fit rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${pillClasses[tone]}`}>
    {children}
  </span>
);

const SectionCard = ({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) => (
  <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="border-b border-slate-100 px-5 py-4">
      <h2 className="text-[15px] font-bold text-slate-900">{title}</h2>
      {subtitle ? <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p> : null}
    </div>
    <div className="p-5">{children}</div>
  </article>
);

const KpiCard = ({ label, value, helper, tone }: { label: string; value: string | number; helper: string; tone: 'blue' | 'emerald' | 'amber' | 'red' }) => {
  const toneClass = {
    blue: 'bg-blue-50 text-blue-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    red: 'bg-red-50 text-red-700',
  }[tone];

  return (
    <article className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className={`mb-3 inline-flex rounded-xl px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide rtl:tracking-normal ${toneClass}`}>
        {label}
      </div>
      <div className="font-mono text-3xl font-bold text-slate-900">{value}</div>
      <div className="mt-1 text-xs text-slate-400">{helper}</div>
    </article>
  );
};

const navItemsForData = (data: InsurancePortalData | null, t: TFunction, unreadNotifications = 0): InsuranceNavItem[] => {
  const overduePreAuths = data?.preAuthorizations.filter((item) => isPreAuthOverdue(item)).length ?? 0;
  const pendingPreAuths = data?.preAuthorizations.filter(isPreAuthOpen).length ?? 0;
  const openClaims = data?.claims.filter((item) => item.status === 'submitted' || item.status === 'under_review').length ?? 0;
  const openFraud = data?.fraudAlerts.filter((item) => item.status !== 'resolved').length ?? 0;

  return [
    { href: '/insurance/dashboard', label: t('insurance.frame.nav.dashboard'), icon: LayoutDashboard, section: 'main', badge: overduePreAuths || undefined, badgeTone: 'red', pulse: overduePreAuths > 0 },
    { href: '/insurance/preauth', label: t('insurance.frame.nav.preauth'), icon: ClipboardList, section: 'main', badge: pendingPreAuths || undefined, badgeTone: 'amber', pulse: pendingPreAuths > 0 },
    { href: '/insurance/claims', label: t('insurance.frame.nav.claims'), icon: FileText, section: 'main', badge: openClaims || undefined, badgeTone: 'blue' },
    { href: '/insurance/members', label: t('insurance.frame.nav.members'), icon: Users, section: 'main' },
    { href: '/insurance/fraud', label: t('insurance.frame.nav.fraud'), icon: AlertOctagon, section: 'intelligence', badge: openFraud || undefined, badgeTone: 'red', pulse: openFraud > 0 },
    { href: '/insurance/analytics', label: t('insurance.frame.nav.analytics'), icon: BarChart3, section: 'intelligence' },
    { href: '/insurance/network', label: t('insurance.frame.nav.network'), icon: Building2, section: 'intelligence' },
    { href: '/insurance/reports', label: t('insurance.frame.nav.reports'), icon: BookOpen, section: 'admin' },
    { href: '/insurance/notifications', label: t('insurance.frame.nav.notifications'), icon: Bell, section: 'admin', badge: unreadNotifications || undefined, badgeTone: 'blue' },
    { href: '/insurance/settings', label: t('insurance.frame.nav.settings'), icon: Settings, section: 'admin' },
  ];
};

export const InsuranceShell = ({
  data,
  children,
  loadError,
  onRetry,
}: {
  data: InsurancePortalData | null;
  children: ReactNode;
  loadError?: string | null;
  onRetry?: () => void;
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile: authProfile, user } = useAuth();
  const { t, i18n: i18nInstance } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  // QA-376: sign out was only in the desktop sidebar (none on phones / tablets) and had no confirmation.
  const [showSignOut, setShowSignOut] = useState(false);
  const currentPath =
    location.pathname === '/insurance/portal'
      ? '/insurance/dashboard'
      : location.pathname === '/insurance/pre-authorizations'
        ? '/insurance/preauth'
        : location.pathname === '/insurance/risk-analytics'
          ? '/insurance/analytics'
          : location.pathname;
  const title = t(routeTitleKeys[location.pathname] ?? 'insurance.frame.dashboardTitle');
  // QA-330: plain message on screen; the raw error is logged once per change.
  const plainLoadError = useMemo(() => (loadError ? insuranceLoadErrorMessage(loadError, t) : null), [loadError, t]);
  // QA-382: unread notifications (bell and menu badge).
  const unreadNotifications = useInsuranceUnreadNotifications() ?? 0;
  const bellLabel = unreadNotifications
    ? t('insurance.frame.bellUnread', { count: unreadNotifications })
    : t('insurance.frame.bell');
  const navItems = navItemsForData(data, t, unreadNotifications);
  const navSections = [
    { id: 'main', title: t('insurance.frame.section.main'), items: navItems.filter((item) => item.section === 'main') },
    { id: 'intelligence', title: t('insurance.frame.section.intelligence'), items: navItems.filter((item) => item.section === 'intelligence') },
    { id: 'admin', title: t('insurance.frame.section.admin'), items: navItems.filter((item) => item.section === 'admin') },
  ];
  const payerName = data?.profile?.displayName ?? data?.organization?.name ?? 'Insurance payer';
  // QA-375: showed officer_name saved on the payer profile, so everyone at the insurer appeared as the same officer.
  // Now the person signed in (as in the other portals).
  const officerName =
    authProfile?.full_name?.trim() || authProfile?.first_name?.trim() || user?.email?.split('@')[0] || t('insurance.frame.userFallback');
  const officerInitials = (() => {
    const parts = officerName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return (parts.length >= 2 ? [...parts[0]][0] + [...parts[1]][0] : [...parts[0]].slice(0, 2).join('')).toUpperCase();
  })();
  const openByUrgency = openPreAuthsByUrgency(data?.preAuthorizations ?? []);
  const urgentPreAuth = openByUrgency[0] ?? null;
  const shellOverdueCount = openByUrgency.filter((item) => isPreAuthOverdue(item)).length;
  const openFraud = data?.fraudAlerts.filter((item) => item.status !== 'resolved').length ?? 0;
  const claimValue = data?.claims.reduce((sum, claim) => sum + claim.amountAed, 0) ?? 0;
  // QA-378: from the member list (was the fixed number saved on the payer profile).
  const activeMemberCount = data?.members.filter((member) => member.isActive).length ?? 0;
  const regulatorName = data?.profile?.regulatorName?.trim() || null;
  const city = data?.organization?.city?.trim() || null;

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      <aside className={`hidden shrink-0 flex-col bg-[#0F2D4A] transition-all duration-300 lg:flex ${collapsed ? 'w-[72px]' : 'w-[260px]'}`}>
        <div className="flex h-16 items-center justify-between border-b border-white/[0.06] px-4">
          {!collapsed ? (
            <div>
              <div className="text-lg font-bold text-white">CeenAiX</div>
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#7BAFD4] rtl:tracking-normal">{t('insurance.frame.portalLabel')}</div>
            </div>
          ) : (
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#1E3A5F] to-teal-600 text-lg font-bold text-white">
              C
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-[#7BAFD4] transition hover:bg-white/10"
            aria-label={collapsed ? t('insurance.frame.expandSidebar') : t('insurance.frame.collapseSidebar')}
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            )}
          </button>
        </div>

        {!collapsed ? (
          <div className="mx-3 my-3 rounded-xl border border-[#1E3A5F]/80 bg-[#1E3A5F]/60 p-3">
            <div className="mb-2 flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-blue-600 bg-[#1E3A5F] text-sm font-bold text-white">
                {payerName.charAt(0)}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[12px] font-bold leading-tight text-white">{payerName}</div>
                {city ? <div className="text-[10px] text-[#93C5E8]">{city}</div> : null}
              </div>
            </div>
            {/* QA-378: no "Regulator pending" / "UAE" filler when the data is missing. */}
            {regulatorName ? <div className="mb-1 text-[9px] text-blue-400">{regulatorName}</div> : null}
            {data ? (
              <div className="mb-1 text-[9px] text-white/40" data-testid="insurance-sidebar-members">
                {t('insurance.frame.activeMembers', { count: activeMemberCount })}
              </div>
            ) : null}
            <div className="truncate text-[9px] text-white/45" data-testid="insurance-signed-in-user">
              {officerName}
            </div>
          </div>
        ) : null}

        <nav className="flex-1 overflow-y-auto py-3">
          {navSections.map((section) => (
            <div key={section.id} className="mb-5">
              {!collapsed ? <div className="mb-1 px-4 font-mono text-[9px] uppercase tracking-[0.18em] text-[#4A7AA8] rtl:tracking-normal">{section.title}</div> : null}
              <div className="flex flex-col gap-0.5 px-2">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = currentPath === item.href;
                  const badgeClass = item.badgeTone ? badgeClasses[item.badgeTone] : '';
                  return (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => navigate(item.href)}
                      className={`flex h-[39px] items-center rounded-xl border-s-[3px] transition-all duration-150 ${
                        collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
                      } ${active ? 'border-teal-300 bg-[#1E3A5F]/70' : 'border-transparent hover:bg-white/[0.05]'}`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-300' : 'text-[#7BAFD4]'}`} />
                      {!collapsed ? (
                        <>
                          <span className={`flex-1 text-start text-[13px] ${active ? 'font-semibold text-[#E2F0FF]' : 'text-[#93C5E8]'}`}>{item.label}</span>
                          {item.badge ? (
                            <span className={`flex h-[18px] min-w-5 items-center justify-center rounded-full border px-1.5 font-mono text-[10px] font-bold ${badgeClass} ${item.pulse ? 'animate-pulse' : ''}`}>
                              {formatNumber(item.badge)}
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {!collapsed ? (
          <div className="mx-3 mb-3 rounded-xl border border-white/[0.05] bg-black/20 p-3">
            <div className="mb-1 font-mono text-[10px] text-[#93C5E8]">{t('insurance.frame.claimsTotal', { amount: formatCurrency(claimValue) })}</div>
            <div className="mb-1.5 flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
              <span className="text-[9px] text-red-300">{t('insurance.frame.fraudOpen', { count: openFraud })}</span>
            </div>
            <div className="mb-1.5 flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              <span className="text-[9px] text-amber-200">{t('insurance.frame.overdue', { count: shellOverdueCount })}</span>
            </div>
            <div className="text-[9px] text-white/40">{t('insurance.frame.pendingReview', { count: openByUrgency.length })}</div>
          </div>
        ) : null}

        <div className="px-2 pb-3">
          <button
            type="button"
            onClick={() => setShowSignOut(true)}
            aria-label={collapsed ? t('insurance.frame.signOut') : undefined}
            className={`flex h-[38px] w-full items-center rounded-xl text-red-300 transition hover:bg-red-500/10 ${collapsed ? 'justify-center' : 'gap-2.5 px-3'}`}
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed ? <span className="text-[13px]">{t('insurance.frame.signOut')}</span> : null}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center border-b border-slate-200 bg-white px-3 sm:px-5">
          <div className="flex min-w-0 shrink items-center gap-3 lg:basis-[280px]">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1E3A5F] text-base font-bold text-white">
              {payerName.charAt(0)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[17px] font-bold leading-tight text-slate-900">{title}</div>
              <div className="truncate text-[13px] text-slate-400">
                {/* QA-379: today in Dubai and in the page language (was the browser's time zone and language). */}
                {payerName} · {formatClinicDate(new Date().toISOString(), i18nInstance.language)}
              </div>
            </div>
          </div>

          <div className="hidden flex-1 justify-center px-6 xl:flex">
            {urgentPreAuth ? (
              <button
                type="button"
                onClick={() => navigate('/insurance/preauth')}
                className="flex max-w-xl items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 transition hover:bg-red-100"
              >
                <AlertOctagon className="h-[15px] w-[15px] shrink-0 animate-pulse text-red-600" />
                <span className="text-xs font-semibold text-red-600">
                  {shellOverdueCount > 0 ? t('insurance.frame.overdue', { count: shellOverdueCount }) : t('insurance.frame.pendingBanner')}
                </span>
                <span className="truncate text-xs text-red-900">
                  — {urgentPreAuth.externalRef} · {urgentPreAuth.procedureName} · {urgentPreAuth.patientName}
                </span>
                <span className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white">{t('insurance.frame.reviewNow')}</span>
              </button>
            ) : null}
          </div>

          <div className="ms-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/insurance/fraud')}
              className="hidden items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 transition hover:bg-red-100 md:flex"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
              <span className="text-xs font-semibold text-red-600">{t('insurance.frame.fraudAlerts', { count: openFraud })}</span>
            </button>
            {/* QA-377: the insurance frame had no EN / AR switch, so its Arabic could not be reached. */}
            <LanguageSwitcher dense variant="light" />
            {/* QA-374: "Export" downloaded every pre-auth with patient, clinician and procedure in one click — no confirmation,
                no audit record, and cells starting with = + - @ ran as formulas in Excel. Removed from the top bar.
                QA-603 (B-I06): it is back on the Pre-Authorizations page, with a confirmation, an audit record and safe cells. */}
            {/* QA-382: the bell opened the pre-auths list with a red dot for any open pre-auth; it now opens
                Notifications with the unread count. */}
            <Link
              to="/insurance/notifications"
              aria-label={bellLabel}
              title={bellLabel}
              aria-current={currentPath === '/insurance/notifications' ? 'page' : undefined}
              data-testid="insurance-bell"
              className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 transition hover:bg-slate-200"
            >
              <Bell className="h-4 w-4 text-slate-600" aria-hidden="true" />
              {unreadNotifications > 0 ? (
                <span
                  className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white"
                  aria-hidden="true"
                >
                  {unreadNotifications > 99 ? '99+' : formatNumber(unreadNotifications)}
                </span>
              ) : null}
            </Link>
            <button
              type="button"
              onClick={() => navigate('/insurance/settings')}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 transition hover:bg-slate-200"
              aria-label={t('insurance.frame.settingsLabel')}
            >
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1E3A5F] text-xs font-bold text-white" title={officerName}>
                {officerInitials}
              </div>
              <ChevronDown className="h-3 w-3 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => setShowSignOut(true)}
              aria-label={t('insurance.frame.signOut')}
              data-testid="insurance-topbar-signout"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 transition hover:bg-red-100 lg:hidden"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <nav className="lg:hidden flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = currentPath === item.href;
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => navigate(item.href)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0F2D4A] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-700'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
                {item.badge ? (
                  <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${item.badgeTone ? badgeClasses[item.badgeTone] : ''} ${item.pulse ? 'animate-pulse' : ''}`}>
                    {formatNumber(item.badge)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <OpsSignOutDialog open={showSignOut} onClose={() => setShowSignOut(false)} />
        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          <div className="space-y-5">
            {plainLoadError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
                <p>{plainLoadError}</p>
                {onRetry ? (
                  <button type="button" onClick={onRetry} className="mt-2 font-semibold underline">
                    {t('insurance.errors.tryAgain')}
                  </button>
                ) : null}
              </div>
            ) : null}
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};

const PreAuthAlert = ({ item }: { item: InsurancePreAuthorization | null }) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  if (!item) return null;

  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 animate-pulse text-red-600" />
          <div>
            <div className="text-[13px] font-bold uppercase tracking-wide text-red-700 rtl:tracking-normal">
              {isPreAuthOverdue(item) ? t('insurance.alert.breachedTitle') : t('insurance.alert.reviewTitle')}
            </div>
            <div className="mt-1 text-sm text-red-900">
              {isPreAuthOverdue(item) ? t('insurance.alert.breachedBody') : t('insurance.alert.reviewBody')}
            </div>
            <div className="mt-2 text-xs text-red-800">
              {item.externalRef} · {item.procedureName} — {item.patientName}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/insurance/preauth')}
          className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
        >
          {t('insurance.alert.reviewButton')}
        </button>
      </div>
    </section>
  );
};

const ClaimsTodayCard = ({ claims, activeMembers }: { claims: InsuranceClaim[]; activeMembers: number | null | undefined }) => {
  const { t } = useTranslation();
  const groups = [
    {
      key: 'approved',
      label: t('insurance.claimsToday.approved'),
      count: claims.filter((claim) => claim.status === 'approved').length,
      amount: claims.filter((claim) => claim.status === 'approved').reduce((sum, claim) => sum + claim.amountAed, 0),
      color: '#10b981',
      text: 'text-emerald-700',
      bg: 'bg-emerald-50',
    },
    {
      key: 'pending',
      label: t('insurance.claimsToday.pending'),
      count: claims.filter((claim) => claim.status === 'submitted' || claim.status === 'under_review').length,
      amount: claims
        .filter((claim) => claim.status === 'submitted' || claim.status === 'under_review')
        .reduce((sum, claim) => sum + claim.amountAed, 0),
      color: '#f59e0b',
      text: 'text-amber-700',
      bg: 'bg-amber-50',
    },
    {
      key: 'denied',
      label: t('insurance.claimsToday.denied'),
      count: claims.filter((claim) => claim.status === 'denied').length,
      amount: claims.filter((claim) => claim.status === 'denied').reduce((sum, claim) => sum + claim.amountAed, 0),
      color: '#ef4444',
      text: 'text-red-700',
      bg: 'bg-red-50',
    },
    {
      key: 'appealed',
      label: t('insurance.claimsToday.appealed'),
      count: claims.filter((claim) => claim.status === 'appealed').length,
      amount: claims.filter((claim) => claim.status === 'appealed').reduce((sum, claim) => sum + claim.amountAed, 0),
      color: '#8b5cf6',
      text: 'text-violet-700',
      bg: 'bg-violet-50',
    },
  ];
  const totalCount = groups.reduce((sum, group) => sum + group.count, 0);
  const totalAmount = groups.reduce((sum, group) => sum + group.amount, 0);
  const exposurePerMember = activeMembers && activeMembers > 0 ? Math.round(totalAmount / activeMembers) : null;
  const circumference = 2 * Math.PI * 42;
  let offset = 0;

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.claimsToday.title')}</h2>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900">{formatCurrency(totalAmount)}</div>
          <div className="text-xs text-slate-400">{t('insurance.claimsToday.submittedToday', { count: totalCount })}</div>
        </div>
        <FileText className="h-5 w-5 text-blue-500" />
      </div>

      <div className="mb-5 flex items-center justify-center">
        <svg width="176" height="176" viewBox="0 0 112 112" role="img" aria-label={t('insurance.claimsToday.chartLabel')}>
          <circle cx="56" cy="56" r="42" fill="none" stroke="#e2e8f0" strokeWidth="14" />
          {groups.map((group) => {
            const ratio = totalAmount > 0 ? group.amount / totalAmount : 0;
            const dash = ratio * circumference;
            const element = (
              <circle
                key={group.key}
                cx="56"
                cy="56"
                r="42"
                fill="none"
                stroke={group.color}
                strokeWidth="14"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
                strokeLinecap="round"
                transform="rotate(-90 56 56)"
              />
            );
            offset += dash;
            return element;
          })}
          <circle cx="56" cy="56" r="29" fill="#ffffff" />
          <text x="56" y="53" textAnchor="middle" className="fill-slate-900 text-[13px] font-bold">
            {formatNumber(totalCount)}
          </text>
          <text x="56" y="66" textAnchor="middle" className="fill-slate-400 text-[7px]">
            {t('insurance.claimsToday.claimsWord')}
          </text>
        </svg>
      </div>

      <div className="space-y-2">
        {groups.map((group) => (
          <div key={group.key} className={`rounded-xl px-3 py-2 ${group.bg}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: group.color }} />
                <span className={`truncate text-sm font-semibold ${group.text}`}>{group.label}</span>
              </div>
              <div className="text-end">
                <div className={`font-mono text-sm font-bold ${group.text}`}>{formatNumber(group.count)}</div>
                <div className="font-mono text-[11px] text-slate-500">{formatCurrency(group.amount)}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 border-t border-slate-100 pt-4">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-400">{t('insurance.claimsToday.total')}</span>
          <span className="font-mono font-bold text-slate-800">{formatCurrency(totalAmount)}</span>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs">
          <span className="text-slate-400">{t('insurance.claimsToday.perMember')}</span>
          <span className="font-mono font-bold text-slate-800">{exposurePerMember == null ? '—' : formatCurrency(exposurePerMember)}</span>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Hosted-style helpers (parity with bolt reference)
// ============================================================================

const KpiHostedCard = ({
  label,
  value,
  caption,
  tone,
}: {
  label: string;
  value: string;
  caption: ReactNode;
  tone: 'amber' | 'blue' | 'emerald' | 'red' | 'violet' | 'slate';
}) => {
  const toneMap: Record<string, { ring: string; bg: string; text: string }> = {
    amber: { ring: 'ring-amber-100', bg: 'bg-amber-50', text: 'text-amber-700' },
    blue: { ring: 'ring-blue-100', bg: 'bg-blue-50', text: 'text-blue-700' },
    emerald: { ring: 'ring-emerald-100', bg: 'bg-emerald-50', text: 'text-emerald-700' },
    red: { ring: 'ring-red-100', bg: 'bg-red-50', text: 'text-red-700' },
    violet: { ring: 'ring-violet-100', bg: 'bg-violet-50', text: 'text-violet-700' },
    slate: { ring: 'ring-slate-100', bg: 'bg-slate-50', text: 'text-slate-700' },
  };
  const toneClasses = toneMap[tone];
  return (
    <article className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ${toneClasses.ring}`}>
      <div
        className={`mb-2 inline-flex rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide rtl:tracking-normal ${toneClasses.bg} ${toneClasses.text}`}
      >
        {label}
      </div>
      <div className="font-mono text-2xl font-bold leading-none text-slate-900">{value}</div>
      <div className="mt-2 text-[11px] font-medium leading-tight text-slate-500">{caption}</div>
    </article>
  );
};

const planTierTone = (label: string | null) => {
  const v = (label ?? '').toLowerCase();
  if (v.includes('gold')) return 'bg-amber-50 text-amber-700 ring-amber-200';
  if (v.includes('silver')) return 'bg-slate-100 text-slate-700 ring-slate-200';
  if (v.includes('basic')) return 'bg-blue-50 text-blue-700 ring-blue-200';
  return 'bg-slate-50 text-slate-600 ring-slate-200';
};

const ageGenderShort = (age: number | null, gender: string | null, t: TFunction) => {
  if (age == null && !gender) return '';
  const g = !gender
    ? ''
    : gender.toLowerCase().startsWith('f')
      ? t('insurance.preAuth.genderFemale')
      : gender.toLowerCase().startsWith('m')
        ? t('insurance.preAuth.genderMale')
        : gender;
  if (age == null) return g;
  return t('insurance.preAuth.ageGender', { age, gender: g });
};

/** "2h 15m remaining" / "45 min overdue" in the UI language. */
const slaLabelFor = (slaDueAt: string, t: TFunction) => {
  const parts = slaTimeParts(slaDueAt);
  if (!parts) return '—';
  const time =
    parts.hours > 0
      ? t('insurance.preAuth.slaHoursMinutes', { hours: parts.hours, minutes: parts.minutes })
      : t('insurance.preAuth.slaMinutes', { minutes: parts.minutes });
  return parts.overdue ? t('insurance.preAuth.slaOverdue', { time }) : t('insurance.preAuth.slaRemaining', { time });
};

const PRIORITY_BADGE: Record<InsurancePreAuthorization['priority'], { key: string; cls: string }> = {
  urgent: { key: 'insurance.preAuth.priorityUrgent', cls: 'bg-red-50 text-red-700 ring-red-200' },
  high: { key: 'insurance.preAuth.priorityHigh', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  routine: { key: 'insurance.preAuth.priorityRoutine', cls: 'bg-slate-50 text-slate-600 ring-slate-200' },
};

/** QA-337: the priority was not shown on rows (only through the Urgent tab; "high" not at all). */
const PreAuthPriorityBadge = ({ priority }: { priority: InsurancePreAuthorization['priority'] }) => {
  const { t } = useTranslation();
  const badge = PRIORITY_BADGE[priority] ?? PRIORITY_BADGE.routine;
  return (
    <span data-testid="preauth-priority" className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${badge.cls}`}>
      {t(badge.key)}
    </span>
  );
};

/**
 * QA-334: a decided pre-auth showed three greyed-out buttons and only the requested amount,
 * so a partial approval (QA-326) looked like the full amount and the reason and date were hidden.
 */
const PreAuthDecisionSummary = ({ row }: { row: InsurancePreAuthorization }) => {
  const { t, i18n: i18nInstance } = useTranslation();
  const language = i18nInstance.language;
  const approved = row.status === 'approved';
  const approvedAmount = row.approvedAmountAed ?? row.requestedAmountAed;
  const partial = approved && row.approvedAmountAed != null && row.approvedAmountAed < row.requestedAmountAed;
  const decidedAt = row.decisionAt && Number.isFinite(Date.parse(row.decisionAt)) ? row.decisionAt : null;
  return (
    <div className="space-y-0.5 text-start" data-testid="preauth-decision">
      <span
        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
          approved ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'
        }`}
      >
        {approved ? t('insurance.preAuth.decisionApproved') : t('insurance.preAuth.decisionDenied')}
      </span>
      {approved ? (
        <div className="font-mono text-xs font-bold text-slate-800">
          {partial
            ? t('insurance.preAuth.approvedOf', {
                approved: formatCurrency(approvedAmount),
                requested: formatCurrency(row.requestedAmountAed),
              })
            : formatCurrency(approvedAmount)}
        </div>
      ) : null}
      {decidedAt ? (
        <div className="text-[11px] text-slate-500">
          {t('insurance.preAuth.decidedOn', {
            date: formatClinicDate(decidedAt, language),
            time: formatClinicTime(decidedAt, language),
          })}
        </div>
      ) : null}
      {row.decisionNote ? (
        <div className="max-w-[260px] break-words text-[11px] text-slate-600">
          {approved
            ? t('insurance.preAuth.note', { note: row.decisionNote })
            : t('insurance.preAuth.reason', { reason: row.decisionNote })}
        </div>
      ) : null}
    </div>
  );
};

const PreAuthHostedTable = ({
  rows,
  max,
  onApproved,
  targets,
}: {
  rows: InsurancePreAuthorization[];
  max?: number;
  onApproved?: () => void;
  /** QA-616: the response targets in force, shown when setting a request type. */
  targets: PreAuthTargets;
}) => {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const visible = max ? rows.slice(0, max) : rows;
  // QA-326: each decision opens a confirmation (amount / reason) instead of acting on one click.
  const [pending, setPending] = useState<{ row: InsurancePreAuthorization; decision: PreAuthDecisionKind } | null>(null);
  // QA-616 (Q5): the request type sets the response deadline (worked out by the database).
  const [typing, setTyping] = useState<InsurancePreAuthorization | null>(null);

  const actionButtons = (row: InsurancePreAuthorization) => (
    <>
      <button
        type="button"
        data-testid="preauth-set-type"
        onClick={() => setTyping(row)}
        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-[#1E3A5F] hover:bg-slate-50"
      >
        {row.requestType ? t('insurance.preAuthTargets.changeType') : t('insurance.preAuthTargets.setType')}
      </button>
      <button
        type="button"
        onClick={() => setPending({ row, decision: 'approve' })}
        disabled={isPreAuthorizationDecided(row.status)}
        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {row.status === 'approved' ? t('insurance.preAuth.approved') : t('insurance.preAuth.approve')}
      </button>
      <button
        type="button"
        onClick={() => setPending({ row, decision: 'review' })}
        disabled={isPreAuthorizationDecided(row.status)}
        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {t('insurance.preAuth.review')}
      </button>
      <button
        type="button"
        onClick={() => setPending({ row, decision: 'deny' })}
        disabled={isPreAuthorizationDecided(row.status)}
        className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {row.status === 'denied' ? t('insurance.preAuth.denied') : t('insurance.preAuth.deny')}
      </button>
    </>
  );

  const decisionDialog = pending ? (
    <PreAuthDecisionDialog
      key={`${pending.row.id}:${pending.decision}`}
      row={pending.row}
      decision={pending.decision}
      onClose={() => setPending(null)}
      onDone={() => {
        setPending(null);
        onApproved?.();
      }}
    />
  ) : typing ? (
    <PreAuthRequestTypeDialog
      key={typing.id}
      row={typing}
      targets={targets}
      onClose={() => setTyping(null)}
      onSaved={() => {
        setTyping(null);
        onApproved?.();
      }}
    />
  ) : null;

  // QA-332: on a phone the 1,080 px table needed sideways scrolling to reach the SLA and the
  // buttons. One card per pre-auth instead (only one layout is rendered, see useIsPhone).
  if (isPhone) {
    return (
      <div>
        {visible.length === 0 ? (
          <p className="rounded-xl border border-slate-100 px-3 py-6 text-center text-sm text-slate-500">{t('insurance.preAuth.empty')}</p>
        ) : (
          <ul className="space-y-3">
            {visible.map((row) => {
              const overdue = isPreAuthOverdue(row);
              const slaLabel = isPreAuthOpen(row) ? slaLabelFor(row.slaDueAt, t) : t('insurance.preAuth.decided');
              const ageGender = ageGenderShort(row.patientAge, row.patientGender, t);
              return (
                <li
                  key={row.id}
                  data-testid="preauth-card"
                  className={`rounded-xl border p-3 ${overdue ? 'border-red-200 bg-red-50/60' : 'border-slate-100 bg-white'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="break-all font-mono text-xs font-bold text-slate-700" dir="ltr">
                        {row.externalRef}
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900">
                        {row.patientName}
                        {ageGender ? <span className="ms-1.5 font-mono text-[10px] font-normal text-slate-500">{ageGender}</span> : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1">
                      <PreAuthPriorityBadge priority={row.priority} />
                      <PreAuthRequestTypeBadge type={row.requestType} />
                      {overdue ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                          {t('insurance.preAuth.overdueBadge')}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-2 text-sm text-slate-800">{row.procedureName}</div>
                  <div className="text-xs text-slate-500">
                    {row.clinicianName} · {row.providerName}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-slate-800">{formatCurrency(row.requestedAmountAed)}</span>
                    <span className={`text-xs font-bold ${overdue ? 'text-red-700' : 'text-slate-600'}`}>{slaLabel}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {isPreAuthorizationDecided(row.status) ? <PreAuthDecisionSummary row={row} /> : actionButtons(row)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {decisionDialog}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-100">
      <div className="overflow-x-auto">
        <table className="min-w-[1080px] w-full text-sm">
          <thead className="bg-slate-50 text-start text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
            <tr>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colRef')}</th>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colPatient')}</th>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colDoctor')}</th>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colProcedure')}</th>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colCost')}</th>
              <th className="px-3 py-2.5 text-start">{t('insurance.preAuth.colSla')}</th>
              <th className="px-3 py-2.5 text-end">{t('insurance.preAuth.colActions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {visible.map((row) => {
              const overdue = isPreAuthOverdue(row);
              const slaLabel = isPreAuthOpen(row) ? slaLabelFor(row.slaDueAt, t) : t('insurance.preAuth.decided');
              const ageGender = ageGenderShort(row.patientAge, row.patientGender, t);
              return (
                <tr key={row.id} className={`align-top ${overdue ? 'bg-red-50/50' : ''}`}>
                  <td className="px-3 py-3">
                    {/* QA-335: the full reference (it was cut to "PA-00912", which repeats across days and
                        doesn't match the clinic's reference); left-to-right also in Arabic. */}
                    <div className="whitespace-nowrap font-mono text-xs font-bold text-slate-700" dir="ltr">
                      {row.externalRef}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <PreAuthPriorityBadge priority={row.priority} />
                      <PreAuthRequestTypeBadge type={row.requestType} />
                      {overdue ? (
                        <span className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700 ring-1 ring-red-200">
                          {t('insurance.preAuth.overdueBadge')}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-sm font-semibold text-slate-900">{row.patientName}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                      {row.planLabel ? (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${planTierTone(row.planLabel)}`}>
                          {row.planLabel}
                        </span>
                      ) : null}
                      {ageGender ? <span className="font-mono text-[10px] text-slate-500">{ageGender}</span> : null}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-sm font-semibold text-slate-700">{row.clinicianName}</div>
                    <div className="text-xs text-slate-500">{row.providerName}</div>
                    {row.isCeenaixEprescribed ? (
                      <div className="mt-0.5 text-[10px] font-semibold text-emerald-700">{t('insurance.preAuth.eprescribed')}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-sm font-semibold text-slate-900">{row.procedureName}</div>
                    {row.procedureIcdCode ? (
                      <div className="font-mono text-[10px] text-slate-500">{row.procedureIcdCode}</div>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-mono text-sm font-bold text-slate-800">{formatCurrency(row.requestedAmountAed)}</div>
                    {row.coverageLabel ? (
                      <div className={`text-[11px] font-semibold ${row.coverageLabel.toLowerCase().includes('not') ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {row.coverageLabel}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <span className={`text-xs font-bold ${overdue ? 'text-red-700' : 'text-slate-600'}`}>{slaLabel}</span>
                  </td>
                  <td className="px-3 py-3 text-end">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {isPreAuthorizationDecided(row.status) ? <PreAuthDecisionSummary row={row} /> : actionButtons(row)}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-sm text-slate-500">{t('insurance.preAuth.empty')}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {decisionDialog}
    </div>
  );
};

/** QA-355: each severity has its own label and colours (low alerts showed as "MEDIUM" in amber). */
const FRAUD_SEVERITY_STYLE: Record<InsuranceFraudAlert['severity'], { labelKey: string; card: string; text: string }> = {
  high: { labelKey: 'insurance.fraud.severityHigh', card: 'border-red-200 bg-red-50', text: 'text-red-700' },
  medium: { labelKey: 'insurance.fraud.severityMedium', card: 'border-amber-200 bg-amber-50', text: 'text-amber-700' },
  low: { labelKey: 'insurance.fraud.severityLow', card: 'border-sky-200 bg-sky-50', text: 'text-sky-700' },
};

const FRAUD_STATUS_BADGE: Record<InsuranceFraudAlert['status'], string> = {
  open: 'bg-white text-red-700 ring-red-200',
  investigating: 'bg-white text-violet-700 ring-violet-200',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

const FraudAlertCard = ({
  alert,
  onChanged,
}: {
  alert: InsuranceFraudAlert;
  onChanged?: () => void;
}) => {
  const { t, i18n: i18nInstance } = useTranslation();
  const language = i18nInstance.language;
  const severity = FRAUD_SEVERITY_STYLE[alert.severity] ?? FRAUD_SEVERITY_STYLE.medium;
  const isResolved = alert.status === 'resolved';
  const resolvedAt = alert.resolvedAt && Number.isFinite(Date.parse(alert.resolvedAt)) ? alert.resolvedAt : null;
  const [busyStatus, setBusyStatus] = useState<InsuranceFraudAlert['status'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  // "Investigate" stays one click (no note needed); "Resolve" asks for a note (QA-328).
  const handleInvestigate = async () => {
    setError(null);
    setBusyStatus('investigating');
    try {
      await updateInsuranceFraudAlertStatus(alert.id, 'investigating');
      onChanged?.();
    } catch (updateError) {
      setError(insuranceActionErrorMessage(updateError, t));
    } finally {
      setBusyStatus(null);
    }
  };

  return (
    // QA-356: resolved alerts are shown plainly, with when and why they were resolved.
    <div className={`rounded-xl border p-3 ${isResolved ? 'border-slate-200 bg-white' : severity.card}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[11px] font-bold uppercase ${severity.text}`}>
          {t(severity.labelKey)} ·{' '}
          {t('insurance.fraud.riskScore', { score: alert.score })}
        </span>
        <span
          data-testid="fraud-status"
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${FRAUD_STATUS_BADGE[alert.status] ?? FRAUD_STATUS_BADGE.open}`}
        >
          {t(`insurance.fraud.status.${alert.status}`, { defaultValue: alert.status })}
        </span>
      </div>
      <div className="mt-1 text-sm font-bold text-slate-900">{alert.subjectName}</div>
      <div className="text-[11px] text-slate-500">
        <span className="font-mono" dir="ltr">
          {alert.externalRef}
        </span>
        {alert.subjectType ? <> · {t(`insurance.fraud.subjectType.${alert.subjectType}`, { defaultValue: alert.subjectType })}</> : null}
      </div>
      <div className="mt-1 text-xs leading-relaxed text-slate-700">{alert.reason}</div>
      <div className="mt-2 font-mono text-[11px] font-semibold text-slate-600">
        {t('insurance.fraud.amountAtRisk', { amount: formatCurrency(alert.exposureAmountAed) })}
      </div>
      {isResolved ? (
        <div className="mt-2 space-y-0.5 rounded-lg bg-emerald-50/60 px-2.5 py-2 text-[11px]" data-testid="fraud-resolution">
          {resolvedAt ? (
            <div className="font-semibold text-emerald-800">
              {t('insurance.fraud.resolvedOn', {
                date: formatClinicDate(resolvedAt, language),
                time: formatClinicTime(resolvedAt, language),
              })}
            </div>
          ) : null}
          {alert.resolutionNote ? (
            <div className="break-words text-slate-700">{t('insurance.fraud.resolutionNote', { note: alert.resolutionNote })}</div>
          ) : null}
          {typeof alert.savingsAmountAed === 'number' ? (
            <div data-testid="fraud-savings" className="font-semibold text-emerald-800">
              {t('insurance.fraud.savingsRecorded', { amount: formatCurrency(alert.savingsAmountAed) })}
            </div>
          ) : null}
        </div>
      ) : (
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => void handleInvestigate()}
          disabled={busyStatus !== null || alert.status === 'investigating' || alert.status === 'resolved'}
          className="rounded-lg bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busyStatus === 'investigating'
            ? t('insurance.fraud.busy')
            : alert.status === 'investigating'
              ? t('insurance.fraud.investigating')
              : t('insurance.fraud.investigate')}
        </button>
        <button
          type="button"
          onClick={() => setResolving(true)}
          disabled={busyStatus !== null || alert.status === 'resolved'}
          className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[10px] font-bold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('insurance.fraud.resolve')}
        </button>
      </div>
      )}
      {error ? <p className="mt-2 text-[11px] font-semibold text-rose-700">{error}</p> : null}
      {resolving ? (
        <FraudResolveDialog
          alert={alert}
          onClose={() => setResolving(false)}
          onDone={() => {
            setResolving(false);
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
};

const fraudScoreBadge = (score: 'low' | 'medium' | 'high' | null, t: TFunction) => {
  if (score === 'high') return { label: t('insurance.fraud.scoreHigh'), cls: 'text-red-700' };
  if (score === 'medium') return { label: t('insurance.fraud.scoreMedium'), cls: 'text-amber-700' };
  if (score === 'low') return { label: t('insurance.fraud.scoreLow'), cls: 'text-emerald-700' };
  return { label: '—', cls: 'text-slate-500' };
};

/** The dashboard card lists the top providers only; the Network page lists them all. */
const TOP_PROVIDERS_ON_DASHBOARD = 5;

// QA-365: the specialty (which search matches), the approval rate (averaged in the KPI) and the note were not shown,
// and an empty list showed an empty table.
const NetworkProvidersTable = ({ rows, emptyText }: { rows: InsuranceNetworkProvider[]; emptyText?: string }) => {
  const { t } = useTranslation();
  return (
  <div className="overflow-hidden rounded-xl border border-slate-100">
    <div className="overflow-x-auto">
      <table className="min-w-[720px] w-full text-sm">
        <thead className="bg-slate-50 text-start text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
          <tr>
            <th className="px-3 py-2.5 text-start">{t('insurance.providers.colProvider')}</th>
            <th className="px-3 py-2.5 text-end">{t('insurance.providers.colClaims')}</th>
            <th className="px-3 py-2.5 text-end">{t('insurance.providers.colAvgValue')}</th>
            <th className="px-3 py-2.5 text-end">{t('insurance.providers.colApproval')}</th>
            <th className="px-3 py-2.5 text-end">{t('insurance.providers.colDenial')}</th>
            <th className="px-3 py-2.5 text-start">{t('insurance.providers.colFraud')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {rows.length === 0 && emptyText ? (
            <tr>
              <td colSpan={6} className="px-3 py-6 text-center text-sm text-slate-500">
                {emptyText}
              </td>
            </tr>
          ) : null}
          {rows.map((row) => {
            const fraud = fraudScoreBadge(row.fraudScore, t);
            return (
              <tr key={row.id} className="align-top">
                <td className="px-3 py-3">
                  <div className="text-sm font-semibold text-slate-900">{row.providerName}</div>
                  <div className="text-xs text-slate-500">{[row.specialty, row.performanceFlag].filter(Boolean).join(' · ')}</div>
                  {row.networkNote ? (
                    <div className="mt-0.5 max-w-[280px] break-words text-[11px] text-slate-500">{t('insurance.providers.note', { note: row.networkNote })}</div>
                  ) : null}
                </td>
                <td className="px-3 py-3 text-end font-mono text-sm text-slate-700">{formatNumber(row.claimsCount)}</td>
                <td className="px-3 py-3 text-end font-mono text-sm font-bold text-slate-800">{formatCurrency(row.averageCostAed)}</td>
                <td className="px-3 py-3 text-end font-mono text-sm font-bold text-slate-700">
                  {t('insurance.providers.percent', { value: row.approvalRatePercent })}
                </td>
                {/* QA-327: showed the APPROVAL rate here when the denial rate was empty, with a ✅ / ⚠ against a made-up 5% line. */}
                <td className="px-3 py-3 text-end font-mono text-sm font-bold text-slate-700">
                  {row.denialRatePercent == null ? '—' : t('insurance.providers.percent', { value: row.denialRatePercent })}
                </td>
                <td className={`px-3 py-3 font-bold ${fraud.cls}`}>{fraud.label}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </div>
  );
};

const CHART_MODE_KEYS = { volume: 'insurance.chart.modeVolume', value: 'insurance.chart.modeValue', both: 'insurance.chart.modeBoth' } as const;

const MonthlyVolumeChart = ({ points }: { points: MonthlyClaimsPoint[] }) => {
  const { t, i18n: i18nInstance } = useTranslation();
  const language = i18nInstance.language;
  const maxValue = Math.max(1, ...points.map((p) => p.claimsValueAed));
  const maxCount = Math.max(1, ...points.map((p) => p.claimsCount));
  const [mode, setMode] = useState<'volume' | 'value' | 'both'>('both');
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['volume', 'value', 'both'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            aria-pressed={mode === m}
            className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${
              mode === m ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t(CHART_MODE_KEYS[m])}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        {points.map((p) => {
          const valueH = Math.round((p.claimsValueAed / maxValue) * 100);
          const countH = Math.round((p.claimsCount / maxCount) * 100);
          return (
            <div key={p.key} className={`flex h-44 flex-col justify-end rounded-xl p-2 ${p.isCurrentMonth ? 'bg-blue-50 ring-1 ring-blue-200' : 'bg-slate-50'}`}>
              <div className="flex flex-1 items-end gap-1">
                {(mode === 'volume' || mode === 'both') ? (
                  <div className="w-full rounded-t bg-blue-500" style={{ height: `${countH}%` }} />
                ) : null}
                {(mode === 'value' || mode === 'both') ? (
                  <div className="w-full rounded-t bg-violet-500" style={{ height: `${valueH}%` }} />
                ) : null}
              </div>
              <div className="mt-2 text-center font-mono text-[11px] text-slate-700">{formatChartMonth(p.year, p.month, language)}</div>
              <div className="text-center font-mono text-[10px] text-slate-500">
                {t('insurance.chart.cell', { claims: formatNumber(p.claimsCount), value: formatCompactAed(p.claimsValueAed, language) })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const useInsurancePageData = () => {
  const query = useInsurancePortal();
  const data = query.data;
  const pendingPreAuths = openPreAuthsByUrgency(data?.preAuthorizations ?? []);
  const overduePreAuth = pendingPreAuths[0] ?? null;
  const claimTotal = data?.claims.reduce((sum, claim) => sum + claim.amountAed, 0) ?? 0;
  const approvedClaims = data?.claims.filter((claim) => claim.status === 'approved') ?? [];
  const openFraud = data?.fraudAlerts.filter((item) => item.status !== 'resolved') ?? [];

  return {
    ...query,
    data,
    pendingPreAuths,
    overduePreAuth,
    claimTotal,
    approvedClaims,
    openFraud,
  };
};

export const InsurancePortal = () => {
  const navigate = useNavigate();
  const { t, i18n: i18nInstance } = useTranslation();
  const language = i18nInstance.language;
  const { data, loading, error, overduePreAuth, openFraud, refetch } = useInsurancePageData();
  const profile = data?.profile ?? null;
  const preAuths = useMemo(() => data?.preAuthorizations ?? [], [data?.preAuthorizations]);
  const fraudAlerts = data?.fraudAlerts ?? [];
  const pendingPreAuths = useMemo(() => openPreAuthsByUrgency(preAuths), [preAuths]);
  const urgentPending = pendingPreAuths.filter((p) => p.priority === 'urgent').length;
  const standardPending = pendingPreAuths.length - urgentPending;
  const overdueCount = pendingPreAuths.filter((p) => isPreAuthOverdue(p)).length;
  const aiHigh = fraudAlerts.filter((a) => a.severity === 'high' && a.status !== 'resolved').length;
  const aiMedium = fraudAlerts.filter((a) => a.severity === 'medium' && a.status !== 'resolved').length;
  const figures = useMemo(
    () =>
      insuranceDashboardFigures({
        claims: data?.claims ?? [],
        preAuthorizations: preAuths,
        members: data?.members ?? [],
      }),
    [data?.claims, data?.members, preAuths]
  );
  const monthlyVolume = useMemo(() => monthlyClaimsVolume(data?.claims ?? []), [data?.claims]);
  const thisMonth = monthlyVolume[monthlyVolume.length - 1];
  const lastMonth = monthlyVolume[monthlyVolume.length - 2];
  const lastMonthChange = monthOverMonthPercent(lastMonth, monthlyVolume[monthlyVolume.length - 3]);
  const claimsBudgetAed = profile?.claimsBudgetAed ?? null;
  const [filter, setFilter] = useState<'all' | 'urgent' | 'overdue'>('all');
  // QA-325: the queue lists open pre-auths only (it said "N pending" but listed decided ones too).
  const filtered = useMemo(() => {
    if (filter === 'urgent') return pendingPreAuths.filter((p) => p.priority === 'urgent');
    if (filter === 'overdue') return pendingPreAuths.filter((p) => isPreAuthOverdue(p));
    return pendingPreAuths;
  }, [pendingPreAuths, filter]);

  const filterTabs: Array<{ id: typeof filter; label: string; count: number }> = [
    { id: 'all', label: t('insurance.dashboard.filterAllOpen'), count: pendingPreAuths.length },
    { id: 'urgent', label: t('insurance.dashboard.filterUrgent'), count: pendingPreAuths.filter((p) => p.priority === 'urgent').length },
    { id: 'overdue', label: t('insurance.dashboard.filterOverdue'), count: overdueCount },
  ];
  const loadingValue = t('insurance.dashboard.loadingValue');
  // QA-616 (Q5): the response targets by request type (standard, or this insurer's stricter ones).
  const preAuthTargets = effectivePreAuthTargets(profile);
  const slaTargets = [
    t('insurance.dashboard.targetOutpatient', { time: targetDurationLabel(t, preAuthTargets.outpatient, i18n.language) }),
    t('insurance.dashboard.targetInpatient', { time: targetDurationLabel(t, preAuthTargets.inpatient, i18n.language) }),
    t('insurance.dashboard.targetEmergency'),
  ];
  const signedChange =
    lastMonthChange == null ? null : `${lastMonthChange > 0 ? '+' : lastMonthChange < 0 ? '−' : ''}${formatNumber(Math.abs(lastMonthChange))}`;

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <PreAuthAlert item={overduePreAuth} />

      {/* Hosted-style 6-tile KPI grid */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiHostedCard
          label={t('insurance.dashboard.kpiPending')}
          value={loading ? loadingValue : formatNumber(pendingPreAuths.length)}
          caption={
            <>
              <span className="font-bold text-amber-700">{t('insurance.dashboard.urgentCount', { count: urgentPending })}</span>
              {profile?.slaTargetUrgentHours != null ? (
                <span className="text-slate-400">{t('insurance.dashboard.urgentTarget', { hours: profile.slaTargetUrgentHours })}</span>
              ) : null}
              <span className="text-slate-400"> · </span>
              <span>{t('insurance.dashboard.standardCount', { count: standardPending })}</span>
            </>
          }
          tone="amber"
        />
        <KpiHostedCard
          label={t('insurance.dashboard.kpiClaimsToday')}
          value={loading ? loadingValue : formatNumber(figures.claimsToday.count)}
          caption={<div className="font-mono font-bold text-slate-700">{formatCurrency(figures.claimsToday.amountAed)}</div>}
          tone="blue"
        />
        <KpiHostedCard
          label={t('insurance.dashboard.kpiDecidedToday')}
          value={loading ? loadingValue : formatNumber(figures.decidedToday.approved + figures.decidedToday.denied)}
          caption={
            <>
              <span className="font-bold text-emerald-700">
                {t('insurance.dashboard.approvedCount', { count: figures.decidedToday.approved })}
              </span>
              <span className="text-slate-400"> · </span>
              <span>{t('insurance.dashboard.deniedCount', { count: figures.decidedToday.denied })}</span>
            </>
          }
          tone="emerald"
        />
        <KpiHostedCard
          label={t('insurance.dashboard.kpiFraud')}
          value={loading ? loadingValue : formatNumber(openFraud.length)}
          caption={
            <>
              <span className="font-bold text-red-700">{t('insurance.dashboard.highRiskCount', { count: aiHigh })}</span>
              <span className="text-slate-400"> · </span>
              <span>{t('insurance.dashboard.mediumCount', { count: aiMedium })}</span>
            </>
          }
          tone="red"
        />
        <KpiHostedCard
          label={t('insurance.dashboard.kpiAvgDecision')}
          value={
            loading
              ? loadingValue
              : figures.avgDecisionHours == null
                ? '—'
                : t('insurance.dashboard.hoursValue', { hours: figures.avgDecisionHours })
          }
          caption={
            <>
              <div>
                {t('insurance.dashboard.decidedInWindow', { count: figures.decidedInWindow, days: AVG_DECISION_WINDOW_DAYS })}
              </div>
              {slaTargets.length > 0 ? (
                <div>
                  {t('insurance.dashboard.targets', { targets: slaTargets.join(t('insurance.dashboard.targetSeparator')) })}
                </div>
              ) : null}
              {overdueCount > 0 ? (
                <div className="text-amber-700">{t('insurance.dashboard.overdueCount', { count: overdueCount })}</div>
              ) : null}
            </>
          }
          tone="violet"
        />
        <KpiHostedCard
          label={t('insurance.dashboard.kpiMembers')}
          value={loading ? loadingValue : formatNumber(figures.members.active)}
          caption={<>{t('insurance.dashboard.ofMembers', { count: figures.members.total })}</>}
          tone="slate"
        />
      </section>

      {/* Pre-Auth Queue + Right-rail (Claims Today, Fraud, Providers) */}
      <section className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        <div className="space-y-5 xl:col-span-3">
          <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.dashboard.queueTitle')}</h2>
                <p className="mt-0.5 text-xs text-slate-400">{t('insurance.dashboard.pendingCount', { count: pendingPreAuths.length })}</p>
              </div>
              <div className="flex flex-col items-end gap-1 rtl:items-start">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/insurance/preauth')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  >
                    {t('insurance.dashboard.viewAll')}
                  </button>
                </div>
              </div>
            </div>
            <div className="border-b border-slate-100 px-5 py-3">
              <div className="flex flex-wrap gap-1.5">
                {filterTabs.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setFilter(tab.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-bold ${filter === tab.id ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                  >
                    {tab.label} <span className="opacity-70">{formatNumber(tab.count)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="p-5">
              <PreAuthHostedTable rows={filtered} max={5} onApproved={refetch} targets={effectivePreAuthTargets(profile)} />
              {filtered.length > 5 ? (
                <button
                  type="button"
                  onClick={() => navigate('/insurance/preauth')}
                  className="mt-3 w-full rounded-lg bg-slate-50 px-4 py-2 text-xs font-bold text-[#1E3A5F] hover:bg-slate-100"
                >
                  {t('insurance.dashboard.showMore', { count: filtered.length - 5 })}
                </button>
              ) : null}
            </div>
          </article>

          {/* Claims Volume Chart */}
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.dashboard.chartTitle')}</h2>
                <p className="text-xs text-slate-400">{t('insurance.dashboard.chartSubtitle', { months: CLAIMS_CHART_MONTHS })}</p>
              </div>
            </div>
            <MonthlyVolumeChart points={monthlyVolume} />
            {thisMonth && (claimsBudgetAed != null || lastMonthChange != null) ? (
              <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-xs">
                {claimsBudgetAed != null && claimsBudgetAed > 0 ? (
                  <div className="text-slate-700">
                    {t('insurance.dashboard.budgetLine', {
                      month: formatChartMonth(thisMonth.year, thisMonth.month, language, 'long'),
                      spent: formatCurrency(thisMonth.claimsValueAed),
                      budget: formatCurrency(claimsBudgetAed),
                      percent: Math.round((thisMonth.claimsValueAed / claimsBudgetAed) * 100),
                    })}
                  </div>
                ) : null}
                {lastMonth && signedChange != null ? (
                  <div className="mt-1 text-slate-600">
                    {t('insurance.dashboard.changeLine', {
                      month: formatChartMonth(lastMonth.year, lastMonth.month, language, 'long'),
                      change: signedChange,
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
          </article>
        </div>

        <div className="space-y-5 xl:col-span-2">
          <ClaimsTodayCard claims={figures.todaysClaims} activeMembers={figures.members.active} />

          <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.dashboard.fraudTitle')}</h2>
                <p className="mt-0.5 text-xs text-slate-400">{t('insurance.dashboard.fraudOpen', { count: openFraud.length })}</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/insurance/fraud')}
                className="text-xs font-bold text-[#1E3A5F] hover:text-[#27537f]"
              >
                {t('insurance.dashboard.viewAll')}
              </button>
            </div>
            <div className="space-y-3 p-5">
              {openFraud.filter((a) => a.severity === 'high').slice(0, 2).map((alert) => (
                <FraudAlertCard key={alert.id} alert={alert} onChanged={refetch} />
              ))}
              {aiMedium > 0 ? (
                <button
                  type="button"
                  onClick={() => navigate('/insurance/fraud')}
                  className="block w-full rounded-lg bg-amber-50 px-3 py-2 text-start text-xs font-semibold text-amber-700 ring-1 ring-amber-100 hover:bg-amber-100"
                >
                  {t('insurance.dashboard.mediumAlerts', { count: aiMedium })}
                </button>
              ) : null}
            </div>
          </article>

          <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.dashboard.providersTitle')}</h2>
                <p className="mt-0.5 text-xs text-slate-400">{t('insurance.dashboard.providersSubtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/insurance/network')}
                className="text-xs font-bold text-[#1E3A5F] hover:text-[#27537f]"
              >
                {t('insurance.dashboard.viewAll')}
              </button>
            </div>
            <div className="p-5">
              <NetworkProvidersTable
                rows={(data?.networkProviders ?? []).slice(0, TOP_PROVIDERS_ON_DASHBOARD)}
                emptyText={loading ? undefined : t('insurance.providers.empty')}
              />
            </div>
          </article>
        </div>
      </section>

    </InsuranceShell>
  );
};

/** QA-338 / QA-346 / QA-352 / QA-358 / QA-366: rows drawn at a time on the Pre-Authorizations, Claims, Members, Fraud and Network pages. */
const PRE_AUTH_PAGE_SIZE = 50;

export const InsurancePreAuthorizations = () => {
  const { t } = useTranslation();
  const { data, error, overduePreAuth, refetch } = useInsurancePageData();
  const preAuths = useMemo(() => data?.preAuthorizations ?? [], [data?.preAuthorizations]);
  const [search, setSearch] = useState('');
  // QA-338: every pre-auth was drawn at once (thousands since QA-329 loads all rows).
  const [limit, setLimit] = useState(PRE_AUTH_PAGE_SIZE);
  // QA-336: "All" mixed open and decided rows by SLA time, there was no Open or Denied tab, and
  // "Urgent" counted decided ones. Open (overdue first) is the default; decided rows are newest first.
  const [filter, setFilter] = useState<'open' | 'urgent' | 'overdue' | 'approved' | 'denied' | 'all'>('open');
  const [exportOpen, setExportOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const lists = useMemo(() => {
    const open = openPreAuthsByUrgency(preAuths);
    const decided = decidedPreAuthsNewestFirst(preAuths);
    return {
      open,
      urgent: open.filter((p) => p.priority === 'urgent'),
      overdue: open.filter((p) => isPreAuthOverdue(p)),
      approved: decided.filter((p) => p.status === 'approved'),
      denied: decided.filter((p) => p.status === 'denied'),
      all: [...open, ...decided],
    };
  }, [preAuths]);
  const filtered = useMemo(() => {
    const rows = lists[filter];
    // QA-339: also by doctor; leading / trailing spaces ignored.
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((p) =>
      [p.externalRef, p.patientName, p.clinicianName, p.providerName, p.procedureName].some((value) =>
        (value ?? '').toLowerCase().includes(q),
      ),
    );
  }, [lists, filter, search]);

  const filterTabs: Array<{ id: typeof filter; label: string; count: number }> = [
    { id: 'open', label: t('insurance.preAuthPage.tabOpen'), count: lists.open.length },
    { id: 'urgent', label: t('insurance.preAuthPage.tabUrgent'), count: lists.urgent.length },
    { id: 'overdue', label: t('insurance.preAuthPage.tabOverdue'), count: lists.overdue.length },
    { id: 'approved', label: t('insurance.preAuthPage.tabApproved'), count: lists.approved.length },
    { id: 'denied', label: t('insurance.preAuthPage.tabDenied'), count: lists.denied.length },
    { id: 'all', label: t('insurance.preAuthPage.tabAll'), count: lists.all.length },
  ];

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <PreAuthAlert item={overduePreAuth} />
      <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.preAuthPage.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('insurance.preAuthPage.subtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {/* QA-616 (Q5, B-I08): response targets by request type; stricter than the standard only. */}
            <button
              type="button"
              data-testid="preauth-targets-button"
              onClick={() => setTargetsOpen(true)}
              disabled={!data?.organization}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {t('insurance.preAuthTargets.button')}
            </button>
            {/* QA-603 (B-I06): export asks first, is limited to this insurer's rows and is recorded in the audit log. */}
            <button
              type="button"
              data-testid="preauth-export-button"
              onClick={() => setExportOpen(true)}
              disabled={!data?.organization || lists.all.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {t('insurance.preAuthExport.button')}
            </button>
          </div>
        </div>
        <div className="border-b border-slate-100 px-5 py-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label={t('insurance.preAuthPage.searchLabel')}
                value={search}
                maxLength={FORM_FIELD_LIMITS.searchQuery}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(PRE_AUTH_PAGE_SIZE);
                }}
                className="w-full rounded-lg border border-slate-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-blue-400"
                placeholder={t('insurance.preAuthPage.searchPlaceholder')}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filterTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={filter === tab.id}
                  onClick={() => {
                    setFilter(tab.id);
                    setLimit(PRE_AUTH_PAGE_SIZE);
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold ${filter === tab.id ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {tab.label} <span className="opacity-70">{formatNumber(tab.count)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        {data?.organization && lists.open.length > 0 ? <BulkApprove organizationId={data.organization.id} onDone={() => void refetch()} /> : null}
        <div className="p-5">
          <PreAuthHostedTable rows={filtered} max={limit} onApproved={refetch} targets={effectivePreAuthTargets(data?.profile)} />
          {filtered.length > 0 ? (
            <div className="mt-3 flex flex-col items-center gap-2 text-xs text-slate-500">
              <span>
                {t('insurance.preAuthPage.showing', {
                  shown: formatNumber(Math.min(limit, filtered.length)),
                  total: formatNumber(filtered.length),
                })}
              </span>
              {filtered.length > limit ? (
                <button
                  type="button"
                  onClick={() => setLimit((current) => current + PRE_AUTH_PAGE_SIZE)}
                  className="rounded-lg bg-slate-50 px-4 py-2 font-bold text-[#1E3A5F] ring-1 ring-slate-200 hover:bg-slate-100"
                >
                  {t('insurance.preAuthPage.showMore', { remaining: formatNumber(filtered.length - limit) })}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </article>
      {exportOpen && data?.organization ? (
        <PreAuthExportDialog
          organization={data.organization}
          count={lists.all.length}
          onClose={() => setExportOpen(false)}
        />
      ) : null}
      {targetsOpen && data?.organization ? (
        <PreAuthTargetsDialog
          organizationId={data.organization.id}
          profile={data.profile ?? null}
          onClose={() => setTargetsOpen(false)}
          onSaved={() => {
            setTargetsOpen(false);
            void refetch();
          }}
        />
      ) : null}
    </InsuranceShell>
  );
};

/**
 * QA-344: a decided claim showed three greyed-out buttons and hid the decision (date, reason).
 * Same look as the pre-auth decision (QA-334).
 */
const CLAIM_TYPE_KEYS = new Set(['consultation', 'specialist', 'lab', 'imaging', 'procedure', 'outpatient', 'inpatient', 'pharmacy', 'dental', 'emergency']);

/** QA-345: claim type is free text; known types are translated, anything else shows as stored. */
const claimTypeLabel = (value: string | null, t: TFunction) => {
  if (!value) return '—';
  const key = value.trim().toLowerCase();
  return CLAIM_TYPE_KEYS.has(key) ? t(`insurance.claimsPage.type.${key}`) : value;
};

const ClaimDecisionSummary = ({ claim }: { claim: InsuranceClaim }) => {
  const { t, i18n: i18nInstance } = useTranslation();
  const language = i18nInstance.language;
  const approved = claim.status === 'approved';
  const decidedAt = claim.adjudicatedAt && Number.isFinite(Date.parse(claim.adjudicatedAt)) ? claim.adjudicatedAt : null;
  return (
    <div className="space-y-0.5 text-start" data-testid="claim-decision">
      <span
        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
          approved ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'
        }`}
      >
        {approved ? t('insurance.preAuth.decisionApproved') : t('insurance.preAuth.decisionDenied')}
      </span>
      {decidedAt ? (
        <div className="text-[11px] text-slate-500">
          {t('insurance.preAuth.decidedOn', { date: formatClinicDate(decidedAt, language), time: formatClinicTime(decidedAt, language) })}
        </div>
      ) : null}
      {claim.adjudicationNote ? (
        <div className="max-w-[260px] break-words text-[11px] text-slate-600">
          {approved
            ? t('insurance.preAuth.note', { note: claim.adjudicationNote })
            : t('insurance.preAuth.reason', { reason: claim.adjudicationNote })}
        </div>
      ) : null}
    </div>
  );
};

export const InsuranceClaims = () => {
  const { t, i18n } = useTranslation();
  const { data, loading, error, claimTotal, refetch } = useInsurancePageData();
  const claims = useMemo(() => data?.claims ?? [], [data?.claims]);
  const sumOf = (status: InsuranceClaim['status']) =>
    claims.filter((claim) => claim.status === status).reduce((sum, claim) => sum + claim.amountAed, 0);
  const submitted = claims.filter((claim) => claim.status === 'submitted').length;
  const review = claims.filter((claim) => claim.status === 'under_review').length;
  const approved = claims.filter((claim) => claim.status === 'approved').length;
  const denied = claims.filter((claim) => claim.status === 'denied').length;
  const appealed = claims.filter((claim) => claim.status === 'appealed').length;
  // QA-617 (Q5): claims not paid by their payment target.
  const paymentOverdue = claims.filter((claim) => isClaimPaymentOverdue(claim)).length;

  const [search, setSearch] = useState('');
  // QA-346: every claim was drawn at once (thousands since QA-329 loads all rows).
  const [limit, setLimit] = useState(PRE_AUTH_PAGE_SIZE);
  // QA-344: opens on the claims still to decide (submitted, under review, appealed).
  const [statusFilter, setStatusFilter] = useState<'open' | 'all' | 'paymentOverdue' | InsuranceClaim['status']>('open');
  // QA-341: each decision opens a confirmation (with the reason for a denial) instead of acting on one click.
  const [pendingClaim, setPendingClaim] = useState<{ claim: InsuranceClaim; decision: ClaimDecisionKind } | null>(null);
  const [payingClaim, setPayingClaim] = useState<InsuranceClaim | null>(null);
  const filtered = useMemo(() => {
    let rows = claims;
    if (statusFilter === 'open') rows = rows.filter((c) => !isClaimDecided(c.status));
    else if (statusFilter === 'paymentOverdue') {
      rows = rows
        .filter((c) => isClaimPaymentOverdue(c))
        .sort((x, y) => (Date.parse(x.paymentDueAt ?? '') || 0) - (Date.parse(y.paymentDueAt ?? '') || 0));
    }
    else if (statusFilter !== 'all') rows = rows.filter((c) => c.status === statusFilter);
    if (statusFilter === 'approved' || statusFilter === 'denied') {
      rows = rows.slice().sort((x, y) => (Date.parse(y.adjudicatedAt ?? '') || 0) - (Date.parse(x.adjudicatedAt ?? '') || 0));
    }
    // QA-348: also by claim type (stored or translated); leading / trailing spaces ignored.
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter((c) =>
        [c.externalRef, c.patientName, c.providerName, c.claimType, claimTypeLabel(c.claimType, t)].some((value) =>
          (value ?? '').toLowerCase().includes(q),
        ),
      );
    }
    return rows;
  }, [claims, statusFilter, search, t]);

  // QA-347: the same actions in the table and on phone cards.
  const isPhone = useIsPhone();
  const claimActions = (claim: InsuranceClaim) =>
    isClaimDecided(claim.status) ? (
      <>
        <ClaimDecisionSummary claim={claim} />
        {canMarkClaimPaid(claim) ? (
          <button
            type="button"
            data-testid="claim-mark-paid"
            onClick={() => setPayingClaim(claim)}
            className="self-start rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-50"
          >
            {t('insurance.claimPayment.markPaid')}
          </button>
        ) : null}
      </>
    ) : (
      <>
        <button
          type="button"
          onClick={() => setPendingClaim({ claim, decision: 'approve' })}
          disabled={isClaimDecided(claim.status)}
          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('insurance.preAuth.approve')}
        </button>
        <button
          type="button"
          onClick={() => setPendingClaim({ claim, decision: 'review' })}
          disabled={claim.status === 'under_review' || isClaimDecided(claim.status)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('insurance.preAuth.review')}
        </button>
        <button
          type="button"
          onClick={() => setPendingClaim({ claim, decision: 'deny' })}
          disabled={isClaimDecided(claim.status)}
          className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t('insurance.preAuth.deny')}
        </button>
      </>
    );

  const tabs: Array<{ id: typeof statusFilter; label: string; count: number; tone: string }> = [
    { id: 'open', label: t('insurance.claimsPage.tabToDecide'), count: submitted + review + appealed, tone: 'bg-slate-100 text-slate-700' },
    { id: 'submitted', label: t('insurance.claimsPage.tabSubmitted'), count: submitted, tone: 'bg-blue-100 text-blue-700' },
    { id: 'under_review', label: t('insurance.claimsPage.tabUnderReview'), count: review, tone: 'bg-amber-100 text-amber-700' },
    { id: 'appealed', label: t('insurance.claimsPage.tabAppealed'), count: appealed, tone: 'bg-violet-100 text-violet-700' },
    { id: 'approved', label: t('insurance.claimsPage.tabApproved'), count: approved, tone: 'bg-emerald-100 text-emerald-700' },
    { id: 'denied', label: t('insurance.claimsPage.tabDenied'), count: denied, tone: 'bg-rose-100 text-rose-700' },
    { id: 'paymentOverdue', label: t('insurance.claimPayment.tabOverdue'), count: paymentOverdue, tone: 'bg-red-100 text-red-700' },
    { id: 'all', label: t('insurance.claimsPage.tabAll'), count: claims.length, tone: 'bg-slate-100 text-slate-700' },
  ];

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {/* QA-343: "Auto-Approved" with an "auto-rate" from the profile, "claims this period" (all-time), "Awaiting appeal
            window" and "Re-adjudication queue" were made up. Real counts and amounts instead. */}
        <KpiHostedCard
          label={t('insurance.claimsPage.kpiTotal')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatCurrency(claimTotal)}
          caption={t('insurance.claimsPage.totalCaption', { count: claims.length })}
          tone="blue"
        />
        <KpiHostedCard
          label={t('insurance.claimsPage.kpiApproved')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(approved)}
          caption={t('insurance.claimsPage.valueCaption', { amount: formatCurrency(sumOf('approved')) })}
          tone="emerald"
        />
        <KpiHostedCard
          label={t('insurance.claimsPage.kpiPending')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(submitted + review)}
          caption={t('insurance.claimsPage.pendingCaption', { review: formatNumber(review), submitted: formatNumber(submitted) })}
          tone="amber"
        />
        <KpiHostedCard
          label={t('insurance.claimsPage.kpiDenied')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(denied)}
          caption={t('insurance.claimsPage.valueCaption', { amount: formatCurrency(sumOf('denied')) })}
          tone="red"
        />
        <KpiHostedCard
          label={t('insurance.claimsPage.kpiAppealed')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(appealed)}
          caption={t('insurance.claimsPage.appealedCaption')}
          tone="violet"
        />
      </section>
      <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.claimsPage.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('insurance.claimsPage.subtitle')}</p>
            <p className="mt-1 text-xs text-slate-500" data-testid="claim-payment-targets">
              {t('insurance.claimPayment.targetsLine', {
                first: formatNumber(CLAIM_PAYMENT_TARGET_DAYS.first),
                resubmission: formatNumber(CLAIM_PAYMENT_TARGET_DAYS.resubmission),
              })}
            </p>
          </div>
        </div>
        <div className="border-b border-slate-100 px-5 py-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label={t('insurance.claimsPage.searchLabel')}
                value={search}
                maxLength={FORM_FIELD_LIMITS.searchQuery}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(PRE_AUTH_PAGE_SIZE);
                }}
                className="w-full rounded-lg border border-slate-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-blue-400"
                placeholder={t('insurance.claimsPage.searchPlaceholder')}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={statusFilter === tab.id}
                  onClick={() => {
                    setStatusFilter(tab.id);
                    setLimit(PRE_AUTH_PAGE_SIZE);
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold ${statusFilter === tab.id ? 'bg-[#1E3A5F] text-white' : `${tab.tone} hover:opacity-80`}`}
                >
                  {tab.label} <span className="opacity-70">{formatNumber(tab.count)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="p-5">
          {/* QA-347: on a phone the 840 px table needed sideways scrolling; one card per claim instead. */}
          {isPhone ? (
            filtered.length === 0 ? (
              <p className="rounded-xl border border-slate-100 px-3 py-6 text-center text-sm text-slate-500">{t('insurance.claimsPage.empty')}</p>
            ) : (
              <ul className="space-y-3">
                {filtered.slice(0, limit).map((claim) => (
                  <li key={claim.id} data-testid="claim-card" className="rounded-xl border border-slate-100 bg-white p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="break-all font-mono text-xs font-bold text-slate-700" dir="ltr">
                          {claim.externalRef}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-slate-900">{claim.patientName}</div>
                      </div>
                      <StatusPill tone={statusTone(claim.status)}>{t(`insurance.claimsPage.status.${claim.status}`)}</StatusPill>
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      {claim.providerName} · {claimTypeLabel(claim.claimType, t)}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-800">{formatCurrency(claim.amountAed)}</span>
                      <span className="text-xs text-slate-500">
                        {Number.isFinite(Date.parse(claim.submittedAt)) ? formatClinicDate(claim.submittedAt, i18n.language) : '—'}
                      </span>
                    </div>
                    <div className="mt-2">
                      <ClaimPaymentStatus claim={claim} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">{claimActions(claim)}</div>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-100">
              <div className="overflow-x-auto">
                <table className="min-w-[960px] w-full text-sm">
                  <thead className="bg-slate-50 text-start text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
                    <tr>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colRef')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colMember')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colProvider')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colType')}</th>
                      <th className="px-3 py-2.5 text-end">{t('insurance.claimsPage.colAmount')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colStatus')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimsPage.colSubmitted')}</th>
                      <th className="px-3 py-2.5 text-start">{t('insurance.claimPayment.colPayment')}</th>
                      <th className="px-3 py-2.5 text-end">{t('insurance.claimsPage.colActions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {filtered.slice(0, limit).map((claim) => (
                      <tr key={claim.id}>
                        <td className="whitespace-nowrap px-3 py-3 font-mono text-xs font-bold text-slate-700" dir="ltr">
                          {claim.externalRef}
                        </td>
                        <td className="px-3 py-3">
                          <div className="text-sm font-semibold text-slate-900">{claim.patientName}</div>
                          <div className="text-[11px] text-slate-500">
                            {claim.planTier ? <span className={`me-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ring-1 ${planTierTone(claim.planTier)}`}>{claim.planTier}</span> : null}
                            {claim.planName}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-sm text-slate-700">{claim.providerName}</td>
                        <td className="px-3 py-3 text-xs text-slate-500">{claimTypeLabel(claim.claimType, t)}</td>
                        <td className="px-3 py-3 text-end font-mono text-sm font-bold text-slate-800">{formatCurrency(claim.amountAed)}</td>
                        <td className="px-3 py-3">
                          <StatusPill tone={statusTone(claim.status)}>{t(`insurance.claimsPage.status.${claim.status}`)}</StatusPill>
                        </td>
                        {/* QA-345: Dubai date in the UI language (was the browser's time zone). */}
                        <td className="px-3 py-3 text-xs text-slate-500">
                          {Number.isFinite(Date.parse(claim.submittedAt)) ? formatClinicDate(claim.submittedAt, i18n.language) : '—'}
                        </td>
                        <td className="px-3 py-3">
                          <ClaimPaymentStatus claim={claim} />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {claimActions(claim)}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filtered.length === 0 ? (
                      <tr><td colSpan={9} className="px-3 py-6 text-center text-sm text-slate-500">{t('insurance.claimsPage.empty')}</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {filtered.length > 0 ? (
            <div className="mt-3 flex flex-col items-center gap-2 text-xs text-slate-500">
              <span>
                {t('insurance.preAuthPage.showing', {
                  shown: formatNumber(Math.min(limit, filtered.length)),
                  total: formatNumber(filtered.length),
                })}
              </span>
              {filtered.length > limit ? (
                <button
                  type="button"
                  onClick={() => setLimit((current) => current + PRE_AUTH_PAGE_SIZE)}
                  className="rounded-lg bg-slate-50 px-4 py-2 font-bold text-[#1E3A5F] ring-1 ring-slate-200 hover:bg-slate-100"
                >
                  {t('insurance.preAuthPage.showMore', { remaining: formatNumber(filtered.length - limit) })}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </article>
      {pendingClaim ? (
        <ClaimDecisionDialog
          key={`${pendingClaim.claim.id}:${pendingClaim.decision}`}
          claim={pendingClaim.claim}
          decision={pendingClaim.decision}
          onClose={() => setPendingClaim(null)}
          onDone={() => {
            setPendingClaim(null);
            refetch();
          }}
        />
      ) : null}
      {payingClaim ? (
        <MarkClaimPaidDialog
          key={payingClaim.id}
          claim={payingClaim}
          onClose={() => setPayingClaim(null)}
          onSaved={() => {
            setPayingClaim(null);
            refetch();
          }}
        />
      ) : null}
    </InsuranceShell>
  );
};

export const InsuranceMembers = () => {
  const { t } = useTranslation();
  const { data, loading, error, refetch } = useInsurancePageData();
  const members = useMemo(() => data?.members ?? [], [data?.members]);
  const activeCount = members.filter((member) => member.isActive).length;
  const [search, setSearch] = useState('');
  // QA-352: every member was drawn at once (thousands since QA-329 loads all rows).
  const [limit, setLimit] = useState(PRE_AUTH_PAGE_SIZE);
  const [riskFilter, setRiskFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');
  // QA-350: inactive members were listed with no sign of it; the list opens on active members.
  const [activeFilter, setActiveFilter] = useState<'active' | 'inactive' | 'all'>('active');
  // QA-639: members by the tier of their plan. It loads apart, so the list never waits for it.
  const memberTiers = useInsuranceMemberTiers(data?.organization?.id);
  const tierById = memberTiers.data;
  const [tierFilter, setTierFilter] = useState<MemberTierFilterValue>('all');
  const inStatusTab = useMemo(
    () => (activeFilter === 'all' ? members : members.filter((m) => m.isActive === (activeFilter === 'active'))),
    [members, activeFilter]
  );
  const filtered = useMemo(() => {
    let rows = inStatusTab;
    if (tierFilter !== 'all' && tierById) rows = rows.filter((m) => (tierById[m.id] ?? 'none') === tierFilter);
    if (riskFilter !== 'all') rows = rows.filter((m) => m.riskLevel === riskFilter);
    // QA-353: extra spaces (before, after or between words) are ignored.
    const normalize = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    const q = normalize(search);
    if (q) {
      rows = rows.filter((m) => [m.patientName, m.externalMemberId, m.planName].some((value) => normalize(value).includes(q)));
    }
    return rows;
  }, [inStatusTab, tierById, tierFilter, riskFilter, search]);
  const activeTabs: Array<{ id: typeof activeFilter; label: string; count: number }> = [
    { id: 'active', label: t('insurance.membersPage.tabActive'), count: activeCount },
    { id: 'inactive', label: t('insurance.membersPage.tabInactive'), count: members.length - activeCount },
    { id: 'all', label: t('insurance.membersPage.tabAll'), count: members.length },
  ];

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      {/* QA-349: "Active Members" and the Gold / Silver / Basic cards were fixed numbers saved on the payer
          profile (members have no tier). Counted from the member list instead. */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiHostedCard
          label={t('insurance.membersPage.kpiActive')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(activeCount)}
          caption={t('insurance.membersPage.activeCaption')}
          tone="blue"
        />
        <KpiHostedCard
          label={t('insurance.membersPage.kpiInactive')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(members.length - activeCount)}
          caption={t('insurance.membersPage.inactiveCaption')}
          tone="slate"
        />
        <KpiHostedCard
          label={t('insurance.membersPage.kpiTotal')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(members.length)}
          caption={t('insurance.membersPage.totalCaption')}
          tone="violet"
        />
      </section>
      <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.membersPage.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('insurance.membersPage.subtitle')}</p>
          </div>
        </div>
        <div className="border-b border-slate-100 px-5 py-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                aria-label={t('insurance.membersPage.searchLabel')}
                value={search}
                maxLength={FORM_FIELD_LIMITS.searchQuery}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(PRE_AUTH_PAGE_SIZE);
                }}
                className="w-full rounded-lg border border-slate-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-blue-400"
                placeholder={t('insurance.membersPage.searchPlaceholder')}
              />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insurance.membersPage.statusFilterLabel')}>
              {activeTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={activeFilter === tab.id}
                  onClick={() => {
                    setActiveFilter(tab.id);
                    setLimit(PRE_AUTH_PAGE_SIZE);
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold ${activeFilter === tab.id ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {tab.label} <span className="opacity-70">{formatNumber(tab.count)}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insurance.membersPage.riskFilterLabel')}>
              {(['all', 'high', 'medium', 'low'] as const).map((tone) => (
                <button
                  key={tone}
                  type="button"
                  aria-pressed={riskFilter === tone}
                  onClick={() => {
                    setRiskFilter(tone);
                    setLimit(PRE_AUTH_PAGE_SIZE);
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold ${riskFilter === tone ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  {tone === 'all' ? t('insurance.membersPage.riskAny') : t(`insurance.membersPage.risk.${tone}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 empty:hidden">
            <MemberTierFilter
              members={inStatusTab}
              tiers={tierById}
              loading={loading || memberTiers.loading}
              error={memberTiers.error}
              onRetry={memberTiers.refetch}
              value={tierFilter}
              onChange={(value) => {
                setTierFilter(value);
                setLimit(PRE_AUTH_PAGE_SIZE);
              }}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 p-5 xl:grid-cols-2">
          {filtered.slice(0, limit).map((member) => (
            <div key={member.id} className={`rounded-xl border border-slate-100 p-4 ${member.isActive ? 'bg-slate-50' : 'bg-white opacity-75'}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-900">{member.patientName}</div>
                  <div className="text-xs text-slate-500">
                    <span className="font-mono" dir="ltr">{member.externalMemberId}</span> · {member.planName}
                    <MemberTierBadge tier={tierById?.[member.id]} />
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <span
                    data-testid="member-active"
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${
                      member.isActive ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {member.isActive ? t('insurance.membersPage.badgeActive') : t('insurance.membersPage.badgeInactive')}
                  </span>
                  <StatusPill tone={statusTone(member.riskLevel)}>
                    {t(`insurance.membersPage.risk.${member.riskLevel}`, { defaultValue: member.riskLevel })}
                  </StatusPill>
                </div>
              </div>
              <div className="mt-3 h-2 rounded-full bg-white">
                <div className={`h-2 rounded-full ${member.utilizationPercent >= 75 ? 'bg-red-500' : member.utilizationPercent >= 50 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, member.utilizationPercent)}%` }} />
              </div>
              <div className="mt-2 flex justify-between text-xs text-slate-500">
                <span className="font-mono">{t('insurance.membersPage.utilization', { percent: formatNumber(member.utilizationPercent) })}</span>
                {/* QA-351: the stored claim count, not this year's claims ("YTD" was wrong). */}
                <span>{t('insurance.membersPage.claimCount', { count: member.claimCount })}</span>
              </div>
            </div>
          ))}
          {filtered.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{t('insurance.membersPage.empty')}</div>
          ) : null}
        </div>
        {filtered.length > 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 pb-5 text-xs text-slate-500">
            <span>
              {t('insurance.preAuthPage.showing', {
                shown: formatNumber(Math.min(limit, filtered.length)),
                total: formatNumber(filtered.length),
              })}
            </span>
            {filtered.length > limit ? (
              <button
                type="button"
                onClick={() => setLimit((current) => current + PRE_AUTH_PAGE_SIZE)}
                className="rounded-lg bg-slate-50 px-4 py-2 font-bold text-[#1E3A5F] ring-1 ring-slate-200 hover:bg-slate-100"
              >
                {t('insurance.preAuthPage.showMore', { remaining: formatNumber(filtered.length - limit) })}
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
    </InsuranceShell>
  );
};

export const InsuranceFraudDetection = () => {
  const { t } = useTranslation();
  const { data, loading, error, openFraud, refetch } = useInsurancePageData();
  const alerts = data?.fraudAlerts ?? [];
  const high = alerts.filter((a) => a.severity === 'high' && a.status !== 'resolved').length;
  const medium = alerts.filter((a) => a.severity === 'medium' && a.status !== 'resolved').length;
  const low = alerts.filter((a) => a.severity === 'low' && a.status !== 'resolved').length;
  const exposure = openFraud.reduce((sum, a) => sum + a.exposureAmountAed, 0);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  // QA-356: resolved alerts were mixed in with open ones; the page opens on the alerts still to act on.
  const [statusTab, setStatusTab] = useState<'toAct' | 'resolved' | 'all'>('toAct');
  const resolvedCount = alerts.filter((a) => a.status === 'resolved').length;
  const statusTabs: Array<{ id: typeof statusTab; label: string; count: number }> = [
    { id: 'toAct', label: t('insurance.fraudPage.tabToAct'), count: alerts.length - resolvedCount },
    { id: 'resolved', label: t('insurance.fraudPage.tabResolved'), count: resolvedCount },
    { id: 'all', label: t('insurance.fraudPage.tabAll'), count: alerts.length },
  ];
  // QA-358: search (reference, subject or reason; extra spaces ignored) and 50 alerts at a time.
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PRE_AUTH_PAGE_SIZE);
  const normalize = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const query = normalize(search);
  const byStatus = (
    statusTab === 'toAct'
      ? alerts.filter((a) => a.status !== 'resolved')
      : statusTab === 'resolved'
        ? alerts.filter((a) => a.status === 'resolved')
        : alerts
  ).filter((a) => !query || [a.externalRef, a.subjectName, a.reason].some((value) => normalize(value).includes(query)));
  const filtered = severityFilter === 'all' ? byStatus : byStatus.filter((a) => a.severity === severityFilter);

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiHostedCard
          label={t('insurance.fraudPage.kpiHigh')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(high)}
          caption={t('insurance.fraudPage.highCaption')}
          tone="red"
        />
        <KpiHostedCard
          label={t('insurance.fraudPage.kpiMedium')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(medium)}
          caption={t('insurance.fraudPage.mediumCaption')}
          tone="amber"
        />
        <KpiHostedCard
          label={t('insurance.fraudPage.kpiLow')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(low)}
          caption={t('insurance.fraudPage.lowCaption')}
          tone="blue"
        />
        <KpiHostedCard
          label={t('insurance.fraudPage.kpiExposure')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatCurrency(exposure)}
          caption={t('insurance.fraudPage.exposureCaption')}
          tone="violet"
        />
      </section>
      <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.fraudPage.title')}</h2>
            {/* QA-357: said "AI flagged providers and claim patterns · N total alerts" (no AI here; the count included resolved alerts). */}
            <p className="mt-0.5 text-xs text-slate-400">{t('insurance.fraudPage.subtitle', { count: alerts.length - resolvedCount })}</p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insurance.fraudPage.statusFilterLabel')}>
            {statusTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={statusTab === tab.id}
                onClick={() => {
                  setStatusTab(tab.id);
                  setLimit(PRE_AUTH_PAGE_SIZE);
                }}
                className={`rounded-full px-3 py-1 text-[11px] font-bold ${statusTab === tab.id ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {tab.label} <span className="opacity-70">{formatNumber(tab.count)}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insurance.fraudPage.severityFilterLabel')}>
            {(['all', 'high', 'medium', 'low'] as const).map((tone) => (
              <button
                key={tone}
                type="button"
                aria-pressed={severityFilter === tone}
                onClick={() => {
                  setSeverityFilter(tone);
                  setLimit(PRE_AUTH_PAGE_SIZE);
                }}
                className={`rounded-full px-3 py-1 text-[11px] font-bold ${severityFilter === tone ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {tone === 'all' ? t('insurance.fraudPage.severityAny') : t(`insurance.fraudPage.severity.${tone}`)}{' '}
                {/* QA-357: counts follow the selected status tab. */}
                <span className="opacity-70">
                  {formatNumber(tone === 'all' ? byStatus.length : byStatus.filter((a) => a.severity === tone).length)}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="border-b border-slate-100 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              aria-label={t('insurance.fraudPage.searchLabel')}
              value={search}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(PRE_AUTH_PAGE_SIZE);
              }}
              className="w-full rounded-lg border border-slate-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-blue-400"
              placeholder={t('insurance.fraudPage.searchPlaceholder')}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-2">
          {filtered.slice(0, limit).map((alert) => (
            <FraudAlertCard key={alert.id} alert={alert} onChanged={refetch} />
          ))}
          {filtered.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{t('insurance.fraudPage.empty')}</div>
          ) : null}
        </div>
        {filtered.length > 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 pb-5 text-xs text-slate-500">
            <span>
              {t('insurance.preAuthPage.showing', {
                shown: formatNumber(Math.min(limit, filtered.length)),
                total: formatNumber(filtered.length),
              })}
            </span>
            {filtered.length > limit ? (
              <button
                type="button"
                onClick={() => setLimit((current) => current + PRE_AUTH_PAGE_SIZE)}
                className="rounded-lg bg-slate-50 px-4 py-2 font-bold text-[#1E3A5F] ring-1 ring-slate-200 hover:bg-slate-100"
              >
                {t('insurance.preAuthPage.showMore', { remaining: formatNumber(filtered.length - limit) })}
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
    </InsuranceShell>
  );
};

/** Bar width on a real 0–100% scale (a loss ratio can pass 100%; the number still shows the real value). */
const percentBarWidth = (value: number) => `${Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0))}%`;

export const InsuranceRiskAnalytics = () => {
  const { t, i18n: i18nInstance } = useTranslation();
  const { data, loading, error, refetch } = useInsurancePageData();
  const segments = data?.riskSegments ?? [];
  // QA-362: a plain average of the stored segment figures (it was shown as a "forecast"); "—" with no segments (was 0%).
  const averageLossRatio = segments.length
    ? Math.round(segments.reduce((sum, item) => sum + item.lossRatioPercent, 0) / segments.length)
    : null;
  const lastUpdated = segments
    .map((segment) => segment.updatedAt)
    .filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value as string)))
    .sort()
    .pop();
  // QA-604 (B-I03): only amounts a reviewer recorded when resolving an alert (never the amount at risk).
  const savings = useMemo(() => {
    const recorded = (data?.fraudAlerts ?? []).filter(
      (alert) => alert.status === 'resolved' && typeof alert.savingsAmountAed === 'number' && Number.isFinite(alert.savingsAmountAed)
    );
    return {
      count: recorded.length,
      total: Math.round(recorded.reduce((sum, alert) => sum + (alert.savingsAmountAed ?? 0), 0) * 100) / 100,
    };
  }, [data?.fraudAlerts]);

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <SectionCard title={t('insurance.riskPage.title')} subtitle={t('insurance.riskPage.subtitle')}>
          <div className="space-y-4">
            {lastUpdated ? (
              <p className="text-[11px] text-slate-500">
                {t('insurance.riskPage.updatedOn', { date: formatClinicDate(lastUpdated, i18nInstance.language) })}
              </p>
            ) : null}
            {!loading && segments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">{t('insurance.riskPage.empty')}</div>
            ) : null}
            {segments.map((segment) => (
              // QA-361: the bar was labelled "% utilization" but drew the loss ratio, stretched so the top segment filled it.
              // Now both figures, each with its own bar on a real 0–100% scale.
              <div key={segment.id} data-testid="risk-segment">
                <div className="mb-1 text-xs font-semibold text-slate-600">{segment.segmentName}</div>
                <div className="space-y-1.5">
                  {[
                    { id: 'utilization', value: segment.utilizationPercent, label: t('insurance.riskPage.utilization', { percent: formatNumber(segment.utilizationPercent) }), bar: 'bg-[#1E3A5F]' },
                    { id: 'lossRatio', value: segment.lossRatioPercent, label: t('insurance.riskPage.lossRatio', { percent: formatNumber(segment.lossRatioPercent) }), bar: 'bg-amber-500' },
                  ].map((figure) => (
                    <div key={figure.id} className="flex items-center gap-2">
                      <span className="w-28 shrink-0 font-mono text-[11px] text-slate-500">{figure.label}</span>
                      <div className="h-2.5 flex-1 rounded-full bg-slate-100" aria-hidden="true">
                        <div data-testid={`risk-bar-${figure.id}`} className={`h-2.5 rounded-full ${figure.bar}`} style={{ width: percentBarWidth(figure.value) }} />
                      </div>
                    </div>
                  ))}
                </div>
                {segment.forecastNote ? (
                  <div className="mt-1 text-[11px] text-slate-500">{t('insurance.riskPage.note', { note: segment.forecastNote })}</div>
                ) : null}
              </div>
            ))}
          </div>
        </SectionCard>
        <SectionCard title={t('insurance.riskPage.lossTitle')} subtitle={t('insurance.riskPage.lossSubtitle', { count: segments.length })}>
          <div className="grid grid-cols-2 gap-3">
            <KpiCard
              label={t('insurance.riskPage.avgLabel')}
              value={averageLossRatio == null ? '—' : t('insurance.riskPage.avgValue', { percent: formatNumber(averageLossRatio) })}
              helper={t('insurance.riskPage.avgHelper')}
              tone="amber"
            />
            {/* QA-360: "Savings found" added up the amount at risk of every fraud alert (resolved ones too) and called it
                savings, so it was removed. QA-604 (B-I03): it is back, adding up only the amounts recovered or prevented
                that reviewers recorded when resolving alerts. */}
            <div data-testid="risk-savings">
              <KpiCard
                label={t('insurance.riskPage.savingsLabel')}
                value={savings.count > 0 ? formatCurrency(savings.total) : '—'}
                helper={
                  savings.count > 0
                    ? t('insurance.riskPage.savingsHelper', { count: savings.count })
                    : t('insurance.riskPage.savingsNone')
                }
                tone="emerald"
              />
            </div>
          </div>
        </SectionCard>
      </section>
    </InsuranceShell>
  );
};

export const InsuranceNetworkProviders = () => {
  const { t, i18n: i18nInstance } = useTranslation();
  const { data, loading, error, refetch } = useInsurancePageData();
  const providers = data?.networkProviders ?? [];
  const totalClaims = providers.reduce((sum, p) => sum + p.claimsCount, 0);
  // QA-364: weighted by claims (a provider with 3 claims counted as much as one with 3,000); "—" with no claims.
  const avgApproval =
    totalClaims > 0 ? Math.round(providers.reduce((sum, p) => sum + p.approvalRatePercent * p.claimsCount, 0) / totalClaims) : null;
  const lastUpdated = providers
    .map((provider) => provider.updatedAt)
    .filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value as string)))
    .sort()
    .pop();
  const flaggedFraud = providers.filter((p) => p.fraudScore === 'high' || p.fraudScore === 'medium').length;
  const [search, setSearch] = useState('');
  // QA-366: extra spaces are ignored, and providers are drawn 50 at a time.
  const [limit, setLimit] = useState(PRE_AUTH_PAGE_SIZE);
  const normalize = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const query = normalize(search);
  const filtered = providers.filter((p) => !query || [p.providerName, p.specialty].some((value) => normalize(value).includes(query)));

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {/* QA-364: the captions said "Contracted facilities", "This month" and "Fraud / denial outliers" — none of which the data holds. */}
        <KpiHostedCard
          label={t('insurance.networkPage.kpiProviders')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(providers.length)}
          caption={t('insurance.networkPage.providersCaption')}
          tone="blue"
        />
        <KpiHostedCard
          label={t('insurance.networkPage.kpiClaims')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(totalClaims)}
          caption={t('insurance.networkPage.claimsCaption')}
          tone="emerald"
        />
        <KpiHostedCard
          label={t('insurance.networkPage.kpiApproval')}
          value={
            loading
              ? t('insurance.dashboard.loadingValue')
              : avgApproval == null
                ? '—'
                : t('insurance.providers.percent', { value: avgApproval })
          }
          caption={t('insurance.networkPage.approvalCaption')}
          tone="violet"
        />
        <KpiHostedCard
          label={t('insurance.networkPage.kpiFlagged')}
          value={loading ? t('insurance.dashboard.loadingValue') : formatNumber(flaggedFraud)}
          caption={t('insurance.networkPage.flaggedCaption')}
          tone="red"
        />
      </section>
      <article className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">{t('insurance.networkPage.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t('insurance.networkPage.subtitle')}</p>
            {lastUpdated ? (
              <p className="mt-0.5 text-[11px] text-slate-500">
                {t('insurance.networkPage.updatedOn', { date: formatClinicDate(lastUpdated, i18nInstance.language) })}
              </p>
            ) : null}
          </div>
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              aria-label={t('insurance.networkPage.searchLabel')}
              value={search}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(PRE_AUTH_PAGE_SIZE);
              }}
              className="w-full rounded-lg border border-slate-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-blue-400"
              placeholder={t('insurance.networkPage.searchPlaceholder')}
            />
          </div>
        </div>
        <div className="p-5">
          <NetworkProvidersTable
            rows={filtered.slice(0, limit)}
            emptyText={loading ? undefined : providers.length === 0 ? t('insurance.providers.empty') : t('insurance.providers.noMatch')}
          />
        </div>
        {filtered.length > 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 pb-5 text-xs text-slate-500">
            <span>
              {t('insurance.preAuthPage.showing', {
                shown: formatNumber(Math.min(limit, filtered.length)),
                total: formatNumber(filtered.length),
              })}
            </span>
            {filtered.length > limit ? (
              <button
                type="button"
                onClick={() => setLimit((current) => current + PRE_AUTH_PAGE_SIZE)}
                className="rounded-lg bg-slate-50 px-4 py-2 font-bold text-[#1E3A5F] ring-1 ring-slate-200 hover:bg-slate-100"
              >
                {t('insurance.preAuthPage.showMore', { remaining: formatNumber(filtered.length - limit) })}
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
    </InsuranceShell>
  );
};

/** QA-605: reports created in the portal are named in the page language; older runs keep their stored name. */
const reportRunTitle = (run: InsuranceReportRun, t: TFunction) =>
  run.reportKind ? t(`insurance.reportFiles.kind.${run.reportKind}`) : run.reportName;

/** QA-605 (B-I04): downloads a report created in the portal (read through the audited database function). */
const ReportDownloadButton = ({ run, organization }: { run: InsuranceReportRun; organization: { name: string; slug?: string | null } }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = reportRunTitle(run, t);
  const handleDownload = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await downloadInsuranceReport(run.id, organization, t);
    } catch (caught) {
      console.error('[insurance] report download failed:', caught);
      setError(t(insuranceReportErrorKey(caught)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void handleDownload()}
        disabled={busy}
        aria-label={t('insurance.reportFiles.downloadLabel', { name: label, period: run.periodLabel })}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#16304f] disabled:opacity-60"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        {busy ? t('insurance.reportFiles.downloading') : t('insurance.reportFiles.download')}
      </button>
      {error ? (
        <p role="alert" className="text-[11px] font-semibold text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
};

export const InsuranceReports = () => {
  const { t, i18n: i18nInstance } = useTranslation();
  const { data, loading, error, claimTotal, openFraud, refetch } = useInsurancePageData();
  const reports = data?.reportRuns ?? [];
  const organization = data?.organization ?? null;
  const [createOpen, setCreateOpen] = useState(false);
  const fraudExposure = openFraud.reduce((sum, alert) => sum + alert.exposureAmountAed, 0);
  const ready = reports.filter((r) => r.status === 'ready').length;
  const running = reports.filter((r) => r.status === 'running').length;
  const failed = reports.filter((r) => r.status === 'failed').length;

  // QA-371: categories are ids (headings translated); still guessed from the report name (see PR notes).
  const grouped: Record<string, typeof reports> = {};
  reports.forEach((r) => {
    const lower = r.reportName.toLowerCase();
    let cat = 'operational';
    // QA-605: reports created in the portal have a known category.
    if (r.reportKind === 'claims_summary') cat = 'financial';
    else if (r.reportKind === 'pre_auth_summary') cat = 'operational';
    else if (lower.includes('dha') || lower.includes('regulator') || lower.includes('compliance')) cat = 'regulatory';
    else if (lower.includes('finance') || lower.includes('claim') || lower.includes('budget')) cat = 'financial';
    else if (lower.includes('utiliz') || lower.includes('member') || lower.includes('cohort')) cat = 'utilization';
    else if (lower.includes('fraud') || lower.includes('risk')) cat = 'riskFraud';
    grouped[cat] = grouped[cat] ?? [];
    grouped[cat].push(r);
  });
  const loadingValue = t('insurance.dashboard.loadingValue');

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiHostedCard
          label={t('insurance.reportsPage.kpiTotal')}
          value={loading ? loadingValue : formatNumber(reports.length)}
          caption={t('insurance.reportsPage.totalCaption')}
          tone="blue"
        />
        {/* QA-371: "Ready to Download" — no file can be downloaded yet (QA-368). */}
        <KpiHostedCard
          label={t('insurance.reportsPage.kpiReady')}
          value={loading ? loadingValue : formatNumber(ready)}
          caption={t('insurance.reportsPage.readyCaption', { running, failed })}
          tone="emerald"
        />
        {/* QA-369: said "Current period" (it is every claim, any date) and "Open investigations" (open alerts are included too). */}
        <KpiHostedCard
          label={t('insurance.reportsPage.kpiClaimsValue')}
          value={loading ? loadingValue : formatCurrency(claimTotal)}
          caption={t('insurance.reportsPage.claimsValueCaption')}
          tone="violet"
        />
        <KpiHostedCard
          label={t('insurance.reportsPage.kpiExposure')}
          value={loading ? loadingValue : formatCurrency(fraudExposure)}
          caption={t('insurance.reportsPage.exposureCaption')}
          tone="red"
        />
      </section>
      {/* QA-605 (B-I04): create a totals-only report (claims or pre-authorizations) from this insurer's own records. */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
        <p className="text-xs text-slate-500">{t('insurance.reportFiles.intro')}</p>
        <button
          type="button"
          data-testid="create-report-button"
          onClick={() => setCreateOpen(true)}
          disabled={!organization}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#16304f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          {t('insurance.reportFiles.createButton')}
        </button>
      </div>
      <div className="space-y-5">
        {Object.entries(grouped).map(([category, items]) => (
          <article key={category} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-slate-900">{t(`insurance.reportsPage.category.${category}`)}</h2>
                <p className="mt-0.5 text-xs text-slate-400">{t('insurance.reportsPage.categoryCount', { count: items.length })}</p>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {items.map((report) => (
                <div key={report.id} className="flex items-center justify-between gap-4 px-5 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{reportRunTitle(report, t)}</div>
                    {/* QA-370: when the run last changed, and the status in the page language. */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                      <StatusPill tone={statusTone(report.status)}>
                        {t(`insurance.reportsPage.status.${report.status}`, { defaultValue: report.status })}
                      </StatusPill>
                      <span>{report.periodLabel}</span>
                      {report.updatedAt && Number.isFinite(Date.parse(report.updatedAt)) ? (
                        <span>
                          {t('insurance.reportsPage.updatedOn', {
                            date: formatClinicDate(report.updatedAt, i18nInstance.language),
                          })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {/* QA-368: "Download" made a text file in the browser with only the name, status and period, labelled
                      "Generated by CeenAiX insurance portal" — not the report. QA-605: reports created in the portal have a
                      real file (read through the audited database function); older runs still have none. */}
                  <div className="flex gap-2">
                    {report.reportKind && report.status === 'ready' && organization ? (
                      <ReportDownloadButton run={report} organization={organization} />
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-500 disabled:cursor-not-allowed"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" /> {t('insurance.reportsPage.fileNotAvailable')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </article>
        ))}
        {reports.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            {t('insurance.reportsPage.empty')}
          </div>
        ) : null}
      </div>
      {createOpen && organization ? (
        <CreateReportDialog
          organizationId={organization.id}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            void refetch();
          }}
        />
      ) : null}
    </InsuranceShell>
  );
};

// QA-372: the switches saved an on/off value that nothing in the app or the database reads ("AI fraud detection",
// "Auto-export DHA ledger", alert options). Shown read-only until each option has real behaviour behind it.
export const InsuranceSettings = () => {
  const { t } = useTranslation();
  const { data, error, refetch } = useInsurancePageData();
  const settings = data?.settings ?? [];
  const profile = data?.profile;
  const settingsTargets = effectivePreAuthTargets(profile);

  const grouped: Record<string, typeof settings> = {};
  settings.forEach((s) => {
    const k = s.settingKey.toLowerCase();
    // QA-373: category ids (headings translated); still guessed from the setting key.
    let cat = 'general';
    if (k.includes('ai') || k.includes('auto')) cat = 'aiAutomation';
    else if (k.includes('alert') || k.includes('notif')) cat = 'alerts';
    else if (k.includes('compliance') || k.includes('dha') || k.includes('audit')) cat = 'compliance';
    else if (k.includes('fraud') || k.includes('risk')) cat = 'fraudRisk';
    grouped[cat] = grouped[cat] ?? [];
    grouped[cat].push(s);
  });

  return (
    <InsuranceShell data={data} loadError={error ?? null} onRetry={() => void refetch()}>
      {profile ? (
        <article className="rounded-2xl border border-slate-200 bg-gradient-to-r from-violet-50 to-fuchsia-50 p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-slate-900">{profile.displayName}</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {profile.regulatorName}
                {profile.arabicName ? <span className="ms-2 text-slate-400">· {profile.arabicName}</span> : null}
              </p>
              <p className="mt-2 text-xs text-slate-600">
                {t('insurance.settingsPage.officer')}: <span className="font-semibold">{profile.officerName}</span> · {profile.officerTitle}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3 text-xs ring-1 ring-violet-100">
              <div className="font-bold text-slate-700">{t('insurance.settingsPage.slaTitle')}</div>
              <div className="text-[10px] text-slate-400">{t('insurance.settingsPage.slaSource')}</div>
              {/* QA-616 (Q5): the pre-authorization response targets by request type. */}
              {(['outpatient', 'inpatient', 'emergency'] as const).map((key) => (
                <div key={key} className="mt-1 text-slate-500" data-testid={`settings-target-${key}`}>
                  {t(`insurance.preAuthTargets.label.${key}`)}:{' '}
                  <span className="font-bold">
                    {key === 'emergency'
                      ? t('insurance.preAuthTargets.immediately')
                      : targetDurationLabel(t, settingsTargets[key], i18n.language)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </article>
      ) : null}
      <div className="space-y-5">
        {data?.organization?.id ? <ContactDetailsCard organizationId={data.organization.id} /> : null}
        {Object.entries(grouped).map(([category, items]) => (
          <article key={category} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-5 py-4">
              <h3 className="text-[15px] font-bold text-slate-900">{t(`insurance.settingsPage.category.${category}`)}</h3>
              <p className="mt-0.5 text-xs text-slate-400">{t('insurance.settingsPage.optionCount', { count: items.length })}</p>
            </div>
            <div className="divide-y divide-slate-100">
              {items.map((setting) => (
                <div key={setting.id} className="flex items-center justify-between gap-4 px-5 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{setting.title}</div>
                    <div className="text-xs text-slate-500">{setting.description}</div>
                    <div className="mt-0.5 text-[11px] font-semibold text-amber-700">{t('insurance.settingsPage.notActive')}</div>
                  </div>
                  <span
                    data-testid="setting-state"
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${
                      setting.enabled ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {setting.enabled ? t('insurance.settingsPage.on') : t('insurance.settingsPage.off')}
                  </span>
                </div>
              ))}
            </div>
          </article>
        ))}
        {settings.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            {t('insurance.settingsPage.empty')}
          </div>
        ) : null}
      </div>
    </InsuranceShell>
  );
};
