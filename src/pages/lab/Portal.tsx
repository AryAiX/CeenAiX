import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  Bell,
  ChevronLeft,
  ClipboardCheck,
  ClipboardList,
  Download,
  FileText,
  FlaskConical,
  Gauge,
  LogOut,
  MessageSquare,
  Microscope,
  ScanLine,
  Search,
  Settings as SettingsIcon,
  Upload,
  UserRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useIsPhone } from '../../hooks/use-is-phone';
import { LabScanButton } from './LabScanButton';
import { useAuth } from '../../lib/auth-context';
import { clinicTodayKey, formatClinicTime } from '../../lib/clinic-booking-time';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone, formatLocaleDigits, formatRelativeTime } from '../../lib/i18n-ui';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { EquipmentUptimeLine } from './EquipmentUptime';
import { useLabEquipmentUptime, type LabEquipmentUptime } from './equipment-uptime';
import { useLabOpsActions, useLabOpsPortal, useLabUnreadNotifications } from '../../hooks';
import type {
  LabPortalCriticalValue,
  LabPortalData,
  LabPortalImagingStudy,
  LabPortalMaintenanceLog,
  LabPortalNabidhEvent,
  LabPortalQcRun,
  LabPortalSample,
  LabResultFlag,
  LabPortalEquipment,
  LabPriority,
  LabDepartment,
  EquipmentStatus,
  NabidhStatus,
} from '../../hooks';
import { CriticalNotifyDialog } from './CriticalNotifyDialog';
import { MaintenanceDialog, MarkOnlineDialog } from './EquipmentDialogs';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { OpsSignOutDialog } from '../../components/OpsSignOutDialog';
import { LabBookingSettingsCard } from './LabBookingSettings';
import { licenceStatus, type LicenceStatus } from './licence-status';
import { analyticsFigures, type AnalyticsPeriod, type AnalyticsScope } from './analytics-figures';
import {
  CRITICAL_NOTIFY_TARGET_MINUTES,
  nabidhDepartment,
  summarizeCriticalTiming,
  dashboardDayFigures,
  summarizeNabidh,
  turnaroundToday,
} from './dashboard-figures';
import { CollectConfirmDialog } from './CollectConfirmDialog';
import { canRejectLabOrder, pendingCriticalItemIds, releaseBlock } from './queue-release';
import { formatLabAgeGender, formatLabDayMonth, formatLabTat, formatLabTime } from './lab-format';
import { SAMPLE_STAGES, sampleStage, sampleStageBadge, type SampleStage } from './sample-stage';
import { ReleaseConfirmDialog } from './ReleaseConfirmDialog';
import { autoResultFlag, initialFlagChoice, RESULT_FLAG_CHOICES, resultFlagTone } from './result-flag';
import { CorrectResultDialog, ResultCorrectionNote } from './ResultCorrection';
import { isLabSupervisorRole } from './result-corrections';
import { printTubeLabel } from './print-tube-label';
import { labActionErrorMessage } from './lab-errors';
import { QcLogDialog } from './QcLogDialog';
import { QC_RESULT_LABEL } from './qc-log';
import { QcReviewDialog } from './QcReviewDialog';
import { ReportSignDialog } from './ReportSignDialog';
import { RejectImagingDialog, RejectOrderDialog } from './RejectOrderDialog';
import { ViewerLinkCard } from './ViewerLinkCard';
import { LabNotificationsPanel } from './LabNotifications';
import { ContactDoctorDialog } from './ContactDoctorDialog';
import { LabQueueExportDialog } from './LabQueueExportDialog';
import { exportAnalyticsFigures } from './analytics-export';
import { ResultInstrumentPicker } from './ResultInstrumentPicker';
import { HandoffReportDialog } from './HandoffReportDialog';
import { buildHandoffReport, type HandoffReport } from './handoff-report';
import { resultInstrumentOptions } from './result-instrument';
import { DEPARTMENT_ALL, DEPARTMENT_NONE, departmentLabel, queueDepartments, sampleMatchesDepartment } from './queue-export';
import { MessagesWorkspace } from '../../components/MessagesWorkspace';

// ============================================================================
// Types
// ============================================================================

type LabPage =
  | 'dashboard'
  | 'queue'
  | 'orders'
  | 'results'
  | 'qc'
  | 'imaging-queue'
  | 'imaging-orders'
  | 'imaging-reports'
  | 'imaging-equipment'
  | 'equipment'
  | 'nabidh'
  | 'analytics'
  | 'profile'
  | 'settings'
  | 'notifications'
  | 'messages';

interface LabNavItem {
  page: LabPage;
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: number | string;
  badgeTone?: 'blue' | 'amber' | 'red' | 'violet';
}

interface LabNavSection {
  label: string;
  items: LabNavItem[];
}

interface LabPageContext {
  data: LabPortalData | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  actions: ReturnType<typeof useLabOpsActions>;
}

// ============================================================================
// Status maps and helpers
// ============================================================================

const priorityClass: Record<LabPriority, string> = {
  STAT: 'bg-red-100 text-red-700 ring-red-200',
  Urgent: 'bg-amber-100 text-amber-700 ring-amber-200',
  Routine: 'bg-slate-100 text-slate-600 ring-slate-200',
};

const equipmentStatusBadge: Record<EquipmentStatus, string> = {
  online: 'bg-emerald-100 text-emerald-700',
  maintenance: 'bg-amber-100 text-amber-800',
  warning: 'bg-orange-100 text-orange-700',
  offline: 'bg-rose-100 text-rose-700',
};

const nabidhBadge: Record<NabidhStatus, string> = {
  pending: 'bg-amber-100 text-amber-700',
  submitted: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-rose-100 text-rose-700',
};

const formatNumber = (value: number | null | undefined) =>
  typeof value === 'number' ? value.toLocaleString() : '0';

const initialsFromName = (name: string | null | undefined) => {
  if (!name) return 'U';
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  return parts.slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('');
};

// ============================================================================
// Reusable shell pieces
// ============================================================================

// QA-462: page titles and the area line are translated (lab.frame.titles / lab.frame.area).
const routeArea: Record<LabPage, 'portal' | 'laboratory' | 'radiology'> = {
  dashboard: 'portal',
  queue: 'laboratory',
  orders: 'laboratory',
  results: 'laboratory',
  qc: 'laboratory',
  'imaging-queue': 'radiology',
  'imaging-orders': 'radiology',
  'imaging-reports': 'radiology',
  'imaging-equipment': 'radiology',
  equipment: 'laboratory',
  nabidh: 'portal',
  analytics: 'portal',
  profile: 'portal',
  settings: 'portal',
  notifications: 'portal',
  messages: 'portal',
};

const buildNavSections = (data: LabPortalData | null, t: TFunction, unreadNotifications = 0): LabNavSection[] => [
  {
    label: t('lab.frame.sections.overview'),
    items: [
      {
        page: 'dashboard',
        href: '/lab/dashboard',
        label: t('lab.frame.nav.dashboard'),
        icon: Activity,
        badge: data?.metrics.criticalUnnotified || undefined,
        badgeTone: 'red',
      },
      // QA-466: the lab team's notifications (QA-465 writes them).
      {
        page: 'notifications',
        href: '/lab/notifications',
        label: t('lab.frame.nav.notifications'),
        icon: Bell,
        badge: unreadNotifications ? (unreadNotifications > 99 ? '99+' : unreadNotifications) : undefined,
        badgeTone: 'blue',
      },
      // QA-606 (B-L02): conversations with ordering doctors (started from a lab order).
      { page: 'messages', href: '/lab/messages', label: t('lab.frame.nav.messages'), icon: MessageSquare },
    ],
  },
  {
    label: t('lab.frame.sections.laboratory'),
    items: [
      { page: 'queue', href: '/lab/queue', label: t('lab.frame.nav.queue'), icon: FlaskConical, badge: data?.metrics.labQueue || undefined, badgeTone: 'blue' },
      { page: 'orders', href: '/lab/orders', label: t('lab.frame.nav.orders'), icon: ClipboardList, badge: data?.metrics.labOrders || undefined, badgeTone: 'blue' },
      { page: 'results', href: '/lab/results', label: t('lab.frame.nav.results'), icon: ClipboardCheck, badge: data?.metrics.labResults || undefined, badgeTone: 'amber' },
      { page: 'qc', href: '/lab/qc', label: t('lab.frame.nav.qc'), icon: Microscope, badge: data?.metrics.qualityWarnings ? '⚠' : undefined, badgeTone: 'amber' },
    ],
  },
  {
    label: t('lab.frame.sections.radiology'),
    items: [
      { page: 'imaging-queue', href: '/lab/imaging/queue', label: t('lab.frame.nav.imaging-queue'), icon: ScanLine, badge: data?.metrics.imagingQueue || undefined, badgeTone: 'blue' },
      { page: 'imaging-orders', href: '/lab/imaging/orders', label: t('lab.frame.nav.imaging-orders'), icon: ClipboardList, badge: data?.metrics.imagingOrders || undefined, badgeTone: 'blue' },
      { page: 'imaging-reports', href: '/lab/imaging/reports', label: t('lab.frame.nav.imaging-reports'), icon: FileText, badge: data?.metrics.radiologyReports || undefined, badgeTone: 'amber' },
      { page: 'imaging-equipment', href: '/lab/imaging/equipment', label: t('lab.frame.nav.imaging-equipment'), icon: Wrench, badge: data?.metrics.imagingEquipmentWarnings ? '⚠' : undefined, badgeTone: 'amber' },
    ],
  },
  {
    label: t('lab.frame.sections.shared'),
    items: [
      { page: 'equipment', href: '/lab/equipment', label: t('lab.frame.nav.equipment'), icon: Gauge, badge: data?.metrics.labEquipmentWarnings ? '⚠' : undefined, badgeTone: 'amber' },
      { page: 'nabidh', href: '/lab/nabidh', label: t('lab.frame.nav.nabidh'), icon: Upload, badge: data?.metrics.nabidhPending || undefined, badgeTone: 'violet' },
      { page: 'analytics', href: '/lab/analytics', label: t('lab.frame.nav.analytics'), icon: Activity },
    ],
  },
  {
    label: t('lab.frame.sections.admin'),
    items: [
      { page: 'profile', href: '/lab/profile', label: t('lab.frame.nav.profile'), icon: UserRound },
      { page: 'settings', href: '/lab/settings', label: t('lab.frame.nav.settings'), icon: SettingsIcon },
    ],
  },
];

const badgeClass = (tone: LabNavItem['badgeTone']) => {
  if (tone === 'red') return 'bg-red-500 text-white';
  if (tone === 'amber') return 'bg-amber-500 text-white';
  if (tone === 'violet') return 'bg-violet-500 text-white';
  return 'bg-blue-500 text-white';
};

const PageHeader = ({
  page,
  context,
  unreadNotifications,
  onSignOut,
}: {
  page: LabPage;
  context: LabPageContext;
  unreadNotifications: number;
  onSignOut: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const facility = context.data?.facility;
  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-4 border-b border-slate-200 bg-white px-6">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
        {page.startsWith('imaging') ? <ScanLine className="h-5 w-5" /> : <FlaskConical className="h-5 w-5" />}
      </div>
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
          {t(`lab.frame.area.${routeArea[page]}`)}
        </div>
        <h1 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t(`lab.frame.titles.${page}`)}</h1>
      </div>
      <div className="ms-auto flex items-center gap-2">
        {/* QA-462: the lab portal had no language switch. */}
        <LanguageSwitcher dense />
        {/* QA-626 (B-P01): scan a tube label; opens only samples in this lab's list. */}
        <LabScanButton samples={context.data?.samples ?? []} />
        {/* QA-463: "All / Lab Only / Radiology Only" looked like filters but only opened pages;
            they now say where they go and mark the current area. "Scan Sample / Study" opened the
            results page (scanning was removed earlier) and is gone. */}
        <nav aria-label={t('lab.frame.header.areas')} className="hidden items-center gap-2 sm:flex">
          {(
            [
              ['overview', '/lab/dashboard', page === 'dashboard'],
              ['lab', '/lab/queue', page === 'queue' || page === 'orders' || page === 'results' || page === 'qc'],
              ['radiology', '/lab/imaging/queue', page.startsWith('imaging')],
            ] as const
          ).map(([key, href, current]) => (
            <button
              type="button"
              key={key}
              onClick={() => navigate(href)}
              aria-current={current ? 'page' : undefined}
              className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                current ? 'border-indigo-100 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t(`lab.frame.header.go.${key}`)}
            </button>
          ))}
        </nav>
        {/* QA-466: the bell opens the lab team's notifications with the unread count (it showed the
            critical values, which stay on the Dashboard menu badge). */}
        <button
          type="button"
          onClick={() => navigate('/lab/notifications')}
          aria-current={page === 'notifications' ? 'page' : undefined}
          className={`relative rounded-xl border p-2 hover:bg-slate-50 ${
            page === 'notifications' ? 'border-indigo-100 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'
          }`}
          aria-label={t('lab.frame.header.notifications', { count: unreadNotifications })}
        >
          <Bell className="h-4 w-4" />
          {unreadNotifications > 0 ? (
            <span className="absolute -end-1 -top-1 rounded-full bg-blue-600 px-1.5 text-[10px] font-bold text-white" aria-hidden="true">
              {unreadNotifications > 99 ? '99+' : formatLocaleDigits(unreadNotifications, i18n.language)}
            </span>
          ) : null}
        </button>
        <button type="button"
          onClick={() => navigate('/lab/profile')}
          className="h-9 w-9 rounded-full bg-slate-200 text-center font-['DM_Mono'] text-xs font-bold leading-9 text-slate-700"
          aria-label={t('lab.frame.header.profile')}
        >
          {context.data?.facilityMeta?.shortCode ?? initialsFromName(facility?.name ?? null)}
        </button>
        {/* QA-461: on a phone the side menu (and its Sign out) is hidden; sign out from here. */}
        <button
          type="button"
          onClick={onSignOut}
          className="rounded-xl border border-red-100 p-2 text-red-600 hover:bg-red-50 lg:hidden"
          aria-label={t('portalShell.signOut', { defaultValue: 'Sign out' })}
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};

const LICENCE_BADGE_TONE: Record<LicenceStatus, string> = {
  valid: 'bg-emerald-400/20 text-emerald-200',
  expiring: 'bg-amber-400/25 text-amber-100',
  expired: 'bg-rose-500/30 text-rose-100',
  unknown: 'bg-white/10 text-indigo-100',
  missing: 'bg-white/10 text-indigo-100',
};

/** QA-460: a DHA licence badge from its recorded expiry. */
const LicenceBadge = ({ kind, expiry }: { kind: 'lab' | 'radiology'; expiry: string | null | undefined }) => {
  const { t } = useTranslation();
  const status = licenceStatus(expiry);
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${LICENCE_BADGE_TONE[status]}`}>
      {t(`lab.licenceBadge.${status}`, { kind: t(`lab.licenceBadge.kind.${kind}`) })}
    </span>
  );
};

const LabShell = ({ page, context, children }: { page: LabPage; context: LabPageContext; children: ReactNode }) => {
  const { profile } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  // QA-461: sign-out asks first, says when it fails, and is reachable on a phone (top bar).
  const [signOutOpen, setSignOutOpen] = useState(false);
  const unreadNotifications = useLabUnreadNotifications() ?? 0;
  const sections = useMemo(
    () => buildNavSections(context.data, t, unreadNotifications),
    [context.data, t, unreadNotifications]
  );
  const facility = context.data?.facility;
  const meta = context.data?.facilityMeta;
  const displayName = profile?.full_name || profile?.first_name || t('lab.frame.operator');

  // Layouts where the page should fill the main area without padding (queue, results editor, etc.)
  const fullBleedPages: LabPage[] = ['queue', 'orders', 'imaging-queue', 'imaging-orders', 'imaging-equipment', 'equipment', 'imaging-reports', 'results'];
  const isFullBleed = fullBleedPages.includes(page);

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden bg-[#0f2d4a] text-white transition-all duration-300 lg:flex ${
          collapsed ? 'w-[76px]' : 'w-[260px]'
        }`}
      >
        <div className="flex h-16 items-center gap-3 border-b border-white/10 px-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-400/15 text-indigo-200">
            <FlaskConical className="h-5 w-5" />
          </div>
          {!collapsed ? (
            <div className="min-w-0">
              <div className="font-['Plus_Jakarta_Sans'] text-base font-bold leading-tight">CeenAiX</div>
              <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-indigo-200 rtl:tracking-normal">{t('lab.frame.portalName')}</div>
            </div>
          ) : null}
          <button type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="ms-auto rounded-lg p-1 text-indigo-200 transition hover:bg-white/10"
            aria-label={t(collapsed ? 'lab.frame.expand' : 'lab.frame.collapse')}
            aria-expanded={!collapsed}
          >
            <ChevronLeft className={`h-4 w-4 transition rtl:-scale-x-100 ${collapsed ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {!collapsed ? (
          <div className="mx-3 my-3 rounded-xl border border-white/5 bg-black/20 p-3">
            <div className="text-[13px] font-bold leading-snug">{facility?.name ?? t('lab.frame.noFacility')}</div>
            {meta?.arabicName ? (
              <div className="text-[11px] text-indigo-100" dir="rtl">{meta.arabicName}</div>
            ) : null}
            {facility?.address || facility?.city ? (
              <div className="text-[10px] text-indigo-200/90">
                {[facility?.address, facility?.city].filter(Boolean).join(' · ')}
              </div>
            ) : null}
            {/* QA-460: the licence badges come from the recorded expiry (they were always ✅). */}
            <div className="mt-1 flex flex-wrap gap-1.5">
              <LicenceBadge kind="lab" expiry={meta?.dhaLabExpiry} />
              <LicenceBadge kind="radiology" expiry={meta?.dhaRadiologyExpiry} />
            </div>
            {/* QA-460: "Day Shift" was fixed text. */}
            <div className="mt-2 text-[10px] text-indigo-200">{displayName}</div>
          </div>
        ) : null}

        <nav className="flex-1 space-y-3 overflow-y-auto px-2 pb-2">
          {sections.map((section) => (
            <div key={section.label}>
              {!collapsed ? (
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-[0.22em] text-indigo-300/80 rtl:tracking-normal">
                  {section.label}
                </div>
              ) : null}
              <div>
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.href || (page === item.page && location.pathname.startsWith('/lab/'));
                  return (
                    <button type="button"
                      key={item.href}
                      onClick={() => navigate(item.href)}
                      aria-label={collapsed ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={`mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-start transition-all ${
                        isActive
                          ? 'bg-white/15 text-white shadow-sm'
                          : 'text-indigo-200 hover:bg-white/10 hover:text-white'
                      } ${collapsed ? 'justify-center' : ''}`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed ? <span className="flex-1 text-xs font-medium">{item.label}</span> : null}
                      {!collapsed && item.badge !== undefined && item.badge !== 0 ? (
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${badgeClass(item.badgeTone)}`}>
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-2 pb-3 pt-2">
          {!collapsed ? (
            <div className="mx-1 mb-3 rounded-xl border border-white/5 bg-black/20 p-3 text-[11px] text-indigo-100">
              <div>
                {t('lab.frame.stats.samples', {
                  samples: context.data?.metrics.sampleCountToday ?? 0,
                  complete: context.data?.metrics.completedToday ?? 0,
                })}
              </div>
              <div>
                {t('lab.frame.stats.studies', {
                  studies: context.data?.metrics.studyCountToday ?? 0,
                  reported: context.data?.metrics.radiologyReports ?? 0,
                })}
              </div>
              <div className="text-red-200">{t('lab.frame.stats.critical', { count: context.data?.metrics.criticalUnnotified ?? 0 })}</div>
              <div className="text-violet-200">{t('lab.frame.stats.nabidh', { count: context.data?.metrics.nabidhPending ?? 0 })}</div>
            </div>
          ) : null}
          <button type="button"
            onClick={() => setSignOutOpen(true)}
            aria-label={collapsed ? t('portalShell.signOut', { defaultValue: 'Sign out' }) : undefined}
            className={`flex w-full items-center rounded-xl px-3 py-2 text-red-200 transition hover:bg-red-500/10 ${
              collapsed ? 'justify-center' : 'gap-3'
            }`}
            style={collapsed ? undefined : { background: 'rgba(239, 68, 68, 0.1)' }}
          >
            <LogOut className="h-4 w-4" />
            {!collapsed ? <span className="text-sm font-semibold">{t('portalShell.signOut', { defaultValue: 'Sign out' })}</span> : null}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PageHeader
          page={page}
          context={context}
          unreadNotifications={unreadNotifications}
          onSignOut={() => setSignOutOpen(true)}
        />

        <nav className="lg:hidden flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          {sections.flatMap((section) => section.items).map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.href || (page === item.page && location.pathname.startsWith('/lab/'));
            return (
              <button
                type="button"
                key={item.href}
                onClick={() => navigate(item.href)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0f2d4a] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge !== 0 ? (
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${badgeClass(item.badgeTone)}`}>
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 overflow-hidden">
          {context.error ? (
            // QA-462: a plain message and a way to try again (the raw database error was shown).
            <div className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700" role="alert">
              <span>{t('lab.frame.loadFailed')}</span>
              <button
                type="button"
                onClick={() => void context.refresh()}
                className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                {t('lab.frame.retry')}
              </button>
            </div>
          ) : null}
          {isFullBleed ? (
            <div className="h-full">{children}</div>
          ) : (
            <div className="h-full overflow-y-auto">
              <div className="flex min-h-full flex-col gap-4 bg-slate-50 p-4 sm:p-5">{children}</div>
            </div>
          )}
        </main>
      </div>
      <OpsSignOutDialog open={signOutOpen} onClose={() => setSignOutOpen(false)} />
    </div>
  );
};

const useLabContext = (): LabPageContext => {
  const { user } = useAuth();
  const query = useLabOpsPortal(user?.id ?? null);
  const actions = useLabOpsActions(query.refetch);
  return {
    data: query.data ?? null,
    loading: query.loading,
    error: query.error,
    refresh: query.refetch,
    actions,
  };
};

const LabRoute = ({ page }: { page: LabPage }) => {
  const context = useLabContext();
  return (
    <LabShell page={page} context={context}>
      <LabPageBody page={page} context={context} />
    </LabShell>
  );
};

// ============================================================================
// Reusable UI primitives
// ============================================================================

const SectionCard = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-slate-100 bg-white p-5 shadow-sm ${className}`}>{children}</section>
);

const Pill = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ${className}`}>
    {children}
  </span>
);

const EmptyState = ({ label, children }: { label: string; children?: ReactNode }) => (
  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
    {label}
    {children ? <div className="mt-3 flex justify-center">{children}</div> : null}
  </div>
);

const KpiTile = ({
  label,
  value,
  caption,
  tone = 'slate',
}: {
  label: string;
  value: ReactNode;
  caption?: ReactNode;
  tone?: 'indigo' | 'red' | 'blue' | 'emerald' | 'amber' | 'violet' | 'slate' | 'orange' | 'cyan' | 'rose';
}) => {
  const toneMap: Record<string, string> = {
    indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-100',
    red: 'bg-red-50 text-red-700 ring-red-100',
    blue: 'bg-blue-50 text-blue-700 ring-blue-100',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
    amber: 'bg-amber-50 text-amber-700 ring-amber-100',
    violet: 'bg-violet-50 text-violet-700 ring-violet-100',
    slate: 'bg-slate-50 text-slate-700 ring-slate-100',
    orange: 'bg-orange-50 text-orange-700 ring-orange-100',
    cyan: 'bg-cyan-50 text-cyan-700 ring-cyan-100',
    rose: 'bg-rose-50 text-rose-700 ring-rose-100',
  };
  return (
    <div className={`rounded-2xl p-4 ring-1 ${toneMap[tone]}`}>
      <div className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-70 rtl:tracking-normal">{label}</div>
      <div className="mt-2 font-['Plus_Jakarta_Sans'] text-2xl font-bold leading-none">{value}</div>
      {caption ? <div className="mt-2 text-[11px] font-medium opacity-80">{caption}</div> : null}
    </div>
  );
};

const ProgressMeter = ({ value, tone = 'accent-indigo-500' }: { value: number; tone?: string }) => (
  <progress
    value={Math.max(0, Math.min(100, value))}
    max={100}
    className={`h-2 w-full overflow-hidden rounded-full bg-slate-100 ${tone}`}
  />
);

// ============================================================================
// CRITICAL VALUE BANNER (Dashboard)
// ============================================================================

/**
 * QA-384: the banner showed a fixed doctor ("Dr. Maryam Al Sayed · Al Zahra Clinic") and a
 * fixed reference range ("3.5–5.0 mEq/L") for every patient, "N min ago" from the wrong field
 * (0 for a pending value), only the first value, and an already-notified value under
 * "UNNOTIFIED" when nothing was pending. It now lists every value still waiting, oldest
 * first, with the time it was found (Dubai time) and how long ago; nothing when none wait.
 */
const CriticalBanner = ({
  data,
  actions,
}: {
  data: LabPortalData | null;
  actions: LabPageContext['actions'];
}) => {
  const { t, i18n } = useTranslation();
  const [dialogValueId, setDialogValueId] = useState<string | null>(null);
  const pending = (data?.criticalValues ?? [])
    .filter((value) => value.status === 'pending')
    .sort((left, right) => left.observedAt.localeCompare(right.observedAt));
  if (pending.length === 0) return null;
  const dialogValue = pending.find((value) => value.id === dialogValueId) ?? null;

  return (
    <section
      aria-labelledby="lab-critical-banner-title"
      className="rounded-2xl border border-red-200 bg-gradient-to-r from-red-50 to-rose-50 p-5 shadow-sm rtl:bg-gradient-to-l"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2
            id="lab-critical-banner-title"
            className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-red-700 rtl:tracking-normal"
          >
            <span aria-hidden="true">🔴</span>
            <span>{t('lab.critical.bannerTitle')}</span>
          </h2>
          {/* QA-385: "DHA requires notification within 60 minutes" removed: nothing in the app backs it up (open question). */}
          <p className="mt-1 text-sm font-semibold text-red-700">{t('lab.critical.bannerHint')}</p>
        </div>
        <div className="rounded-xl bg-white px-3 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200">
          {t('lab.critical.waitingCount', { count: pending.length })}
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {pending.map((value) => (
          <article
            key={value.id}
            aria-label={value.patientName}
            className="rounded-xl bg-white/85 p-3 ring-1 ring-red-100"
          >
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                [t('lab.critical.labelPatient'), value.patientName],
                [t('lab.critical.labelTest'), value.testName],
                [t('lab.critical.labelValue'), value.valueLabel],
                [
                  t('lab.critical.labelFound'),
                  t('lab.critical.foundAt', {
                    time: formatClinicTime(value.observedAt, i18n.language),
                    ago: formatRelativeTime(t, value.observedAt),
                  }),
                ],
              ].map(([label, text]) => (
                <div key={label}>
                  <dt className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-400 rtl:tracking-normal">{label}</dt>
                  <dd className="mt-1 text-sm font-bold text-red-950">{text}</dd>
                </div>
              ))}
            </dl>
            {/* QA-618 (Q5): the doctor gets the result in the app, with reminders; 60 minutes without an
                acknowledgement goes to the lab supervisor and the clinic. */}
            {value.doctorAlertedAt ? (
              <p data-testid="lab-critical-doctor-alert" className="mt-3 text-xs font-semibold text-red-800">
                {value.escalatedAt
                  ? t('lab.critical.doctorEscalated', { time: formatClinicTime(value.escalatedAt, i18n.language) })
                  : t('lab.critical.doctorAlerted', { time: formatClinicTime(value.doctorAlertedAt, i18n.language) })}
              </p>
            ) : null}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setDialogValueId(value.id)}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-700"
              >
                {t('lab.critical.markNotified')}
              </button>
            </div>
          </article>
        ))}
      </div>

      <div className="mt-4">
        <a
          href="/lab/queue"
          className="inline-flex items-center rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-50"
        >
          {t('lab.critical.openQueue')}
        </a>
      </div>
      {dialogValue ? (
        <CriticalNotifyDialog
          critical={dialogValue}
          onConfirm={(notifiedTo) => actions.markCriticalValueNotified(dialogValue.id, notifiedTo)}
          onClose={() => setDialogValueId(null)}
        />
      ) : null}
    </section>
  );
};

// ============================================================================
// DASHBOARD
// ============================================================================

const DashboardView = ({ context }: { context: LabPageContext }) => {
  const data = context.data;
  const samples = data?.samples ?? [];
  const studies = data?.imagingStudies ?? [];
  // QA-390: the priority and modality chips did nothing; they now filter the two lists.
  const [priorityFilter, setPriorityFilter] = useState<'all' | LabPriority>('all');
  const [modalityFilter, setModalityFilter] = useState<string>(ALL_MODALITIES);
  // QA-609 (B-L08): the handoff report, a snapshot made when it is opened.
  const [handoffReport, setHandoffReport] = useState<HandoffReport | null>(null);
  const { profile } = useAuth();
  // QA-391: STAT first, then Urgent, then Routine (the newest first within each), like the queue.
  const queueSamples = (priorityFilter === 'all' ? samples : samples.filter((s) => s.priority === priorityFilter))
    .map((sample, index) => ({ sample, index }))
    .sort((left, right) => PRIORITY_RANK[left.sample.priority] - PRIORITY_RANK[right.sample.priority] || left.index - right.index)
    .map(({ sample }) => sample);
  const criticalItemIds = pendingCriticalItemIds(data?.criticalValues ?? []);
  const dashboardSamples = queueSamples.slice(0, 5);
  const modalities = [...new Set(studies.map((s) => s.modality))].sort((a, b) => a.localeCompare(b));
  const cardStudies = modalityFilter === ALL_MODALITIES ? studies : studies.filter((s) => s.modality === modalityFilter);
  const scanningCount = studies.filter((s) => s.status === 'scanning').length;
  const activeStudies = cardStudies.filter((s) => s.status === 'scanning');
  // QA-392: the section counts are the real totals (they counted only the rows shown).
  const reportPending = cardStudies.filter((s) => s.status === 'report_pending');
  const scheduledStudies = cardStudies.filter((s) => s.status === 'scheduled');
  const IMAGING_CARD_ROWS = 3;
  const labEquipment = (data?.equipment ?? []).filter((e) => e.department === 'laboratory').slice(0, 4);
  const radiologyEquipment = (data?.equipment ?? []).filter((e) => e.department === 'radiology').slice(0, 7);

  const { t, i18n } = useTranslation();
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  // QA-389: today's figures for the Dubai day, from the real statuses.
  const todayKey = clinicTodayKey();
  const day = dashboardDayFigures(data, todayKey);
  const tat = turnaroundToday(samples, todayKey);

  const labMetricCards = [
    {
      key: 'samples',
      label: t('lab.home.kpi.samplesToday'),
      value: digits(day.samplesToday),
      caption: t('lab.home.kpi.releasedToday', { count: day.releasedToday }),
      tone: 'indigo' as const,
    },
    {
      key: 'critical',
      label: t('lab.home.kpi.criticalToday'),
      value: digits(day.criticalToday),
      caption: t('lab.home.kpi.criticalWaiting', { count: day.criticalWaiting }),
      tone: 'red' as const,
    },
    {
      // QA-388: worked out from today's released samples (it was a fixed "3.2h").
      key: 'tat',
      label: t('lab.home.kpi.tat'),
      value: tat.averageMinutes === null ? '—' : formatLabTat(tat.averageMinutes, t),
      caption: tat.averageMinutes === null ? t('lab.home.kpi.tatNone') : t('lab.home.kpi.tatCaption', { count: tat.samples }),
      tone: 'blue' as const,
    },
    {
      key: 'nabidh',
      label: t('lab.home.kpi.nabidhSent'),
      value: digits(data?.metrics.nabidhSubmitted ?? 0),
      caption: t('lab.home.kpi.nabidhCaption', {
        pending: data?.metrics.nabidhPending ?? 0,
        failed: data?.metrics.nabidhFailed ?? 0,
      }),
      tone: 'violet' as const,
    },
    {
      key: 'qc',
      label: t('lab.home.kpi.qcToday'),
      value: day.qcRunsToday === 0 ? '—' : `${digits(day.qcPassedToday)}/${digits(day.qcRunsToday)}`,
      caption:
        day.qcRunsToday === 0
          ? t('lab.home.kpi.qcNone')
          : t('lab.home.kpi.qcNotPassed', { count: day.qcNotPassedToday }),
      tone: (day.qcNotPassedToday > 0 ? 'amber' : 'emerald') as 'amber' | 'emerald',
    },
  ];

  const radMetricCards = [
    {
      key: 'studies',
      label: t('lab.home.kpi.studiesToday'),
      value: digits(day.studiesToday),
      caption: t('lab.home.kpi.studiesTodayCaption'),
      tone: 'blue' as const,
    },
    {
      key: 'scanning',
      label: t('lab.home.kpi.scanningNow'),
      value: digits(day.scanningNow),
      tone: 'violet' as const,
    },
    {
      key: 'reports',
      label: t('lab.home.kpi.reportsWaiting'),
      value: digits(day.reportsToWrite + day.reportsToRelease),
      caption: t('lab.home.kpi.reportsCaption', { write: day.reportsToWrite, release: day.reportsToRelease }),
      tone: 'orange' as const,
    },
    {
      key: 'scheduled',
      label: t('lab.home.kpi.scheduledToday'),
      value: digits(day.scheduledRestOfToday),
      caption: t('lab.home.kpi.scheduledCaption'),
      tone: 'cyan' as const,
    },
    {
      key: 'equipment',
      label: t('lab.home.kpi.imagingEquipment'),
      value: digits(data?.metrics.imagingEquipmentWarnings ?? 0),
      caption: t('lab.home.kpi.imagingEquipmentCaption'),
      tone: 'amber' as const,
    },
  ];

  const navigate = useNavigate();
  const nabidh = summarizeNabidh(data?.nabidhEvents ?? []);

  return (
    <div className="space-y-4">
      <CriticalBanner data={data} actions={context.actions} />

      <div>
        <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-indigo-600 rtl:tracking-normal">{t('lab.home.sections.laboratory')}</div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {labMetricCards.map((card) => (
            <KpiTile key={card.key} label={card.label} value={card.value} caption={card.caption} tone={card.tone} />
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-blue-600 rtl:tracking-normal">{t('lab.home.sections.radiology')}</div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {radMetricCards.map((card) => (
            <KpiTile key={card.key} label={card.label} value={card.value} caption={card.caption} tone={card.tone} />
          ))}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <SectionCard className="xl:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.home.queue.title')}</h3>
              <p className="text-xs text-slate-500">
                {t('lab.home.queue.summary', { count: samples.length, active: samples.filter((s) => s.status !== 'reviewed').length })}
              </p>
            </div>
            <button type="button" onClick={() => navigate('/lab/queue')} className="text-xs font-bold text-indigo-600 hover:text-indigo-700">{t('lab.home.viewAll')}</button>
          </div>
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('lab.home.queue.priorityFilter')}>
            {(['all', ...LAB_PRIORITIES] as const).map((value) => {
              const count = value === 'all' ? samples.length : samples.filter((s) => s.priority === value).length;
              return (
                <button
                  type="button"
                  key={value}
                  aria-pressed={priorityFilter === value}
                  onClick={() => setPriorityFilter(value)}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                    priorityFilter === value ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t('lab.home.queue.chip', { label: t(`lab.priority.${value}`), count })}
                </button>
              );
            })}
          </div>
          {/* QA-467: the card was blank under the filters when there was no sample. */}
          {dashboardSamples.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500" data-testid="dashboard-queue-empty">
              {samples.length === 0 ? t('lab.emptyStates.queueNone') : t('lab.emptyStates.queueFiltered')}
            </p>
          ) : null}
          <div className="space-y-3">
            {dashboardSamples.map((sample) => {
              // QA-391: the real stage; "critical, doctor not told" only while it is still pending
              // (it stayed after the doctor was told); the real direction (↑↑ also showed for low
              // values); the full order code (it was cut to its last part).
              const stage = sampleStage(sample);
              const waitingCritical = sample.tests.some((test) => criticalItemIds.has(test.itemId));
              const criticalTest = sample.tests.find(
                (test) => test.statusCategory === 'critical' || test.flag === 'HH' || test.flag === 'LL',
              );
              const direction = criticalTest?.flag === 'HH' ? 'high' : criticalTest?.flag === 'LL' ? 'low' : null;
              // QA-390: "📞 Notify / ▶ Process / 📋 View" were disabled. "Open" goes where the sample
              // is worked on: Orders to collect it, Results for collected to resulted samples.
              const openHref =
                sample.status === 'ordered'
                  ? '/lab/orders'
                  : RESULTS_PAGE_STATUSES.includes(sample.status)
                  ? `/lab/results?order=${encodeURIComponent(sample.id)}`
                  : null;
              return (
                <article key={sample.id} className="rounded-xl bg-slate-50 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="break-all font-['DM_Mono'] text-xs font-bold text-slate-500">{sample.orderCode}</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">{sample.patientName} <span className="text-xs font-normal text-slate-500">· {formatLabAgeGender(sample.patientAge, sample.patientGender, t)}</span></div>
                      <div className="mt-1 text-xs text-slate-500">
                        {t('lab.home.queue.tests', { count: sample.testNames.length })} · {sample.testNames.slice(0, 3).join(' · ')}
                      </div>
                      {sample.criticalValue ? (
                        <div className="mt-1 text-xs font-bold text-red-600" data-testid="dashboard-critical-value">
                          {sample.criticalValue}
                          {direction ? (
                            <>
                              {' '}
                              <span aria-hidden="true">{direction === 'high' ? '↑↑' : '↓↓'}</span>{' '}
                              {t(`lab.home.queue.critical.${direction}`)}
                            </>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Pill className={sampleStageBadge[stage]}>{t(`lab.stage.${stage}`)}</Pill>
                        {waitingCritical ? (
                          <Pill className="bg-red-100 text-red-700 ring-red-200">⚠️ {t('lab.stage.criticalPending')}</Pill>
                        ) : null}
                      </div>
                    </div>
                    {openHref ? (
                      <button
                        type="button"
                        onClick={() => navigate(openHref)}
                        aria-label={t('lab.home.queue.openLabel', { patient: sample.patientName })}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50"
                      >
                        {t('lab.home.queue.open')}
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
          {queueSamples.length > 5 ? (
            <button type="button" onClick={() => navigate('/lab/queue')} className="mt-3 w-full rounded-xl bg-slate-50 px-4 py-2.5 text-center text-xs font-bold text-indigo-600 hover:bg-slate-100">
              {t('lab.home.queue.more', { count: queueSamples.length - 5 })}
            </button>
          ) : null}
        </SectionCard>

        <SectionCard className="xl:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.home.imaging.title')}</h3>
              <p className="text-xs text-slate-500">{t('lab.home.imaging.summary', { count: studies.length, scanning: scanningCount })}</p>
            </div>
            <button type="button" onClick={() => navigate('/lab/imaging/queue')} className="text-xs font-bold text-blue-600 hover:text-blue-700">{t('lab.home.viewAll')}</button>
          </div>
          {modalities.length > 0 ? (
            <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('lab.imagingQueue.modalityFilter')}>
              {[ALL_MODALITIES, ...modalities].map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={modalityFilter === value}
                  onClick={() => setModalityFilter(value)}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                    modalityFilter === value ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {value === ALL_MODALITIES ? t('lab.imagingQueue.allModalities') : value}
                </button>
              ))}
            </div>
          ) : null}
          {/* QA-467: the card was blank when no study was scanning, waiting or scheduled. */}
          {activeStudies.length + reportPending.length + scheduledStudies.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500" data-testid="dashboard-imaging-empty">
              {t('lab.emptyStates.imagingActiveNone')}
            </p>
          ) : null}
          {/* QA-392: like the Imaging Queue (QA-436): "… remaining" was a stored number, the room fell
              back to "Scanner", and "🔴 OVERDUE" used a made-up 240-minute limit. */}
          {activeStudies.length > 0 ? (
            <div className="mb-3" data-testid="dashboard-imaging-scanning">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
                {t('lab.home.imaging.section', { label: t('lab.imagingQueue.sections.active'), count: activeStudies.length })}
              </div>
              <div className="space-y-3">
                {activeStudies.slice(0, IMAGING_CARD_ROWS).map((study) => (
                  <article key={study.id} className="rounded-xl bg-slate-50 p-3">
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-['DM_Mono'] font-bold text-violet-700">{study.progressPercent}%</span>
                      <span className="font-bold text-slate-700">{study.modality}</span>
                    </div>
                    <ProgressMeter value={study.progressPercent} tone="accent-violet-500" />
                    <div className="mt-2 text-sm font-bold text-slate-900">{study.patientName} <span className="text-xs font-normal text-slate-500">· {formatLabAgeGender(study.patientAge, study.patientGender, t)}</span></div>
                    <div className="text-xs text-slate-500">{study.studyName}</div>
                    {study.room ? <div className="mt-1 text-xs text-slate-500">{study.room}</div> : null}
                  </article>
                ))}
              </div>
            </div>
          ) : null}
          {reportPending.length > 0 ? (
            <div className="mb-3" data-testid="dashboard-imaging-report-pending">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
                {t('lab.home.imaging.section', { label: t('lab.imagingQueue.sections.reportPending'), count: reportPending.length })}
              </div>
              <div className="space-y-2">
                {reportPending.slice(0, IMAGING_CARD_ROWS).map((study) => (
                  <div key={study.id} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm">
                    <div>
                      <div className="font-bold text-slate-900">{study.modality}</div>
                      <div className="text-xs text-slate-700">{study.patientName}</div>
                      <div className="text-xs text-slate-500">{study.studyName}</div>
                    </div>
                    {study.tatMinutes !== null ? (
                      <div className="text-xs font-bold text-slate-600">{formatLabTat(study.tatMinutes, t)}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {scheduledStudies.length > 0 ? (
            <div data-testid="dashboard-imaging-scheduled">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
                {t('lab.home.imaging.section', { label: t('lab.imagingQueue.sections.scheduled'), count: scheduledStudies.length })}
              </div>
              <div className="space-y-2">
                {scheduledStudies.slice(0, IMAGING_CARD_ROWS).map((study) => (
                  <div key={study.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-slate-900">{study.modality}</div>
                      <div className="text-xs font-bold text-slate-600">
                        {study.scheduledAt
                          ? `${formatLabDayMonth(study.scheduledAt, i18n.language)} · ${formatLabTime(study.scheduledAt, i18n.language)}`
                          : '—'}
                      </div>
                    </div>
                    <div className="text-xs text-slate-700">{study.patientName}</div>
                    {study.alerts && study.alerts.length > 0 ? <div className="text-xs text-amber-700">⚠️ {study.alerts[0]}</div> : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {Math.max(activeStudies.length, reportPending.length, scheduledStudies.length) > IMAGING_CARD_ROWS ? (
            <button
              type="button"
              onClick={() => navigate('/lab/imaging/queue')}
              className="mt-3 w-full rounded-xl bg-slate-50 px-4 py-2.5 text-center text-xs font-bold text-blue-600 hover:bg-slate-100"
            >
              {t('lab.home.imaging.more')}
            </button>
          ) : null}
        </SectionCard>

        <div className="space-y-4 xl:col-span-2">
          <SectionCard>
            {/* QA-395: full names with a text status (names were cut to 2 words, status was an emoji
                only), and each department links to its own equipment page. */}
            <h3 className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400 rtl:tracking-normal">{t('lab.home.equipment.title')}</h3>
            {([
              ['radiology', radiologyEquipment, '/lab/imaging/equipment', 'text-blue-700'],
              ['laboratory', labEquipment, '/lab/equipment', 'text-emerald-700'],
            ] as const).map(([department, items, href, tone], index) => (
              <div key={department} className={index > 0 ? 'mt-3 border-t border-slate-100 pt-3' : ''} data-testid={`dashboard-equipment-${department}`}>
                <div className={`mb-2 text-[10px] font-bold uppercase tracking-[0.18em] rtl:tracking-normal ${tone}`}>{t(`lab.home.sections.${department}`)}</div>
                {items.length === 0 ? (
                  <p className="text-[11px] text-slate-400">{t('lab.home.equipment.none')}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {items.map((eq) => (
                      <li key={eq.id} className="flex items-start justify-between gap-2 text-xs">
                        <span className="min-w-0 break-words font-semibold text-slate-700">{eq.name}</span>
                        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${equipmentStatusBadge[eq.status]}`}>
                          {t(`lab.equipment.status.${eq.status}`)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" onClick={() => navigate(href)} className="mt-2 text-[11px] font-bold text-indigo-600 hover:text-indigo-700">
                  {t(`lab.home.equipment.viewAll.${department}`)}
                </button>
              </div>
            ))}
          </SectionCard>

          <SectionCard>
            {/* QA-387: "Connected · synced 12s ago" was fixed text (no live NABIDH link from the lab portal). */}
            <h3 className="mb-1 text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400 rtl:tracking-normal">{t('lab.nabidhCard.title')}</h3>
            <p className="text-[11px] text-slate-500">{t('lab.nabidhCard.recordedNote')}</p>
            <div className="mt-3 space-y-2 text-[11px]">
              {(['lab', 'radiology'] as const).map((department) => {
                const figures = nabidh[department];
                return (
                  <div key={department}>
                    {figures.total === 0
                      ? t(`lab.nabidhCard.${department}None`)
                      : t(`lab.nabidhCard.${department}Line`, {
                          submitted: figures.submitted,
                          total: figures.total,
                          percent: figures.percent ?? 0,
                        })}
                  </div>
                );
              })}
              <div>{t('lab.nabidhCard.totalLine', { total: nabidh.total, pending: nabidh.pending, failed: nabidh.failed })}</div>
            </div>
            {/* QA-390: "Submit All Pending" (disabled) removed: only the server sends NABIDH records (QA-445). */}
          </SectionCard>

          <SectionCard>
            <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400 rtl:tracking-normal">{t('lab.home.volume.title')}</div>
            {/* QA-389: today's samples and studies (it counted every row ever). */}
            <p className="mt-2 text-sm font-bold text-slate-900">
              {t('lab.home.volume.total', { lab: day.samplesToday, radiology: day.studiesToday, total: day.samplesToday + day.studiesToday })}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {t('lab.home.volume.labLine', {
                critical: day.criticalWaiting,
                queue: data?.metrics.labQueue ?? 0,
                nabidh: data?.metrics.nabidhPending ?? 0,
              })}
            </p>
            <p className="text-[11px] text-slate-500">
              {t('lab.home.volume.radiologyLine', { write: day.reportsToWrite, release: day.reportsToRelease })}
            </p>
            {/* QA-390 removed a disabled "Generate Handoff Report". QA-609 (B-L08): a shift handoff
                report from the real data, printable or as a CSV, with no patient details. */}
            <button
              type="button"
              onClick={() => setHandoffReport(buildHandoffReport(data, profile?.full_name))}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-indigo-200 hover:bg-indigo-50"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              {t('lab.handoff.button')}
            </button>
            {handoffReport ? (
              <HandoffReportDialog report={handoffReport} labSlug={data?.facility?.slug} onClose={() => setHandoffReport(null)} />
            ) : null}
          </SectionCard>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// LAB QUEUE — with functional filter sidebar
// ============================================================================

const LAB_PRIORITIES: LabPriority[] = ['STAT', 'Urgent', 'Routine'];
const LAB_QUEUE_PAGE_SIZE = 50;
const PRIORITY_RANK: Record<LabPriority, number> = { STAT: 0, Urgent: 1, Routine: 2 };
/** Lower case, one space between words, no spaces at the ends. */
const normalizeSearchText = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
/** Samples the results page lists (and can open from the queue). */
const RESULTS_PAGE_STATUSES: ReadonlyArray<LabPortalSample['status']> = ['collected', 'processing', 'resulted'];
// QA-399: the stage filter matches the real stage (the "Resulted" option matched nothing,
// "Released" matched reviewed orders, and "NABIDH Submitted" matched any order with a reference).
type LabStatusFilter = SampleStage;

// QA-398 removed a department filter that guessed departments from test names (Vitamin D never
// showed, "hb" put HbA1c under Haematology). QA-607 (B-L01) brings it back from the test
// catalogue: one choice, "All departments" by default, listing only departments in the queue.

const LabQueueFilterSidebar = ({
  isPhone = false,
  priority,
  setPriority,
  statuses,
  setStatuses,
  onReset,
  searchQuery,
  setSearchQuery,
  department,
  setDepartment,
  departments,
  hasUncatalogued,
}: {
  /** QA-405: full width under the filter button on a phone. */
  isPhone?: boolean;
  priority: 'all' | LabPriority;
  setPriority: (next: 'all' | LabPriority) => void;
  statuses: Set<LabStatusFilter>;
  setStatuses: (next: Set<LabStatusFilter>) => void;
  onReset: () => void;
  searchQuery: string;
  setSearchQuery: (next: string) => void;
  department: string;
  setDepartment: (next: string) => void;
  departments: readonly string[];
  hasUncatalogued: boolean;
}) => {
  const { t } = useTranslation();
  const departmentOptions = [DEPARTMENT_ALL, ...departments, ...(hasUncatalogued && departments.length > 0 ? [DEPARTMENT_NONE] : [])];
  const toggleStatus = (status: LabStatusFilter) => {
    const next = new Set(statuses);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    setStatuses(next);
  };

  return (
    <aside
      aria-label={t('lab.queue.filtersLabel')}
      className={isPhone ? 'w-full border-b border-slate-200 bg-white p-3' : 'w-56 shrink-0 overflow-y-auto border-e border-slate-200 bg-white p-3'}
    >
      <div className="mb-3 space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label={t('lab.queue.searchLabel')}
            placeholder={t('lab.queue.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 ps-8 pe-2 text-xs text-slate-700 outline-none focus:border-indigo-300 focus:bg-white"
          />
        </div>
        {/* QA-402: disabled "Scan Barcode" removed (did nothing). Removed for now. */}
      </div>

      <div className="space-y-5">
        <div>
          <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.queue.filterPriority')}</div>
          <div className="space-y-1">
            {(['all', ...LAB_PRIORITIES] as const).map((p) => (
              <label key={p} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                <input
                  type="radio"
                  name="lab-priority-filter"
                  checked={priority === p}
                  onChange={() => setPriority(p)}
                  className="h-3.5 w-3.5 border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>{t(`lab.priority.${p}`)}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.queue.filterStatus')}</div>
          <div className="space-y-1">
            {SAMPLE_STAGES.map((status) => (
              <label key={status} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={statuses.has(status)}
                  onChange={() => toggleStatus(status)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>{t(`lab.stage.${status}`)}</span>
              </label>
            ))}
          </div>
        </div>

        {departments.length > 0 ? (
          <div>
            <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.queueExport.department')}</div>
            <div className="space-y-1" role="radiogroup" aria-label={t('lab.queueExport.department')}>
              {departmentOptions.map((option) => (
                <label key={option} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                  <input
                    type="radio"
                    name="lab-department-filter"
                    checked={department === option}
                    onChange={() => setDepartment(option)}
                    className="h-3.5 w-3.5 border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{option === DEPARTMENT_ALL ? t('lab.queueExport.departmentAll') : departmentLabel(option, t)}</span>
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {/* QA-402: "Apply" removed: filters already apply as you change them. */}
        <div className="pt-2">
          <button type="button" onClick={onReset} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">{t('lab.queue.reset')}</button>
        </div>
      </div>
    </aside>
  );
};

const LabQueuePage = ({ context }: { context: LabPageContext }) => {
  const navigate = useNavigate();
  const allSamples = useMemo(() => context.data?.samples ?? [], [context.data?.samples]);
  const [priority, setPriority] = useState<'all' | LabPriority>('all');
  const [statuses, setStatuses] = useState<Set<LabStatusFilter>>(() => new Set(SAMPLE_STAGES));
  const [searchQuery, setSearchQuery] = useState('');
  const [department, setDepartment] = useState<string>(DEPARTMENT_ALL);
  const [exportOpen, setExportOpen] = useState(false);
  const departmentList = useMemo(() => queueDepartments(allSamples), [allSamples]);
  // A department that left the queue (e.g. after a refresh) falls back to all.
  const activeDepartment =
    department === DEPARTMENT_ALL ||
    (department === DEPARTMENT_NONE ? departmentList.hasUncatalogued : departmentList.departments.includes(department))
      ? department
      : DEPARTMENT_ALL;
  // QA-400: 50 at a time with "Show more" (was 25/50 per page with no next page).
  const [limit, setLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const [selectedSampleIds, setSelectedSampleIds] = useState<Set<string>>(new Set());
  const [releaseDialogSamples, setReleaseDialogSamples] = useState<LabPortalSample[] | null>(null);
  const { t, i18n } = useTranslation();
  const isPhone = useIsPhone();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const criticalItemIds = useMemo(
    () => pendingCriticalItemIds(context.data?.criticalValues ?? []),
    [context.data?.criticalValues]
  );

  // QA-403: search also matches test names and ignores extra spaces; STAT first, then Urgent,
  // then Routine (newest first within each, as loaded).
  const filtered = useMemo(() => {
    const query = normalizeSearchText(searchQuery);
    return allSamples
      .filter((sample) => {
        if (priority !== 'all' && sample.priority !== priority) return false;
        if (statuses.size > 0 && !statuses.has(sampleStage(sample))) return false;
        if (!sampleMatchesDepartment(sample, activeDepartment)) return false;
        if (query) {
          const haystack = normalizeSearchText(
            [sample.orderCode, sample.patientName, sample.doctorName ?? '', ...sample.testNames].join(' ')
          );
          if (!haystack.includes(query)) return false;
        }
        return true;
      })
      .map((sample, index) => ({ sample, index }))
      .sort((left, right) => PRIORITY_RANK[left.sample.priority] - PRIORITY_RANK[right.sample.priority] || left.index - right.index)
      .map(({ sample }) => sample);
  }, [allSamples, priority, statuses, searchQuery, activeDepartment]);

  const visible = filtered.slice(0, limit);
  const remaining = Math.max(0, filtered.length - visible.length);
  // A new filter or search starts again at 50.
  const resetLimit = () => setLimit(LAB_QUEUE_PAGE_SIZE);
  const resetFilters = () => {
    setPriority('all');
    setStatuses(new Set(SAMPLE_STAGES));
    setSearchQuery('');
    setDepartment(DEPARTMENT_ALL);
    resetLimit();
  };
  // QA-396: only rows the database will really release (same rule as lab_release_order).
  const releasableSelected = useMemo(
    () =>
      visible.filter(
        (sample) => selectedSampleIds.has(sample.id) && releaseBlock(sample, criticalItemIds) === null
      ),
    [visible, selectedSampleIds, criticalItemIds]
  );

  const toggleSampleSelected = (sampleId: string) => {
    setSelectedSampleIds((current) => {
      const next = new Set(current);
      if (next.has(sampleId)) {
        next.delete(sampleId);
      } else {
        next.add(sampleId);
      }
      return next;
    });
  };

  const handleBulkRelease = () => {
    if (releasableSelected.length === 0) return;
    setReleaseDialogSamples(releasableSelected);
  };

  const releaseDialog = releaseDialogSamples ? (
    <ReleaseConfirmDialog
      samples={releaseDialogSamples}
      release={context.actions.releaseOrder}
      onClose={(releasedIds) => {
        setReleaseDialogSamples(null);
        if (releasedIds.length > 0) {
          setSelectedSampleIds((current) => {
            const next = new Set(current);
            releasedIds.forEach((id) => next.delete(id));
            return next;
          });
        }
      }}
    />
  ) : null;

  const filterSidebar = (
    <LabQueueFilterSidebar
      isPhone={isPhone}
      priority={priority}
      setPriority={(next) => {
        setPriority(next);
        resetLimit();
      }}
      statuses={statuses}
      setStatuses={(next) => {
        setStatuses(next);
        resetLimit();
      }}
      onReset={resetFilters}
      searchQuery={searchQuery}
      setSearchQuery={(next) => {
        setSearchQuery(next);
        resetLimit();
      }}
      department={activeDepartment}
      setDepartment={(next) => {
        setDepartment(next);
        resetLimit();
      }}
      departments={departmentList.departments}
      hasUncatalogued={departmentList.hasUncatalogued}
    />
  );

  const exportDialog = exportOpen ? (
    <LabQueueExportDialog samples={filtered} labSlug={context.data?.facility?.slug} onClose={() => setExportOpen(false)} />
  ) : null;

  // QA-467: the queue showed only its table headers (or nothing on a phone) when it was empty.
  const queueEmpty =
    visible.length === 0 ? (
      <div className="p-4" data-testid="lab-queue-empty">
        <EmptyState label={allSamples.length === 0 ? t('lab.emptyStates.queueNone') : t('lab.emptyStates.queueFiltered')}>
          {allSamples.length > 0 ? (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t('lab.queue.reset')}
            </button>
          ) : null}
        </EmptyState>
      </div>
    ) : null;

  /** The pieces of one sample, shared by the table row and the phone card. */
  const sampleParts = (sample: LabPortalSample) => {
    // QA-399: flagged only while the doctor has not been told (was: any critical result, forever).
    const isCritical = sample.tests.some((test) => criticalItemIds.has(test.itemId));
    const stage = sampleStage(sample);
    const isStat = sample.priority === 'STAT';
    const isUrgent = sample.priority === 'Urgent';
    const block = releaseBlock(sample, criticalItemIds);
    return {
      isCritical,
      isStat,
      isUrgent,
      checkbox: (
        <>
          <input
            type="checkbox"
            checked={selectedSampleIds.has(sample.id) && block === null}
            disabled={block !== null}
            onChange={() => toggleSampleSelected(sample.id)}
            aria-label={t('lab.queue.selectSample', { code: sample.orderCode })}
            aria-describedby={block ? `release-block-${sample.id}` : undefined}
            title={block ? t(`lab.release.block.${block}`) : undefined}
            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
          />
          {block ? (
            <span id={`release-block-${sample.id}`} className="sr-only">
              {t(`lab.release.block.${block}`)}
            </span>
          ) : null}
        </>
      ),
      code: (
        <>
          <div className="font-['DM_Mono'] text-xs font-bold text-slate-700" dir="ltr">{sample.orderCode}</div>
          {sample.insurancePlan ? (
            <span className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${insurancePillClass(sample.insurancePlan)}`}>
              {sample.insurancePlan}
            </span>
          ) : null}
        </>
      ),
      patient: (
        <>
          <div className="font-semibold text-slate-900">{sample.patientName}</div>
          <div className="text-xs text-slate-500">
            {formatLabAgeGender(sample.patientAge, sample.patientGender, t)}
            {sample.bloodType ? (
              <span> · <span className={`font-bold ${bloodTypeColor(sample.bloodType)}`}>{sample.bloodType}</span></span>
            ) : null}
          </div>
        </>
      ),
      doctor: (
        <>
          <div className="font-semibold text-slate-700">{sample.doctorName ?? t('lab.common.notRecorded')}</div>
          {sample.clinicName ? <div className="text-xs text-slate-500">{sample.clinicName}</div> : null}
        </>
      ),
      tests: (
        <>
          <div className="font-['DM_Mono'] text-xs font-bold text-indigo-600">{sample.testNames.length}</div>
          <div className="text-xs text-slate-500">{sample.testNames.slice(0, 2).join(' · ')}</div>
        </>
      ),
      priority: (
        <Pill className={priorityClass[sample.priority]}>
          {sample.priority === 'Routine' ? '' : '⚡ '}{t(`lab.priority.${sample.priority}`)}
        </Pill>
      ),
      status: (
        <>
          <Pill className={sampleStageBadge[stage]}>{t(`lab.stage.${stage}`)}</Pill>
          {isCritical ? (
            <div className="mt-1">
              <Pill className="bg-red-100 text-red-700 ring-red-200">⚠️ {t('lab.stage.criticalPending')}</Pill>
            </div>
          ) : null}
        </>
      ),
      collection: (
        <>
          <div>{formatLabDayMonth(sample.orderedAt, i18n.language)} · {formatLabTime(sample.orderedAt, i18n.language)}</div>
          <div>{t('lab.queue.received', { time: sample.receivedAt ? formatLabTime(sample.receivedAt, i18n.language) : t('lab.common.notRecorded') })}</div>
        </>
      ),
      // QA-401: no fixed "Target: <4h" or colour limits (no target is stored for the lab).
      tat: <div className="font-semibold text-slate-700">{formatLabTat(sample.tatMinutes, t)}</div>,
      tech: (
        <>
          {sample.technicianInitials ? (
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700" aria-hidden="true">
              {sample.technicianInitials}
            </div>
          ) : null}
          <div className="mt-1 text-[10px] text-slate-500">{sample.technicianName ?? t('lab.queue.notAssigned')}</div>
        </>
      ),
      // QA-402: "View" opens this sample on the results page (it opened the list on its first sample).
      view: RESULTS_PAGE_STATUSES.includes(sample.status) ? (
        <button type="button"
          onClick={() => navigate(`/lab/results?order=${encodeURIComponent(sample.id)}`)}
          aria-label={t('lab.queue.viewSample', { code: sample.orderCode })}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          {t('lab.queue.view')}
        </button>
      ) : null,
    };
  };

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
      <span className="text-sm text-slate-700">
        {t('lab.queue.showing', { shown: visible.length, total: filtered.length })}
      </span>
      {/* QA-402: "Import Samples" removed (it only opened the results page). Removed for now.
          QA-397 removed a one-click "Export CSV" (patient, doctor and clinic for every sample, no
          formula protection). QA-607 (B-L01): Export asks first, records the export, and writes
          Excel-safe cells for the rows the filters show. */}
      <div className="flex flex-wrap items-center gap-2">
      <button type="button"
        onClick={() => setExportOpen(true)}
        disabled={filtered.length === 0}
        data-testid="lab-queue-export-button"
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        {t('lab.queueExport.button')}
      </button>
      <button type="button"
        onClick={handleBulkRelease}
        disabled={releasableSelected.length === 0}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {t('lab.release.bulkButton', { count: releasableSelected.length })}
      </button>
      </div>
    </div>
  );

  const showMore = remaining > 0 ? (
    <div className="flex justify-center border-t border-slate-100 bg-white px-4 py-3">
      <button
        type="button"
        onClick={() => setLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
        className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50"
      >
        {t('lab.queue.showMore', { remaining })}
      </button>
    </div>
  ) : null;

  // QA-405: on a phone the filter panel took a fixed 224 px and the 1,100 px table ran off the
  // screen. Filters fold away behind a button, and each sample is a card (only one layout is rendered).
  if (isPhone) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="border-b border-slate-200 bg-white px-4 py-3">
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            aria-controls="lab-queue-filters"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            {filtersOpen ? t('lab.queue.hideFilters') : t('lab.queue.showFilters')}
          </button>
        </div>
        {filtersOpen ? <div id="lab-queue-filters">{filterSidebar}</div> : null}
        {toolbar}
        {queueEmpty}
        <ul className="space-y-3 p-3" hidden={visible.length === 0}>
          {visible.map((sample) => {
            const parts = sampleParts(sample);
            const accent = parts.isCritical || parts.isStat
              ? 'border-red-200 bg-red-50/60'
              : parts.isUrgent
              ? 'border-amber-200 bg-amber-50/40'
              : 'border-slate-100 bg-white';
            return (
              <li key={sample.id} data-testid="lab-queue-card" aria-label={sample.patientName} className={`rounded-xl border p-3 ${accent}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="pt-0.5">{parts.checkbox}</div>
                    <div className="min-w-0">{parts.code}</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {parts.priority}
                    {parts.status}
                  </div>
                </div>
                <div className="mt-2">{parts.patient}</div>
                <div className="mt-2 text-sm">{parts.doctor}</div>
                <div className="mt-2">{parts.tests}</div>
                <div className="mt-2 flex flex-wrap items-end justify-between gap-2 text-xs text-slate-500">
                  <div>{parts.collection}</div>
                  <div className="text-end">{parts.tat}</div>
                </div>
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div>{parts.tech}</div>
                  {parts.view}
                </div>
              </li>
            );
          })}
        </ul>
        {showMore}
        {releaseDialog}
        {exportDialog}
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden">
      {filterSidebar}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {toolbar}
        <div className="flex flex-1 overflow-hidden">
          <div className="flex-1 overflow-auto">
            {queueEmpty}
            <div className="min-w-[1100px]" hidden={visible.length === 0}>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-start text-[11px] uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
                  <tr>
                    <th className="px-3 py-3">
                      <span className="sr-only">{t('lab.queue.selectColumn')}</span>
                    </th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.sample')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.patient')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.doctor')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.tests')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.priority')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.status')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.collection')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.tat')}</th>
                    <th className="px-3 py-3 text-start">{t('lab.queue.col.tech')}</th>
                    <th className="px-3 py-3 text-end">{t('lab.queue.col.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {visible.map((sample) => {
                    const parts = sampleParts(sample);
                    const rowBgClass = parts.isCritical || parts.isStat
                      ? 'bg-red-50/70 hover:bg-red-50'
                      : parts.isUrgent
                      ? 'bg-amber-50/40 hover:bg-amber-50/60'
                      : 'hover:bg-slate-50/60';
                    const indicatorClass = parts.isCritical || parts.isStat
                      ? 'bg-red-500'
                      : parts.isUrgent
                      ? 'bg-amber-400'
                      : 'bg-transparent';
                    return (
                      <tr key={sample.id} className={`align-top ${rowBgClass}`}>
                        <td className="px-3 py-3">{parts.checkbox}</td>
                        <td className="relative px-3 py-3">
                          <span className={`absolute start-0 top-0 h-full w-1 ${indicatorClass}`} aria-hidden="true" />
                          {parts.code}
                        </td>
                        <td className="px-3 py-3">{parts.patient}</td>
                        <td className="px-3 py-3">{parts.doctor}</td>
                        <td className="px-3 py-3">{parts.tests}</td>
                        <td className="px-3 py-3">{parts.priority}</td>
                        <td className="px-3 py-3">{parts.status}</td>
                        <td className="px-3 py-3 text-xs text-slate-500">{parts.collection}</td>
                        <td className="px-3 py-3 text-xs text-slate-500">{parts.tat}</td>
                        <td className="px-3 py-3">{parts.tech}</td>
                        <td className="px-3 py-3">
                          {parts.view ? <div className="flex justify-end gap-2">{parts.view}</div> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {showMore}
            </div>
          </div>
        </div>
      </div>
      {releaseDialog}
      {exportDialog}
    </div>
  );
};

// ============================================================================
// LAB ORDERS
// ============================================================================

type OrderTab = 'new' | 'in_progress' | 'resulted' | 'completed' | 'rejected' | 'all';

/**
 * QA-411: tabs follow the real stage (QA-399). "Completed" held doctor-reviewed orders only,
 * so resulted and released orders were in no tab but "All".
 */
const ORDER_TAB_STAGES: Record<Exclude<OrderTab, 'rejected' | 'all'>, SampleStage[]> = {
  new: ['ordered'],
  in_progress: ['collected', 'processing'],
  resulted: ['resulted'],
  completed: ['released', 'reviewed'],
};

const insurancePillClass = (plan: string | null | undefined) => {
  const p = (plan ?? '').toLowerCase();
  if (p.includes('oman')) return 'bg-rose-50 text-rose-700 ring-rose-200';
  if (p.includes('axa')) return 'bg-sky-50 text-sky-700 ring-sky-200';
  if (p.includes('daman')) return 'bg-indigo-50 text-indigo-700 ring-indigo-200';
  if (p.includes('thiqa')) return 'bg-violet-50 text-violet-700 ring-violet-200';
  if (p.includes('metlife')) return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  return 'bg-slate-50 text-slate-600 ring-slate-200';
};

const bloodTypeColor = (bloodType: string | null | undefined) => {
  if (!bloodType) return 'text-slate-500';
  if (bloodType.includes('-')) return 'text-rose-600';
  if (bloodType.includes('+')) return 'text-emerald-600';
  return 'text-slate-500';
};

const orderCardAccent = (priority: LabPriority, isCritical: boolean) => {
  if (isCritical || priority === 'STAT') {
    return {
      bar: 'bg-red-500',
      bg: 'bg-red-50/40',
      border: 'border-red-200',
      label: '⚡ STAT',
    };
  }
  if (priority === 'Urgent') {
    return {
      bar: 'bg-amber-400',
      bg: 'bg-amber-50/30',
      border: 'border-amber-200',
      label: '⚡ Urgent',
    };
  }
  return {
    bar: 'bg-transparent',
    bg: 'bg-white',
    border: 'border-slate-100',
    label: 'Routine',
  };
};

const LabOrdersPage = ({ context }: { context: LabPageContext }) => {
  const navigate = useNavigate();
  const allSamples = useMemo(() => context.data?.samples ?? [], [context.data?.samples]);
  const rejectedSamples = useMemo(
    () => context.data?.rejectedSamples ?? [],
    [context.data?.rejectedSamples],
  );
  const [tab, setTabState] = useState<OrderTab>('new');
  // QA-412: 50 cards at a time (every order was drawn at once); a new tab starts again at 50.
  const [limit, setLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const setTab = (next: OrderTab) => {
    setTabState(next);
    setLimit(LAB_QUEUE_PAGE_SIZE);
  };
  const [rejectTarget, setRejectTarget] = useState<LabPortalSample | null>(null);
  const [contactTarget, setContactTarget] = useState<LabPortalSample | null>(null);
  const { t, i18n } = useTranslation();

  const inTab = (id: OrderTab, sample: LabPortalSample) =>
    id === 'all' || (id !== 'rejected' && ORDER_TAB_STAGES[id].includes(sampleStage(sample)));
  const tabs: Array<{ id: OrderTab; emoji: string; count: number }> = [
    { id: 'new', emoji: '📬', count: allSamples.filter((s) => inTab('new', s)).length },
    { id: 'in_progress', emoji: '⏳', count: allSamples.filter((s) => inTab('in_progress', s)).length },
    { id: 'resulted', emoji: '🧪', count: allSamples.filter((s) => inTab('resulted', s)).length },
    { id: 'completed', emoji: '✅', count: allSamples.filter((s) => inTab('completed', s)).length },
    { id: 'rejected', emoji: '❌', count: rejectedSamples.length },
    { id: 'all', emoji: '', count: allSamples.length },
  ];

  const filtered = useMemo(() => {
    if (tab === 'rejected') return rejectedSamples;
    if (tab === 'all') return allSamples;
    return allSamples.filter((sample) => ORDER_TAB_STAGES[tab].includes(sampleStage(sample)));
  }, [allSamples, rejectedSamples, tab]);
  const visibleOrders = filtered.slice(0, limit);
  // QA-411: red only while the doctor has not been told about a critical value (was: forever).
  const criticalItemIds = useMemo(
    () => pendingCriticalItemIds(context.data?.criticalValues ?? []),
    [context.data?.criticalValues]
  );

  const newOrders = useMemo(
    () => allSamples.filter((s) => s.status === 'ordered'),
    [allSamples]
  );

  // QA-408: "Accept" marked the sample collected (collection time "now") on one click, and
  // "Accept All" did that for every new order. Both now open a confirmation listing the samples.
  const [collectTargets, setCollectTargets] = useState<LabPortalSample[] | null>(null);

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            {/* QA-410: no "— CeenAiX ePrescription" claim (orders also come from walk-ins). */}
            {t('lab.orders.newCount', { count: tabs[0].count })}
          </p>
          <div className="flex gap-2">
            <button type="button"
              onClick={() => setCollectTargets(newOrders)}
              disabled={newOrders.length === 0}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {t('lab.collect.allButton', { count: newOrders.length })}
            </button>
            {/* QA-411: "Review Each" removed (it only switched to the New tab). */}
          </div>
        </div>
        {/* QA-408 / QA-413: errors now show per sample inside the dialogs (no raw error here). */}
        <div className="mt-3 flex flex-wrap gap-2">
          {tabs.map((item) => (
            <button type="button"
              key={item.id}
              onClick={() => setTab(item.id)}
              aria-pressed={tab === item.id}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${tab === item.id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {item.emoji ? <span aria-hidden="true">{item.emoji} </span> : null}
              {t('lab.orders.tab', { label: t(`lab.orders.tabs.${item.id}`), count: item.count })}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {filtered.length === 0 ? <EmptyState label={t('lab.orders.empty')} /> : (
          <p className="text-sm text-slate-600">{t('lab.queue.showing', { shown: visibleOrders.length, total: filtered.length })}</p>
        )}

        {visibleOrders.map((sample) => {
          const isCritical = sample.tests.some((test) => criticalItemIds.has(test.itemId));
          const accent = orderCardAccent(sample.priority, isCritical);
          // QA-410: the badge shows the real priority (a critical Routine order was labelled "⚡ STAT").
          const priorityLabel = `${sample.priority === 'Routine' ? '' : '⚡ '}${t(`lab.priority.${sample.priority}`)}`;

          return (
            <article
              key={sample.id}
              className={`relative overflow-hidden rounded-2xl border ${accent.border} ${accent.bg} bg-white p-5 shadow-sm`}
            >
              <span className={`absolute start-0 top-0 h-full w-1.5 ${accent.bar}`} aria-hidden="true" />

              <div className="flex flex-wrap items-center gap-2">
                {/* QA-410: the real order code (was renamed LAB→ORD), the real date (was "Today" on any day),
                    and the recorded source only (was "CeenAiX ePrescription ✅" when missing). */}
                <span className="font-['DM_Mono'] text-sm font-bold text-slate-700" dir="ltr">{sample.orderCode}</span>
                <Pill className={priorityClass[sample.priority]}>{priorityLabel}</Pill>
                <span className="text-xs text-slate-500">
                  {formatLabDayMonth(sample.orderedAt, i18n.language)} · {formatLabTime(sample.orderedAt, i18n.language)}
                </span>
                {sample.sourceLabel ? (
                  <Pill className="bg-slate-100 text-slate-700 ring-slate-200">{sample.sourceLabel}</Pill>
                ) : null}
              </div>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-slate-100">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.orders.patient')}</div>
                  <div className="mt-2 text-base font-bold text-slate-900">{sample.patientName}</div>
                  <div className="text-sm text-slate-600">
                    {formatLabAgeGender(sample.patientAge, sample.patientGender, t)}
                    {sample.bloodType ? (
                      <span> · <span className={`font-bold ${bloodTypeColor(sample.bloodType)}`}>{sample.bloodType}</span></span>
                    ) : null}
                  </div>
                  {sample.insurancePlan ? (
                    <span className={`mt-2 inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ${insurancePillClass(sample.insurancePlan)}`}>
                      {sample.insurancePlan}
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-slate-100">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.orders.doctor')}</div>
                  <div className="mt-2 text-base font-bold text-slate-900">{sample.doctorName ?? '—'}</div>
                  <div className="text-sm text-slate-600">
                    {[sample.doctorSpecialty, sample.clinicName].filter(Boolean).join(' · ')}
                  </div>
                  {/* QA-410: the licence number as recorded, without a "verified ✅" claim. */}
                  {sample.doctorDhaLicense ? (
                    <div className="mt-1 text-xs font-semibold text-slate-600">{t('lab.orders.dhaLicence', { value: sample.doctorDhaLicense })}</div>
                  ) : null}
                </div>
              </div>

              {sample.clinicalNotes ? (
                <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
                  <span className="font-bold">{t('lab.orders.clinicalNotes')}</span> {sample.clinicalNotes}
                </div>
              ) : null}

              {sample.tests.length > 0 ? (
                <div className="mt-4">
                  <div className="mb-2 text-xs font-bold text-slate-700">{t('lab.orders.testsOrdered')}</div>
                  <div className="overflow-x-auto rounded-xl border border-slate-100">
                    <table className="min-w-full text-sm">
                      <thead className="bg-slate-50 text-start text-[11px] uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
                        <tr>
                          <th className="px-3 py-2 text-start">{t('lab.orders.col.test')}</th>
                          <th className="px-3 py-2 text-start">{t('lab.orders.col.loinc')}</th>
                          <th className="px-3 py-2 text-start">{t('lab.orders.col.specimen')}</th>
                          <th className="px-3 py-2 text-start">{t('lab.orders.col.tat')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {sample.tests.map((t) => (
                          <tr key={`${sample.id}-${t.testName}`}>
                            <td className="px-3 py-2 font-semibold text-slate-900">{t.testName}</td>
                            <td className="px-3 py-2 font-['DM_Mono'] text-xs text-indigo-600" dir="ltr">{t.loincCode ?? '—'}</td>
                            <td className="px-3 py-2 text-slate-600">{t.specimen ?? '—'}</td>
                            <td className="px-3 py-2 text-slate-600">{t.targetTat ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                {sample.specimenSummary ? (
                  <span>{t('lab.orders.specimen', { value: sample.specimenSummary })}</span>
                ) : null}
                {/* QA-410: "Fasting: Not required" was shown when nothing was recorded. */}
                <span>
                  {t('lab.orders.fasting', { value: sample.fastingInstructions ?? t('lab.common.notRecorded') })}
                </span>
              </div>

              {sample.preauthStatus ? (
                <div className="mt-3 text-xs">
                  {/* QA-410: the recorded text only (✅ / ⚠️ were guessed from words in it). */}
                  <span className="font-semibold text-slate-700">{t('lab.orders.preauth', { value: sample.preauthStatus })}</span>
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button"
                  onClick={() => setCollectTargets([sample])}
                  disabled={sample.status !== 'ordered'}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sample.status === 'ordered' ? t('lab.collect.button') : t('lab.collect.collected')}
                </button>
                {/* QA-407: label built from text only (was raw HTML with the patient name), no fake barcode. */}
                <button type="button"
                  onClick={() => printTubeLabel(sample, t, i18n.language)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  {t('lab.tubeLabel.button')}
                </button>
                {/* QA-409: "Contact Doctor" was an email with no recipient and the patient's name in the subject.
                    QA-606 (B-L02): an in-app message to the order's own doctor (the database picks the doctor). */}
                {sample.doctorName ? (
                  <button type="button"
                    onClick={() => setContactTarget(sample)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('lab.contactDoctor.button')}
                  </button>
                ) : null}
                {/* QA-406: only before results, with a required reason, in a dialog (was a browser prompt, any stage). */}
                {canRejectLabOrder(sample) ? (
                  <button type="button"
                    onClick={() => setRejectTarget(sample)}
                    className="ms-auto rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {t('lab.reject.button')}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
        {filtered.length > visibleOrders.length ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50"
            >
              {t('lab.queue.showMore', { remaining: filtered.length - visibleOrders.length })}
            </button>
          </div>
        ) : null}
      </div>
      {collectTargets ? (
        <CollectConfirmDialog
          samples={collectTargets}
          markCollected={context.actions.markSampleCollected}
          onClose={() => setCollectTargets(null)}
        />
      ) : null}
      {rejectTarget ? (
        <RejectOrderDialog
          sample={rejectTarget}
          onConfirm={(reason) => context.actions.rejectOrder(rejectTarget.id, reason)}
          onClose={() => setRejectTarget(null)}
        />
      ) : null}
      {contactTarget ? (
        <ContactDoctorDialog
          sample={contactTarget}
          onClose={() => setContactTarget(null)}
          onSent={(conversationId) => {
            setContactTarget(null);
            navigate(`/lab/messages/${conversationId}`);
          }}
        />
      ) : null}
    </div>
  );
};

// ============================================================================
// LAB RESULTS — Hosted-style result entry workspace
// ============================================================================

const LabResultsPage = ({ context }: { context: LabPageContext }) => {
  const samples = context.data?.samples ?? [];
  // QA-619 (Q9): a lab supervisor may correct a released result, as a new recorded version, so a
  // supervisor also sees doctor-reviewed orders here (read-only, with "Correct result").
  const canCorrect = isLabSupervisorRole(context.data?.staff.find((member) => member.isMe)?.roleLabel);
  const candidates = samples.filter((s) => RESULTS_PAGE_STATUSES.includes(s.status) || (canCorrect && s.status === 'reviewed'));
  // QA-402: the queue's "View" opens a sample with ?order=<id>.
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('order') ?? candidates[0]?.id ?? null);
  const selected = candidates.find((s) => s.id === selectedId) ?? candidates[0];
  const [resultDrafts, setResultDrafts] = useState<Record<string, string>>({});
  // QA-415: the flag per test ('' = Auto from the reference range).
  const [flagDrafts, setFlagDrafts] = useState<Record<string, LabResultFlag | ''>>({});
  // QA-608 (B-L03): the instrument per test ('' = not recorded).
  const [instrumentDrafts, setInstrumentDrafts] = useState<Record<string, string>>({});
  const { t: tr, i18n } = useTranslation();
  const [saving, setSaving] = useState<'idle' | 'draft'>('idle');
  const [resultsError, setResultsError] = useState<string | null>(null);
  const [resultsNotice, setResultsNotice] = useState<string | null>(null);
  const isPhone = useIsPhone();
  const [listOpen, setListOpen] = useState(false);
  // QA-421: the sample list showed every sample at once, with no search.
  const [listSearch, setListSearch] = useState('');
  const [listLimit, setListLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const listQuery = normalizeSearchText(listSearch);
  const listMatches = listQuery
    ? candidates.filter((sample) =>
        normalizeSearchText([sample.orderCode, sample.patientName, ...sample.testNames].join(' ')).includes(listQuery)
      )
    : candidates;
  const listShown = listMatches.slice(0, listLimit);
  const meta = context.data?.facilityMeta;

  // Reset the draft buffer when the selected sample changes so values from
  // one patient never leak into another.
  const selectedId2 = selected?.id ?? null;
  useEffect(() => {
    setResultDrafts({});
    setFlagDrafts({});
    setInstrumentDrafts({});
    setResultsError(null);
    setResultsNotice(null);
  }, [selectedId2]);

  const flagChoiceFor = (test: LabPortalSample['tests'][number]) => flagDrafts[test.itemId] ?? initialFlagChoice(test);
  const instrumentFor = (test: LabPortalSample['tests'][number]) => instrumentDrafts[test.itemId] ?? test.equipmentId ?? '';
  const equipment = context.data?.equipment ?? [];
  const qcRuns = context.data?.qcRuns ?? [];
  // QA-416: a released or reviewed order is read-only (the database refuses changes too).
  const isLocked = !!selected && (!!selected.releasedAt || selected.status === 'reviewed');
  const [correcting, setCorrecting] = useState<LabPortalSample['tests'][number] | null>(null);

  const draftFor = (itemId: string, existing: string | null) =>
    resultDrafts[itemId] ?? existing ?? '';

  // QA-415: each changed result is saved with its flag (the lab's choice, or Auto from the range).
  const persistDrafts = async () => {
    if (!selected) return [] as string[];
    const changedIds = new Set([...Object.keys(resultDrafts), ...Object.keys(flagDrafts), ...Object.keys(instrumentDrafts)]);
    const saved: string[] = [];
    for (const test of selected.tests) {
      if (!changedIds.has(test.itemId)) continue;
      const value = draftFor(test.itemId, test.resultValue).trim();
      if (!value) continue;
      const choice = flagChoiceFor(test);
      await context.actions.recordItemResult({
        itemId: test.itemId,
        resultValue: value,
        resultUnit: test.resultUnit,
        flag: choice === '' ? null : choice,
        equipmentId: instrumentFor(test) || null,
      });
      saved.push(test.itemId);
    }
    if (saved.length > 0) context.refresh();
    return saved;
  };

  const handleSaveDraft = async () => {
    if (!selected) return;
    setResultsError(null);
    setResultsNotice(null);
    // QA-419: emptying a saved result was skipped without a word. A saved result can't be
    // emptied (the database needs a value), so say so and save nothing.
    const cleared = selected.tests.filter(
      (test) => (test.resultValue ?? '').trim() !== '' && test.itemId in resultDrafts && resultDrafts[test.itemId].trim() === ''
    );
    if (cleared.length > 0) {
      setResultsError(tr('lab.resultsRelease.cannotClear', { tests: cleared.map((test) => test.testName).join(', ') }));
      return;
    }
    // QA-608: an instrument is saved with its result, so a test without a value can't take one yet.
    const instrumentOnly = selected.tests.filter(
      (test) => test.itemId in instrumentDrafts && draftFor(test.itemId, test.resultValue).trim() === ''
    );
    if (instrumentOnly.length > 0) {
      setResultsError(tr('lab.resultInstrument.needsValue', { tests: instrumentOnly.map((test) => test.testName).join(', ') }));
      return;
    }
    setSaving('draft');
    try {
      const saved = await persistDrafts();
      setResultsNotice(saved.length > 0 ? tr('lab.resultsRelease.saved', { count: saved.length }) : tr('lab.resultsRelease.nothingToSave'));
      if (saved.length > 0) {
        setResultDrafts({});
        setFlagDrafts({});
        setInstrumentDrafts({});
      }
    } catch (error) {
      setResultsError(labActionErrorMessage(error, tr));
    } finally {
      setSaving('idle');
    }
  };

  // QA-417: one honest "Release results" (the two buttons did the same thing; "verified" and
  // "the doctor will be notified" were not true: release notifies the patient). It needs the
  // results saved first and opens the same confirmation as the queue (QA-396).
  const criticalItemIds = pendingCriticalItemIds(context.data?.criticalValues ?? []);
  const pendingCriticalTests = (selected?.tests ?? []).filter((test) => criticalItemIds.has(test.itemId)).map((test) => test.testName);
  const hasUnsaved =
    Object.keys(resultDrafts).length > 0 || Object.keys(flagDrafts).length > 0 || Object.keys(instrumentDrafts).length > 0;
  const block = selected ? releaseBlock(selected, criticalItemIds) : null;
  const releaseHint = hasUnsaved ? tr('lab.resultsRelease.saveFirst') : block ? tr(`lab.release.block.${block}`) : null;
  const [releaseOpen, setReleaseOpen] = useState(false);

  if (!selected) {
    return (
      <div className="h-full overflow-y-auto p-5">
        <EmptyState label={tr('lab.resultsPage.empty')} />
      </div>
    );
  }

  // QA-423: on a phone the 256 px side list and the workspace did not fit. The list folds away
  // behind a "Change sample" button above a one-column workspace.
  const showList = !isPhone || listOpen;
  return (
    <div className={isPhone ? 'h-full overflow-y-auto' : 'flex h-full overflow-hidden'}>
      {isPhone ? (
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <div className="min-w-0">
            <div className="font-['DM_Mono'] text-xs font-bold text-slate-700" dir="ltr">{selected.orderCode}</div>
            <div className="truncate text-sm font-semibold text-slate-900">{selected.patientName}</div>
          </div>
          <button
            type="button"
            onClick={() => setListOpen((open) => !open)}
            aria-expanded={listOpen}
            aria-controls="lab-results-sample-list"
            className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            {listOpen ? tr('lab.resultsPage.hideSamples') : tr('lab.resultsPage.changeSample')}
          </button>
        </div>
      ) : null}
      {/* Sample list */}
      {showList ? (
      <aside
        id="lab-results-sample-list"
        className={isPhone ? 'w-full border-b border-slate-200 bg-white p-3' : 'w-64 shrink-0 overflow-y-auto border-e border-slate-200 bg-white p-3'}
      >
        <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{tr('lab.resultsPage.samples')}</div>
        <input
          type="search"
          value={listSearch}
          onChange={(event) => {
            setListSearch(event.target.value);
            setListLimit(LAB_QUEUE_PAGE_SIZE);
          }}
          aria-label={tr('lab.resultsList.searchLabel')}
          placeholder={tr('lab.resultsList.searchPlaceholder')}
          className="mb-2 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
        />
        <p className="mb-2 text-[11px] text-slate-500">
          {tr('lab.queue.showing', { shown: listShown.length, total: listMatches.length })}
        </p>
        <div className="space-y-1.5">
          {listShown.map((s) => (
            <button type="button"
              key={s.id}
              onClick={() => {
                setSelectedId(s.id);
                setListOpen(false);
              }}
              className={`w-full rounded-lg p-2 text-start transition ${selectedId === s.id || (!selectedId && s.id === candidates[0]?.id) ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'hover:bg-slate-50'}`}
            >
              <div className="font-['DM_Mono'] text-xs font-bold text-slate-700" dir="ltr">{s.orderCode}</div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900">{s.patientName}</div>
              {/* QA-419: the real stage (QA-399), and "critical" only while the doctor has not been told. */}
              <Pill className={`mt-1 ${sampleStageBadge[sampleStage(s)]}`}>{tr(`lab.stage.${sampleStage(s)}`)}</Pill>
              {s.tests.some((test) => criticalItemIds.has(test.itemId)) ? (
                <Pill className="mt-1 ms-1 bg-red-100 text-red-700 ring-red-200">⚠️ {tr('lab.stage.criticalPending')}</Pill>
              ) : null}
            </button>
          ))}
        </div>
        {listMatches.length > listShown.length ? (
          <button
            type="button"
            onClick={() => setListLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
            className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {tr('lab.queue.showMore', { remaining: listMatches.length - listShown.length })}
          </button>
        ) : null}
      </aside>
      ) : null}

      {/* Main: result entry workspace */}
      <div className={isPhone ? 'bg-slate-50 p-3' : 'flex-1 overflow-y-auto bg-slate-50 p-5'}>
        <div className="grid gap-4 xl:grid-cols-[320px,1fr]">
          {/* Patient panel */}
          <div className="space-y-4">
            <SectionCard>
              <h2 className="font-['Plus_Jakarta_Sans'] text-xl font-bold text-slate-900">{selected.patientName}</h2>
              <p className="text-sm text-slate-500">
                {/* QA-418: no made-up "PT-xxx" patient number. */}
                {formatLabAgeGender(selected.patientAge, selected.patientGender, tr)}{selected.bloodType ? ` · ${selected.bloodType}` : ''}
              </p>
              {selected.insurancePlan ? <p className="mt-1 text-xs text-slate-500">{selected.insurancePlan}</p> : null}
            </SectionCard>
            <SectionCard>
              <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{tr('lab.resultsPage.sampleInfo')}</div>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt className="text-slate-500">{tr('lab.resultsPage.sampleId')}</dt><dd className="font-['DM_Mono'] font-bold text-slate-900" dir="ltr">{selected.orderCode}</dd></div>
                {/* QA-418: the recorded specimen (was always "Venous blood — EDTA + SST"). */}
                <div className="flex justify-between"><dt className="text-slate-500">{tr('lab.resultsPage.type')}</dt><dd className="text-slate-700">{selected.specimenSummary ?? tr('lab.common.notRecorded')}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">{tr('lab.resultsPage.collected')}</dt><dd className="text-slate-700">{formatLabTime(selected.collectedAt, i18n.language)}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">{tr('lab.resultsPage.received')}</dt><dd className="text-slate-700">{selected.receivedAt ? formatLabTime(selected.receivedAt, i18n.language) : tr('lab.common.notRecorded')}</dd></div>
              </dl>
            </SectionCard>
            <SectionCard>
              <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{tr('lab.resultsPage.doctor')}</div>
              <p className="font-bold text-slate-900">{selected.doctorName ?? '—'}</p>
              <p className="text-sm text-slate-600">{[selected.doctorSpecialty, selected.clinicName].filter(Boolean).join(' · ')}</p>
              {selected.doctorDhaLicense ? (
                <p className="mt-1 text-xs text-slate-600">{tr('lab.orders.dhaLicence', { value: selected.doctorDhaLicense })}</p>
              ) : null}
              {selected.clinicalNotes ? (
                <p className="mt-3 rounded-lg bg-blue-50 p-3 text-xs text-blue-900">{selected.clinicalNotes}</p>
              ) : null}
            </SectionCard>
            <SectionCard>
              <div className="mb-2 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{tr('lab.resultsPage.testsOrdered')}</div>
              <div className="space-y-2">
                {selected.tests.map((t) => (
                  <div key={`order-${t.testName}`} className="rounded-lg bg-slate-50 p-2">
                    <div className="font-bold text-sm text-slate-900">{t.testName}</div>
                    {t.loincCode ? (
                      <div className="font-['DM_Mono'] text-[10px] text-slate-500" dir="ltr">{t.loincCode}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          {/* Right: result entry */}
          <div className="space-y-4">
            {/* QA-418 removed an instrument picker that was saved nowhere and a fixed "QC PASS" line.
                QA-608 (B-L03): each test below records its instrument, with that instrument's real QC status. */}

            <SectionCard>
              <div className="mb-3">
                <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{tr('lab.resultsPage.entryTitle')}</h2>
                <p className="text-sm text-slate-500">{selected.patientName} · {selected.orderCode}</p>
              </div>
              {isLocked ? (
                <p role="status" className="mb-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800">
                  {selected.releasedAt
                    ? tr('lab.resultsLocked.released', {
                        date: formatLabDayMonth(selected.releasedAt, i18n.language),
                        time: formatLabTime(selected.releasedAt, i18n.language),
                      })
                    : tr('lab.resultsLocked.reviewed')}
                </p>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                {selected.tests.map((t) => (
                  <div key={`entry-${t.itemId}`} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="font-bold text-sm text-slate-900">{t.testName}</div>
                    <div className="font-['DM_Mono'] text-[10px] text-slate-500">{tr('lab.resultsPage.loinc', { code: t.loincCode ?? '—' })}</div>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={draftFor(t.itemId, t.resultValue)}
                        onChange={(event) =>
                          setResultDrafts((current) => ({
                            ...current,
                            [t.itemId]: event.target.value,
                          }))
                        }
                        placeholder={tr('lab.resultsPage.valuePlaceholder')}
                        disabled={isLocked}
                        aria-label={tr('lab.resultFlag.valueLabel', { test: t.testName })}
                        maxLength={FORM_FIELD_LIMITS.shortText}
                        className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm"
                      />
                      <span className="text-xs text-slate-500">{t.resultUnit ?? '—'}</span>
                    </div>
                    <div className="mt-1.5 text-[10px] text-slate-500">{tr('lab.resultsPage.reference', { range: t.referenceText ?? '—' })}</div>
                    <ResultInstrumentPicker
                      testName={t.testName}
                      value={instrumentFor(t)}
                      options={resultInstrumentOptions(equipment, t.equipmentId)}
                      qcRuns={qcRuns}
                      disabled={isLocked}
                      onChange={(next) =>
                        setInstrumentDrafts((current) => {
                          const rest = Object.fromEntries(Object.entries(current).filter(([itemId]) => itemId !== t.itemId));
                          return next === (t.equipmentId ?? '') ? rest : { ...rest, [t.itemId]: next };
                        })
                      }
                    />
                    {(() => {
                      const choice = flagChoiceFor(t);
                      const auto = autoResultFlag(draftFor(t.itemId, t.resultValue), t);
                      const effective = choice === '' ? auto : choice;
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <select
                            aria-label={tr('lab.resultFlag.label', { test: t.testName })}
                            disabled={isLocked}
                            value={choice}
                            onChange={(event) =>
                              setFlagDrafts((current) => ({ ...current, [t.itemId]: event.target.value as LabResultFlag | '' }))
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                          >
                            <option value="">{tr('lab.resultFlag.auto')}</option>
                            {RESULT_FLAG_CHOICES.map((flag) => (
                              <option key={flag} value={flag}>{tr(`lab.resultFlag.flag.${flag}`)}</option>
                            ))}
                          </select>
                          {effective ? (
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${resultFlagTone[effective]}`}>
                              {tr(`lab.resultFlag.flag.${effective}`)}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">{tr('lab.resultFlag.none')}</span>
                          )}
                        </div>
                      );
                    })()}
                    <ResultCorrectionNote test={t} />
                    {isLocked && canCorrect && (t.resultValue ?? '').trim() !== '' ? (
                      <button
                        type="button"
                        data-testid="correct-result"
                        onClick={() => setCorrecting(t)}
                        className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-50"
                      >
                        {tr('lab.resultCorrection.button')}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-xs text-slate-500">{tr('lab.resultsPage.abnormal')}</div><div className="font-bold text-slate-900">{tr('lab.resultsPage.flaggedCount', { flagged: selected.tests.filter((test) => test.isAbnormal).length, total: selected.tests.length })}</div></div>
                {/* QA-419: the critical results still waiting for the doctor to be told (was any critical result, forever). */}
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-xs text-slate-500">{tr('lab.resultsPage.critical')}</div>
                  <div className="font-bold text-slate-900">
                    {pendingCriticalTests.length > 0
                      ? tr('lab.resultsRelease.criticalWaiting', { tests: pendingCriticalTests.join(', ') })
                      : tr('lab.resultsRelease.noCriticalWaiting')}
                  </div>
                </div>
              </div>
            </SectionCard>

            <SectionCard>
              <div className="mb-3 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{tr('lab.resultsPage.signOff')}</div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg bg-slate-50 p-3 text-sm">
                  <div className="text-xs text-slate-500">{tr('lab.resultsPage.technician')}</div>
                  <div className="font-bold text-slate-900">
                    {[selected.technicianName ?? meta?.technicianName ?? tr('lab.queue.notAssigned'), meta?.technicianCredentials].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
              {resultsError ? (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700" role="alert">
                  {resultsError}
                </div>
              ) : null}
              {resultsNotice ? (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                  {resultsNotice}
                </div>
              ) : null}
              {isLocked ? null : (
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button"
                  onClick={() => void handleSaveDraft()}
                  disabled={saving !== 'idle'}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving === 'draft' ? tr('lab.resultsRelease.saving') : tr('lab.resultsRelease.save')}
                </button>
                <button type="button"
                  onClick={() => setReleaseOpen(true)}
                  disabled={saving !== 'idle' || releaseHint !== null}
                  aria-describedby={releaseHint ? 'lab-results-release-hint' : undefined}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {tr('lab.resultsRelease.button')}
                </button>
                {releaseHint ? (
                  <p id="lab-results-release-hint" className="basis-full text-end text-xs text-slate-500">{releaseHint}</p>
                ) : null}
              </div>
              )}
            </SectionCard>
          </div>
        </div>
      </div>
      {correcting ? (
        <CorrectResultDialog
          key={correcting.itemId}
          test={correcting}
          onClose={() => setCorrecting(null)}
          onSaved={() => {
            setCorrecting(null);
            setResultsNotice(tr('lab.resultCorrection.saved'));
            context.refresh();
          }}
        />
      ) : null}
      {releaseOpen ? (
        <ReleaseConfirmDialog
          samples={[selected]}
          release={context.actions.releaseOrder}
          onClose={() => setReleaseOpen(false)}
        />
      ) : null}
    </div>
  );
};

// ============================================================================
// QUALITY CONTROL
// ============================================================================

const QualityControlView = ({ context }: { context: LabPageContext }) => {
  const { t, i18n } = useTranslation();
  const [reviewRun, setReviewRun] = useState<LabPortalQcRun | null>(null);
  const data = context.data;
  const runs = data?.qcRuns ?? [];
  // QA-427: the cards count today's runs in Dubai time (they counted the newest 24 runs), the
  // warning card counts warning runs (it was labelled "Maintenance"), and instruments in
  // maintenance come from the equipment list.
  const todayKey = clinicTodayKey();
  const todayRuns = runs.filter((r) => calendarDayKeyInTimeZone(r.runAt, CLINIC_TIME_ZONE) === todayKey);
  const passed = todayRuns.filter((r) => r.status === 'passed').length;
  const warnings = todayRuns.filter((r) => r.status === 'warning').length;
  const failures = todayRuns.filter((r) => r.status === 'failed').length;
  const unreviewedFailures = runs.filter((r) => r.status === 'failed' && !r.reviewedAt).length;
  const labInMaintenance = (data?.equipment ?? []).filter((e) => e.department === 'laboratory' && e.status === 'maintenance');
  const labMaintenance = labInMaintenance[0];
  const [runLimit, setRunLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const shownRuns = runs.slice(0, runLimit);
  const labInstruments = (data?.equipment ?? [])
    .filter((e) => e.department === 'laboratory')
    .map((e) => e.name);
  const [showQcRunModal, setShowQcRunModal] = useState(false);
  const isPhone = useIsPhone();
  const lastRun = runs[0];

  // QA-429: dates and times in Dubai time and the page language, words translated.
  const runWhen = (value: string) =>
    t('lab.qcPage.when', { date: formatLabDayMonth(value, i18n.language), time: formatLabTime(value, i18n.language) });
  const levelText = (label: string) => {
    const match = /^Level (\d+)$/.exec(label);
    return match ? t('lab.qcLog.levelOption', { count: Number(match[1]) }) : label;
  };
  const resultBadge = (run: LabPortalQcRun) => (
    <>
      <Pill className={
        run.status === 'passed'
          ? 'bg-emerald-100 text-emerald-700 ring-emerald-200'
          : run.status === 'failed'
          ? 'bg-rose-100 text-rose-700 ring-rose-200'
          : 'bg-amber-100 text-amber-700 ring-amber-200'
      }>
        {t(`lab.qcPage.result.${run.status}`)}
      </Pill>
      {/* A label typed by hand (not one of the three standard ones) is shown as recorded. */}
      {!Object.values(QC_RESULT_LABEL).includes(run.resultLabel) ? (
        <div className="mt-1 text-xs text-slate-500">{run.resultLabel}</div>
      ) : null}
      {/* QA-428: the measured value, target and SD are saved and shown. */}
      {run.resultValue !== null ? (
        <div className="mt-1 text-xs text-slate-500">
          {t('lab.qcLog.measured', {
            value: formatLocaleDigits(run.resultValue, i18n.language),
            unit: run.unit ?? '',
          }).trim()}
          {run.targetValue !== null
            ? ` · ${t(run.sdValue !== null ? 'lab.qcLog.targetSd' : 'lab.qcLog.targetOnly', {
                target: formatLocaleDigits(run.targetValue, i18n.language),
                sd: run.sdValue !== null ? formatLocaleDigits(run.sdValue, i18n.language) : '',
              })}`
            : ''}
        </div>
      ) : null}
    </>
  );
  const runAction = (run: LabPortalQcRun) =>
    // QA-425: a failed run is reviewed once, with the corrective action recorded.
    run.status === 'failed' ? (
      run.reviewedAt ? (
        <div className="text-xs">
          <div className="font-bold text-slate-700">
            {t('lab.qcReview.reviewedOn', {
              date: formatLabDayMonth(run.reviewedAt, i18n.language),
              time: formatLabTime(run.reviewedAt, i18n.language),
            })}
            {run.failureAction ? ` · ${t(`lab.qcReview.actions.${run.failureAction}`)}` : ''}
          </div>
          {run.failureNotes ? <div className="text-slate-500">{run.failureNotes}</div> : null}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setReviewRun(run)}
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100"
        >
          {t('lab.qcReview.button')}
        </button>
      )
    ) : run.status === 'warning' ? (
      <Link to="/lab/equipment" className="text-xs font-bold text-amber-700">
        {t('lab.qcPage.viewLog')}
      </Link>
    ) : (
      // QA-426: "Levey-Jennings" linked to Analytics, which has no such chart.
      <span className="text-xs text-slate-400">—</span>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-bold text-slate-500">
          {lastRun
            ? t('lab.qcPage.lastRun', {
                when: runWhen(lastRun.runAt),
                department: t(`lab.qcPage.department.${lastRun.department}`),
                result: t(`lab.qcPage.result.${lastRun.status}`),
              })
            : t('lab.qcPage.noRuns')}
        </div>
        <button
          type="button"
          onClick={() => setShowQcRunModal(true)}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
        >
          {t('lab.qcLog.open')}
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <SectionCard className="border-emerald-200 bg-emerald-50">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-600 rtl:tracking-normal">{t('lab.qcPage.passedToday')}</div>
          <div className="mt-2 font-['Plus_Jakarta_Sans'] text-3xl font-bold text-emerald-800">
            {t('lab.qcPage.ofTotal', { count: passed, total: todayRuns.length })}
          </div>
        </SectionCard>
        <SectionCard className="border-amber-200 bg-amber-50">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-700 rtl:tracking-normal">{t('lab.qcPage.warningsToday')}</div>
          <div className="mt-2 font-['Plus_Jakarta_Sans'] text-3xl font-bold text-amber-900">{t('lab.qcPage.number', { count: warnings })}</div>
          <div className="mt-2 text-xs text-amber-800">
            {t('lab.qcPage.inMaintenance', { count: labInMaintenance.length })}
          </div>
        </SectionCard>
        <SectionCard className="border-rose-200 bg-rose-50">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-rose-600 rtl:tracking-normal">{t('lab.qcPage.failedToday')}</div>
          <div className="mt-2 font-['Plus_Jakarta_Sans'] text-3xl font-bold text-rose-800">{t('lab.qcPage.number', { count: failures })}</div>
          {/* QA-426: "No QC failures today ✅" showed even with failures. */}
          <div className="mt-2 text-xs text-rose-700">
            {unreviewedFailures === 0 ? t('lab.qcPage.noFailures') : t('lab.qcPage.failuresToReview', { count: unreviewedFailures })}
          </div>
        </SectionCard>
      </div>

      {labMaintenance ? (
        <SectionCard className="border-amber-200 bg-amber-50">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-amber-950">
            {t('lab.qcPage.underMaintenance', { name: labMaintenance.name, type: labMaintenance.equipmentType })}
          </h2>
          {/* QA-426: only what is recorded (the ETA, reason and "rerouted to Sysmex CA-600 ✅" were fixed text). */}
          {labMaintenance.maintenanceDueAt ? (
            <p className="mt-1 text-sm text-amber-800">
              {t('lab.qcPage.maintenanceDue', {
                date: formatLabDayMonth(labMaintenance.maintenanceDueAt, i18n.language),
                time: formatLabTime(labMaintenance.maintenanceDueAt, i18n.language),
              })}
            </p>
          ) : null}
          {labMaintenance.alert ? <p className="mt-1 text-sm text-amber-800">{labMaintenance.alert}</p> : null}
          <Link
            to="/lab/equipment"
            className="mt-3 inline-flex rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100"
          >
            {t('lab.qcPage.maintenanceLog')}
          </Link>
        </SectionCard>
      ) : null}

      <SectionCard>
        <h2 className="mb-1 font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.qcPage.runsTitle')}</h2>
        <p className="mb-3 text-xs text-slate-500">{t('lab.queue.showing', { shown: shownRuns.length, total: runs.length })}</p>
        {/* QA-467: an empty QC log showed only the table headers. */}
        {runs.length === 0 ? (
          <EmptyState label={t('lab.emptyStates.qcRuns', { action: t('lab.qcLog.open') })} />
        ) : isPhone ? (
          // QA-429: on a phone each run is a card (the 7-column table ran off the screen).
          <ul className="space-y-2">
            {shownRuns.map((run) => (
              <li key={run.id} className="rounded-xl border border-slate-100 bg-white p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{run.instrumentName}</div>
                    <div className="text-xs text-slate-500">
                      {runWhen(run.runAt)} · {t(`lab.qcPage.department.${run.department}`)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {t('lab.qcPage.lotLevel', { lot: run.lotNumber, level: levelText(run.levelLabel) })}
                    </div>
                  </div>
                  <div>{resultBadge(run)}</div>
                </div>
                <div className="mt-2">{runAction(run)}</div>
              </li>
            ))}
          </ul>
        ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-start text-[11px] uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
              <tr>
                {(['time', 'department', 'instrument', 'lot', 'level', 'result', 'action'] as const).map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 text-start">
                    {t(`lab.qcPage.columns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {shownRuns.map((run) => (
                <tr key={run.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-500">{runWhen(run.runAt)}</td>
                  {/* QA-426: every lab run was labelled "Chemistry". */}
                  <td className="px-3 py-2 text-slate-600">{t(`lab.qcPage.department.${run.department}`)}</td>
                  <td className="px-3 py-2 font-semibold text-slate-900">{run.instrumentName}</td>
                  <td className="px-3 py-2 font-['DM_Mono'] text-xs text-slate-500">{run.lotNumber}</td>
                  <td className="px-3 py-2 text-slate-600">{levelText(run.levelLabel)}</td>
                  <td className="px-3 py-2">{resultBadge(run)}</td>
                  <td className="px-3 py-2 text-slate-600">{runAction(run)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        {runs.length > shownRuns.length ? (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setRunLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t('lab.queue.showMore', { remaining: runs.length - shownRuns.length })}
            </button>
          </div>
        ) : null}
      </SectionCard>

      {reviewRun ? (
        <QcReviewDialog
          run={reviewRun}
          onConfirm={(input) => context.actions.reviewQcFailure({ runId: reviewRun.id, ...input })}
          onClose={() => setReviewRun(null)}
        />
      ) : null}

      {showQcRunModal ? (
        <QcLogDialog
          instruments={labInstruments}
          onConfirm={(input) => context.actions.logQcRun(input)}
          onClose={() => setShowQcRunModal(false)}
        />
      ) : null}
    </div>
  );
};

// ============================================================================
// IMAGING QUEUE
// ============================================================================

// QA-438: the status filter is translated; the modality filter lists the modalities in the data
// (the fixed list had "USS", "MAMMO" and "PET" while studies are "Ultrasound", "X-Ray"…).
const IMAGING_STATUS_TABS = ['all', 'scanning', 'report_pending', 'scheduled', 'complete'] as const;
type ImagingStatusTab = (typeof IMAGING_STATUS_TABS)[number];
const ALL_MODALITIES = 'all';

const ImagingQueueView = ({ context }: { context: LabPageContext }) => {
  const { t, i18n } = useTranslation();
  const studies = useMemo(
    () => (context.data?.imagingStudies ?? []).filter((study) => !study.isDeleted && study.status !== 'rejected'),
    [context.data?.imagingStudies],
  );
  const [modalityFilter, setModalityFilter] = useState<string>(ALL_MODALITIES);
  const [statusFilter, setStatusFilter] = useState<ImagingStatusTab>('all');
  const modalities = useMemo(
    () => [...new Set(studies.map((s) => s.modality))].sort((a, b) => a.localeCompare(b)),
    [studies],
  );

  const filtered = useMemo(() => {
    return studies.filter((s) => {
      if (modalityFilter !== ALL_MODALITIES && s.modality !== modalityFilter) return false;
      if (statusFilter === 'scanning' && s.status !== 'scanning') return false;
      if (statusFilter === 'report_pending' && s.status !== 'report_pending') return false;
      if (statusFilter === 'scheduled' && s.status !== 'scheduled' && s.status !== 'ordered') return false;
      if (statusFilter === 'complete' && s.status !== 'released' && s.status !== 'reported') return false;
      return true;
    });
  }, [studies, modalityFilter, statusFilter]);

  const active = filtered.filter((s) => s.status === 'scanning');
  const reportPending = filtered.filter((s) => s.status === 'report_pending');
  const scheduled = filtered.filter((s) => s.status === 'scheduled' || s.status === 'ordered');
  const released = filtered.filter((s) => s.status === 'released' || s.status === 'reported');
  // QA-436: "today" is today in Dubai time (it counted every study ever), and the done list
  // shows 50 at a time.
  const todayKey = clinicTodayKey();
  const studiesToday = studies.filter(
    (s) => s.scheduledAt && calendarDayKeyInTimeZone(s.scheduledAt, CLINIC_TIME_ZONE) === todayKey,
  ).length;
  const [releasedLimit, setReleasedLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const shownReleased = released.slice(0, releasedLimit);

  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="space-y-4 p-5">
        <div>
          <h1 className="font-['Plus_Jakarta_Sans'] text-2xl font-bold text-slate-900">
            {t('lab.imagingQueue.title', { date: formatLabDayMonth(new Date().toISOString(), i18n.language) })}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('lab.imagingQueue.summary', {
              today: studiesToday,
              scanning: active.length,
              pending: reportPending.length,
              scheduled: scheduled.length,
            })}
          </p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t('lab.imagingQueue.modalityFilter')}>
          {[ALL_MODALITIES, ...modalities].map((m) => (
            <button type="button"
              key={m}
              onClick={() => setModalityFilter(m)}
              aria-pressed={modalityFilter === m}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${modalityFilter === m ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
            >
              {m === ALL_MODALITIES ? t('lab.imagingQueue.allModalities') : m}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t('lab.imagingQueue.statusFilter')}>
          {IMAGING_STATUS_TABS.map((s) => (
            <button type="button"
              key={s}
              onClick={() => setStatusFilter(s)}
              aria-pressed={statusFilter === s}
              className={`rounded-lg px-3 py-2 text-xs font-bold ${statusFilter === s ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
            >
              {t(`lab.imagingQueue.status.${s}`)}
            </button>
          ))}
        </div>

        {/* QA-467: the page showed nothing under the filters when no study matched. */}
        {filtered.length === 0 ? (
          <div data-testid="imaging-queue-empty">
            <EmptyState label={studies.length === 0 ? t('lab.emptyStates.imagingNone') : t('lab.emptyStates.imagingFiltered')}>
              {studies.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setModalityFilter(ALL_MODALITIES);
                    setStatusFilter('all');
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  {t('lab.queue.reset')}
                </button>
              ) : null}
            </EmptyState>
          </div>
        ) : null}

        {active.length > 0 ? (
          <SectionCard>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[10px] font-black uppercase tracking-[0.22em] text-blue-700 rtl:tracking-normal">{t('lab.imagingQueue.sections.active')}</h2>
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">{active.length}</span>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {active.map((study) => (
                <article key={study.id} className="rounded-2xl bg-blue-50 p-4 ring-1 ring-blue-100">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-blue-700">{study.modality}</span>
                    <span className="font-['DM_Mono'] text-xs text-slate-500">{study.accession}</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-slate-900">{study.patientName}</h3>
                      <p className="text-sm text-slate-500">{formatLabAgeGender(study.patientAge, study.patientGender, t)}</p>
                    </div>
                    <div className="font-['DM_Mono'] text-2xl font-bold text-blue-700">{study.progressPercent}%</div>
                  </div>
                  <div className="mt-3">
                    <ProgressMeter value={study.progressPercent} tone="accent-blue-500" />
                  </div>
                  <p className="mt-2 text-sm font-semibold text-slate-700">{study.studyName}</p>
                  {/* QA-436: "~… remaining" came from a stored number; the room only when recorded. */}
                  {study.room ? <p className="mt-1 text-xs text-slate-500">{study.room}</p> : null}
                  <Pill className="mt-2 bg-blue-100 text-blue-700 ring-blue-200">{t('lab.imagingQueue.status.scanning')}</Pill>
                </article>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {reportPending.length > 0 ? (
          <SectionCard>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[10px] font-black uppercase tracking-[0.22em] text-orange-700 rtl:tracking-normal">{t('lab.imagingQueue.sections.reportPending')}</h2>
              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-700">{reportPending.length}</span>
            </div>
            <div className="space-y-3">
              {reportPending.map((study) => {
                return (
                  <div key={study.id} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm">
                    <div>
                      <div className="text-xs font-bold text-slate-700">{study.modality}</div>
                      <div className="font-bold text-slate-900">{study.patientName}</div>
                      <div className="text-xs text-slate-500">{study.studyName}</div>
                      <div className="text-xs text-slate-500">{study.doctorName}</div>
                    </div>
                    {/* QA-436: "overdue" 🔴 came from a stored number, not the time waited. */}
                    {study.tatMinutes !== null ? (
                      <div className="text-xs font-bold text-slate-600">{formatLabTat(study.tatMinutes, t)}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </SectionCard>
        ) : null}

        {scheduled.length > 0 ? (
          <SectionCard>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[10px] font-black uppercase tracking-[0.22em] text-cyan-700 rtl:tracking-normal">{t('lab.imagingQueue.sections.scheduled')}</h2>
              <span className="rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-bold text-cyan-700">{scheduled.length}</span>
            </div>
            <div className="space-y-3">
              {scheduled.map((study) => (
                <div key={study.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-700">{study.modality}</div>
                    <div className="text-xs font-bold text-slate-600">
                      {study.scheduledAt
                        ? `${formatLabDayMonth(study.scheduledAt, i18n.language)} · ${formatLabTime(study.scheduledAt, i18n.language)}`
                        : '—'}
                    </div>
                  </div>
                  <div className="mt-1 font-bold text-slate-900">{study.patientName}</div>
                  <div className="text-xs text-slate-600">{study.studyName}</div>
                  {study.alerts && study.alerts.length > 0 ? <div className="mt-1 text-xs text-amber-700">⚠️ {study.alerts[0]}</div> : null}
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {released.length > 0 ? (
          <SectionCard>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-700 rtl:tracking-normal">{t('lab.imagingQueue.sections.done')}</h2>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">{released.length}</span>
            </div>
            <div className="space-y-3">
              {shownReleased.map((study) => (
                <div key={study.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                  <div className="text-xs font-bold text-slate-700">{study.modality}<span className="ms-2 text-emerald-700">✅ {t(study.status === 'released' ? 'lab.imagingQueue.released' : 'lab.imagingQueue.reported')}</span></div>
                  <div className="mt-1 font-bold text-slate-900">{study.patientName}</div>
                  <div className="text-xs text-slate-600">{study.studyName}</div>
                </div>
              ))}
            </div>
            {released.length > shownReleased.length ? (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => setReleasedLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  {t('lab.queue.showMore', { remaining: released.length - shownReleased.length })}
                </button>
              </div>
            ) : null}
          </SectionCard>
        ) : null}
      </div>
    </div>
  );
};

// ============================================================================
// IMAGING ORDERS
// ============================================================================

type ImagingOrderTab = 'new' | 'scheduled' | 'active' | 'completed' | 'rejected' | 'all';

const ImagingOrdersPage = ({ context }: { context: LabPageContext }) => {
  const { t, i18n } = useTranslation();
  const allStudies = useMemo(() => context.data?.imagingStudies ?? [], [context.data?.imagingStudies]);
  const studies = useMemo(
    () => allStudies.filter((study) => !study.isDeleted && study.status !== 'rejected'),
    [allStudies],
  );
  const rejectedStudies = useMemo(
    () => allStudies.filter((study) => study.isDeleted || study.status === 'rejected'),
    [allStudies],
  );
  const [tab, setTab] = useState<ImagingOrderTab>('new');
  // QA-436: 50 at a time (every order was drawn at once).
  const [orderLimit, setOrderLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyStudyId, setBusyStudyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<LabPortalImagingStudy | null>(null);

  const counts = {
    new: studies.filter((s) => s.status === 'ordered').length,
    scheduled: studies.filter((s) => s.status === 'scheduled').length,
    active: studies.filter((s) => s.status === 'scanning').length,
    completed: studies.filter((s) => s.status === 'released' || s.status === 'reported').length,
    rejected: rejectedStudies.length,
    all: allStudies.length,
  };

  const tabs: Array<{ id: ImagingOrderTab; label: string; emoji: string; count: number }> = [
    { id: 'new', emoji: '📬', label: t('lab.imagingOrders.tabs.new'), count: counts.new },
    { id: 'scheduled', emoji: '⏳', label: t('lab.imagingOrders.tabs.scheduled'), count: counts.scheduled },
    { id: 'active', emoji: '🔄', label: t('lab.imagingOrders.tabs.active'), count: counts.active },
    { id: 'completed', emoji: '✅', label: t('lab.imagingOrders.tabs.completed'), count: counts.completed },
    { id: 'rejected', emoji: '❌', label: t('lab.imagingOrders.tabs.rejected'), count: counts.rejected },
    { id: 'all', emoji: '', label: t('lab.imagingOrders.tabs.all'), count: counts.all },
  ];

  const filtered = useMemo(() => {
    if (tab === 'new') return studies.filter((s) => s.status === 'ordered');
    if (tab === 'scheduled') return studies.filter((s) => s.status === 'scheduled');
    if (tab === 'active') return studies.filter((s) => s.status === 'scanning');
    if (tab === 'completed') return studies.filter((s) => s.status === 'released' || s.status === 'reported');
    if (tab === 'rejected') return rejectedStudies;
    return allStudies;
  }, [allStudies, rejectedStudies, studies, tab]);

  // QA-432: open orders (new or scheduled) with a recorded pre-auth status. The count was
  // "for demo": scheduled studies only, so new orders needing pre-auth were left out.
  const preAuthCount = studies.filter(
    (s) => (s.status === 'ordered' || s.status === 'scheduled') && Boolean(s.preauthStatus?.trim()),
  ).length;

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            {t('lab.imagingOrders.preauthOpen', { count: preAuthCount })}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {tabs.map((tabItem) => (
            <button type="button"
              key={tabItem.id}
              onClick={() => {
                setTab(tabItem.id);
                setOrderLimit(LAB_QUEUE_PAGE_SIZE);
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${tab === tabItem.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {tabItem.emoji ? `${tabItem.emoji} ` : ''}{t('lab.orders.tab', { label: tabItem.label, count: tabItem.count })}
            </button>
          ))}
        </div>
        {actionError ? (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700" role="alert">
            {actionError}
          </div>
        ) : null}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {filtered.length === 0 ? <EmptyState label={t('lab.imagingOrders.empty')} /> : null}

        {filtered.slice(0, orderLimit).map((study) => {
          const accent = orderCardAccent(study.priority, false);

          return (
            <article
              key={study.id}
              className={`relative overflow-hidden rounded-2xl border ${accent.border} ${accent.bg} bg-white p-5 shadow-sm`}
            >
              <span className={`absolute start-0 top-0 h-full w-1.5 ${accent.bar}`} aria-hidden="true" />

              <div className="flex flex-wrap items-center gap-2">
                {/* QA-435: the real accession (was renamed to "IORD…"), the real date (was "Today" on any
                    day), and the recorded source only (was "CeenAiX ePrescription ✅" when missing). */}
                <span className="font-['DM_Mono'] text-sm font-bold text-slate-700" dir="ltr">{study.accession}</span>
                <Pill className={priorityClass[study.priority]}>
                  {`${study.priority === 'Routine' ? '' : '⚡ '}${t(`lab.priority.${study.priority}`)}`}
                </Pill>
                {study.scheduledAt ? (
                  <span className="text-xs text-slate-500">
                    {formatLabDayMonth(study.scheduledAt, i18n.language)} · {formatLabTime(study.scheduledAt, i18n.language)}
                  </span>
                ) : null}
                {study.sourceLabel ? (
                  <Pill className="bg-slate-100 text-slate-700 ring-slate-200">{study.sourceLabel}</Pill>
                ) : null}
              </div>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-slate-100">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.orders.patient')}</div>
                  <div className="mt-2 text-base font-bold text-slate-900">{study.patientName}</div>
                  <div className="text-sm text-slate-600">{formatLabAgeGender(study.patientAge, study.patientGender, t)}</div>
                  {study.insurancePlan ? (
                    <span className={`mt-2 inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ${insurancePillClass(study.insurancePlan)}`}>
                      {study.insurancePlan}
                    </span>
                  ) : null}
                </div>
                <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-slate-100">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.orders.doctor')}</div>
                  <div className="mt-2 text-base font-bold text-slate-900">{study.doctorName}</div>
                  <div className="text-sm text-slate-600">
                    {[study.doctorSpecialty, study.clinicName].filter(Boolean).join(' · ')}
                  </div>
                  {/* QA-435: the licence number as recorded, without a "verified ✅" claim. */}
                  {study.doctorDhaLicense ? (
                    <div className="mt-1 text-xs font-semibold text-slate-600">{t('lab.orders.dhaLicence', { value: study.doctorDhaLicense })}</div>
                  ) : null}
                </div>
              </div>

              {study.clinicalIndication ? (
                <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
                  <span className="font-bold">{t('lab.imagingOrders.indication')}</span> {study.clinicalIndication}
                </div>
              ) : null}

              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-600 rtl:tracking-normal">{study.modality}</div>
                  <h3 className="mt-2 font-bold text-slate-900">{study.studyName}</h3>
                  {study.icd10Code ? (
                    <p className="mt-2 text-xs text-slate-600">{study.icd10Code} — {study.icd10Description}</p>
                  ) : null}
                  {study.cptCode ? <p className="text-xs font-['DM_Mono'] text-indigo-600" dir="ltr">CPT: {study.cptCode}</p> : null}
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-sm">
                  {/* QA-435: "Contrast: No" and "No prep required" were shown when nothing was recorded. */}
                  {study.contrast ? (
                    <div className="text-slate-600">
                      <span className="font-bold">{t('lab.imagingOrders.contrast')}</span> <span className="font-semibold text-slate-800">{study.contrast}</span>
                    </div>
                  ) : null}
                  {study.prepInstructions ? (
                    <div className="text-slate-600"><span className="font-bold">{t('lab.imagingOrders.prep')}</span> {study.prepInstructions}</div>
                  ) : null}
                  <div className="text-slate-600"><span className="font-bold">{t('lab.imagingOrders.priority')}</span> <span className={`font-semibold ${
                    study.priority === 'STAT' ? 'text-red-600' : study.priority === 'Urgent' ? 'text-amber-600' : 'text-slate-600'
                  }`}>{t(`lab.priority.${study.priority}`)}</span></div>
                  {study.roomsAvailableSummary ? (
                    <div className="mt-2 text-xs text-slate-500">{study.roomsAvailableSummary}</div>
                  ) : null}
                  {study.suggestedSlot ? (
                    <div className="text-xs text-slate-500">{t('lab.imagingOrders.suggested', { slot: study.suggestedSlot })}</div>
                  ) : null}
                </div>
              </div>

              {study.preauthStatus ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-amber-900">
                      <span className="font-bold">{t('lab.imagingOrders.preauth')}</span>{' '}
                      <span className={`font-semibold ${insurancePillClass(study.insurancePlan).includes('rose') ? 'text-rose-700' : insurancePillClass(study.insurancePlan).includes('sky') ? 'text-sky-700' : insurancePillClass(study.insurancePlan).includes('indigo') ? 'text-indigo-700' : insurancePillClass(study.insurancePlan).includes('violet') ? 'text-violet-700' : 'text-amber-900'}`}>
                        {study.insurancePlan}
                      </span>
                      {' — '}
                      <span className="font-semibold text-amber-800">{study.preauthStatus}</span>
                      {' ⚠️'}
                    </div>
                    {/* QA-432: "Request Pre-Auth" put the patient's name, study and clinical indication
                        into an email with no recipient. Removed until pre-auth requests have a proper route. */}
                  </div>
                  {study.preauthCoverage ? <div className="mt-1 text-xs text-amber-700">{study.preauthCoverage}</div> : null}
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap gap-2">
                {study.isDeleted || study.status === 'rejected' ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700">
                    {study.rejectionReason
                      ? t('lab.imagingOrders.rejectedWithReason', { reason: study.rejectionReason })
                      : t('lab.imagingOrders.rejected')}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        setActionError(null);
                        setBusyStudyId(study.id);
                        try {
                          await context.actions.setImagingStudyStatus(study.id, 'scheduled');
                        } catch (error) {
                          setActionError(labActionErrorMessage(error, t));
                        } finally {
                          setBusyStudyId(null);
                        }
                      }}
                      disabled={busyStudyId === study.id || study.status !== 'ordered'}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {busyStudyId === study.id ? t('lab.imagingOrders.accepting') : t('lab.imagingOrders.accept')}
                    </button>
                    {/* QA-433: a dialog with a required reason (was a browser prompt; empty saved "No reason provided"). */}
                    <button type="button"
                      onClick={() => {
                        setActionError(null);
                        setRejectTarget(study);
                      }}
                      disabled={busyStudyId === study.id || study.status !== 'ordered'}
                      className="ms-auto rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {t('lab.imagingReject.button')}
                    </button>
                  </>
                )}
              </div>
            </article>
          );
        })}
        {filtered.length > orderLimit ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setOrderLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t('lab.queue.showMore', { remaining: filtered.length - orderLimit })}
            </button>
          </div>
        ) : null}
      </div>

      {rejectTarget ? (
        <RejectImagingDialog
          study={rejectTarget}
          onConfirm={(reason) => context.actions.rejectImagingStudy(rejectTarget.id, reason)}
          onClose={() => setRejectTarget(null)}
        />
      ) : null}
    </div>
  );
};

// ============================================================================
// RADIOLOGY REPORTS
// ============================================================================

type ReportTab = 'pending' | 'draft' | 'done';

const REPORT_CHECKLIST_ITEMS = [
  'indication',
  'regions',
  'impression',
  'icd10',
  'comparison',
  'recommendations',
  'measurements',
] as const;

/**
 * QA-430: the report text is saved with every button (the textareas were never read, so a
 * report was released without what was typed). The impression is required to submit or
 * sign, signing is confirmed first, and a released report is shown read-only.
 */
const RadiologyReportForm = ({ study, context }: { study: LabPortalImagingStudy; context: LabPageContext }) => {
  const { t, i18n } = useTranslation();
  const [findings, setFindings] = useState(study.findings ?? '');
  const [impression, setImpression] = useState(study.impression ?? '');
  const [recommendations, setRecommendations] = useState(study.recommendations ?? '');
  const [checklist, setChecklist] = useState<Record<string, boolean>>(study.reportChecklist ?? {});
  const [saving, setSaving] = useState<'idle' | 'draft' | 'preliminary'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const released = study.status === 'released';
  const content = () => ({ findings, impression, recommendations, reportChecklist: checklist });

  const save = async (kind: 'draft' | 'preliminary') => {
    setError(null);
    setNotice(null);
    if (kind === 'preliminary' && !impression.trim()) {
      setError(t('lab.report.impressionRequired'));
      return;
    }
    setSaving(kind);
    try {
      await context.actions.setImagingStudyStatus(study.id, 'reported', kind, content());
      setNotice(t(kind === 'draft' ? 'lab.report.draftSaved' : 'lab.report.preliminarySaved'));
    } catch (caught) {
      setError(labActionErrorMessage(caught, t));
    } finally {
      setSaving('idle');
    }
  };

  const openSign = () => {
    setError(null);
    setNotice(null);
    if (!impression.trim()) {
      setError(t('lab.report.impressionRequired'));
      return;
    }
    setSigning(true);
  };

  const fieldLabel = 'text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal';
  const textareaClass = 'mt-2 w-full rounded-xl border border-slate-200 p-3 text-sm read-only:bg-slate-50';

  return (
    <>
      <SectionCard>
        <label className="block">
          <span className={fieldLabel}>{t('lab.report.findings', { study: study.studyName })}</span>
          <textarea
            value={findings}
            onChange={(event) => setFindings(event.target.value)}
            readOnly={released}
            maxLength={FORM_FIELD_LIMITS.clinicalNotes}
            className={`${textareaClass} min-h-32`}
            placeholder={t('lab.report.findingsPlaceholder')}
          />
        </label>
      </SectionCard>

      <SectionCard>
        <label className="block">
          <span className={fieldLabel}>{t('lab.report.impression')}</span>
          <textarea
            value={impression}
            onChange={(event) => setImpression(event.target.value)}
            readOnly={released}
            required
            maxLength={FORM_FIELD_LIMITS.clinicalNotes}
            className={`${textareaClass} min-h-24`}
            placeholder={t('lab.report.impressionPlaceholder')}
          />
        </label>
        <label className="mt-3 block">
          <span className={fieldLabel}>{t('lab.report.recommendations')}</span>
          <textarea
            value={recommendations}
            onChange={(event) => setRecommendations(event.target.value)}
            readOnly={released}
            maxLength={FORM_FIELD_LIMITS.clinicalNotes}
            className={`${textareaClass} min-h-16`}
            placeholder={t('lab.report.recommendationsPlaceholder')}
          />
        </label>
        <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
          <div>
            <div className={fieldLabel}>ICD-10</div>
            <div className="mt-1 rounded-lg bg-slate-50 p-2">
              <div className="font-['DM_Mono'] text-xs">{study.icd10Code ?? 'N/A'} — {study.icd10Description ?? 'N/A'}</div>
            </div>
          </div>
          <div>
            <div className={fieldLabel}>CPT</div>
            <div className="mt-1 rounded-lg bg-slate-50 p-2 font-['DM_Mono'] text-xs">{study.cptCode ?? 'N/A'}</div>
          </div>
        </div>
      </SectionCard>

      <SectionCard>
        {/* QA-434: the checklist was all ✅ whatever was written. The radiologist ticks it; it is saved with the report. */}
        <fieldset disabled={released}>
          <legend className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
            {t('lab.report.checklist')}
          </legend>
          <div className="mt-3 space-y-1.5">
            {REPORT_CHECKLIST_ITEMS.map((item) => (
              <label key={item} className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(checklist[item])}
                  onChange={(event) => setChecklist((current) => ({ ...current, [item]: event.target.checked }))}
                />
                {t(`lab.report.checklistItems.${item}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {error ? (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700" role="alert">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700" role="status">
            {notice}
          </div>
        ) : null}
        {released ? (
          <p className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
            {study.releasedAt
              ? t('lab.report.releasedLockedOn', {
                  date: formatLabDayMonth(study.releasedAt, i18n.language),
                  time: formatLabTime(study.releasedAt, i18n.language),
                })
              : t('lab.report.releasedLocked')}
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => void save('draft')}
              disabled={saving !== 'idle'}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving === 'draft' ? t('lab.report.saving') : t('lab.report.saveDraft')}
            </button>
            <button
              type="button"
              onClick={() => void save('preliminary')}
              disabled={saving !== 'idle'}
              className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving === 'preliminary' ? t('lab.report.submitting') : t('lab.report.submitPreliminary')}
            </button>
            <button
              type="button"
              onClick={openSign}
              disabled={saving !== 'idle'}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {t('lab.report.sign')}
            </button>
          </div>
        )}
      </SectionCard>

      {signing ? (
        <ReportSignDialog
          studyName={study.studyName}
          patientName={study.patientName}
          onConfirm={async () => {
            await context.actions.setImagingStudyStatus(study.id, 'released', 'final', content());
            setNotice(t('lab.report.released'));
          }}
          onClose={() => setSigning(false)}
        />
      ) : null}
    </>
  );
};

const RadiologyReportsPage = ({ context }: { context: LabPageContext }) => {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const studies = context.data?.imagingStudies ?? [];
  const meta = context.data?.facilityMeta;
  const pending = studies.filter((s) => s.status === 'report_pending');
  const draft = studies.filter((s) => s.status === 'reported');
  const done = studies.filter((s) => s.status === 'released');

  const [tab, setTab] = useState<ReportTab>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(pending[0]?.id ?? null);
  // QA-436: 50 at a time.
  const [listLimit, setListLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const list = tab === 'pending' ? pending : tab === 'draft' ? draft : done;
  const selected = studies.find((s) => s.id === selectedId) ?? list[0] ?? null;

  return (
    // QA-438: on a phone the list sits above the report (the fixed 320px side list left no room).
    <div className={isPhone ? 'flex h-full flex-col overflow-y-auto' : 'flex h-full overflow-hidden'}>
      <aside
        className={
          isPhone
            ? 'border-b border-slate-200 bg-white p-4'
            : 'w-80 shrink-0 overflow-y-auto border-e border-slate-200 bg-white p-4'
        }
      >
        <div className="mb-4 rounded-xl bg-gradient-to-br from-indigo-50 to-blue-50 p-4">
          {/* QA-434: a made-up radiologist ("Dr. Rania Al Suwaidi FRCR") was shown as on duty. */}
          {meta?.radiologistName ? (
            <h2 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
              {[meta.radiologistName, meta.radiologistCredentials].filter(Boolean).join(' ')}
            </h2>
          ) : null}
          <p className="mt-1 text-xs text-slate-600">{t('lab.report.inQueue', { count: pending.length })}</p>
          <button type="button"
            onClick={() => {
              const firstPending = pending[0];
              if (firstPending) {
                setSelectedId(firstPending.id);
                setTab('pending');
              }
            }}
            disabled={pending.length === 0}
            className="mt-3 w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t('lab.report.start')}
          </button>
        </div>

        <div className="mb-3 flex gap-2">
          {(['pending', 'draft', 'done'] as ReportTab[]).map((tabId) => (
            <button type="button"
              key={tabId}
              onClick={() => {
                setTab(tabId);
                setListLimit(LAB_QUEUE_PAGE_SIZE);
              }}
              aria-pressed={tab === tabId}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${tab === tabId ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              {t('lab.orders.tab', {
                label: t(`lab.report.tabs.${tabId}`),
                count: tabId === 'pending' ? pending.length : tabId === 'draft' ? draft.length : done.length,
              })}
            </button>
          ))}
        </div>

        {/* QA-467: an empty tab showed nothing. */}
        {list.length === 0 ? <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">{t('lab.emptyStates.reportsTab')}</p> : null}
        <div className="space-y-2">
          {list.slice(0, listLimit).map((study) => {
            return (
              <button type="button"
                key={study.id}
                onClick={() => setSelectedId(study.id)}
                className={`w-full rounded-xl p-3 text-start transition ${selected?.id === study.id ? 'bg-blue-50 ring-1 ring-blue-200' : 'bg-slate-50 hover:bg-slate-100'}`}
              >
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700">{study.modality}</span>
                  {/* QA-436: "🔴 OVERDUE" came from a stored number, not the time waited. */}
                  {study.tatMinutes !== null ? <span className="text-slate-500">{formatLabTat(study.tatMinutes, t)}</span> : null}
                </div>
                <div className="mt-1 font-bold text-sm text-slate-900">{study.patientName}</div>
                <div className="text-xs text-slate-500">{study.studyName}</div>
                <div className="text-xs text-slate-500">{study.doctorName}</div>
                <div className="mt-2 text-xs font-bold text-blue-600">{t('lab.report.open')}</div>
              </button>
            );
          })}
        </div>
        {list.length > listLimit ? (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setListLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t('lab.queue.showMore', { remaining: list.length - listLimit })}
            </button>
          </div>
        ) : null}
      </aside>

      {selected ? (
        <div className={isPhone ? 'p-4' : 'flex-1 overflow-y-auto p-5'}>
          <div className="space-y-4">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-xl font-bold text-slate-900">
                {selected.studyName} · {selected.patientName} · {formatLabAgeGender(selected.patientAge, selected.patientGender, t)}
              </h2>
              <p className="text-sm text-slate-500" dir="ltr">{selected.accession}</p>
              <p className="text-sm text-slate-500">
                {[selected.doctorName, selected.doctorSpecialty, selected.clinicName].filter(Boolean).join(' · ')}
              </p>
            </div>

            {/* QA-434: a fake viewer ("Slice 45/120"), disabled tools and a made-up "Target <3h" were shown. */}
            {selected.tatMinutes !== null ? (
              <p className="text-xs text-slate-500">{t('lab.report.tat', { value: formatLabTat(selected.tatMinutes, t) })}</p>
            ) : null}

            <SectionCard>
              <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.report.indication')}</div>
              <p className="mt-2 text-sm text-slate-700">{selected.clinicalIndication ?? t('lab.report.noIndication')}</p>
              {/* QA-434: "<modality> performed" was written for the radiologist; only what is recorded. */}
              <div className="mt-3 text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.report.modality')}</div>
              <p className="mt-2 text-sm text-slate-700">
                {selected.modality}
                {selected.contrast ? ` · ${t('lab.report.contrast', { contrast: selected.contrast })}` : ''}
              </p>
            </SectionCard>

            <ViewerLinkCard key={`viewer-${selected.id}`} studyId={selected.id} />
            <RadiologyReportForm key={selected.id} study={selected} context={context} />
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center bg-slate-50">
          <EmptyState label={list.length === 0 ? t('lab.emptyStates.reportsNone') : t('lab.report.selectStudy')} />
        </div>
      )}
    </div>
  );
};

// ============================================================================
// IMAGING EQUIPMENT
// ============================================================================

const EQUIPMENT_STATUS_TONE: Record<EquipmentStatus, string> = {
  online: 'bg-emerald-100 text-emerald-700',
  maintenance: 'bg-amber-100 text-amber-800',
  warning: 'bg-orange-100 text-orange-700',
  offline: 'bg-rose-100 text-rose-700',
};

const QC_TONE: Record<LabPortalQcRun['status'], string> = {
  passed: 'bg-emerald-50 text-emerald-700',
  warning: 'bg-amber-50 text-amber-700',
  failed: 'bg-rose-50 text-rose-700',
};

const MAINTENANCE_HISTORY_STEP = 5;

/** QA-441: an instrument's maintenance records (saved, but shown nowhere before). */
const MaintenanceHistory = ({ logs }: { logs: LabPortalMaintenanceLog[] }) => {
  const { t, i18n } = useTranslation();
  const [limit, setLimit] = useState(MAINTENANCE_HISTORY_STEP);
  const when = (value: string) =>
    t('lab.qcPage.when', { date: formatLabDayMonth(value, i18n.language), time: formatLabTime(value, i18n.language) });
  return (
    <details className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs">
      <summary className="cursor-pointer font-bold text-slate-700">{t('lab.maintenanceLog.title', { count: logs.length })}</summary>
      {logs.length === 0 ? (
        <p className="mt-2 text-slate-500">{t('lab.maintenanceLog.none')}</p>
      ) : (
        <ol className="mt-2 space-y-2">
          {logs.slice(0, limit).map((log) => (
            <li key={log.id} className="rounded-md bg-white p-2 ring-1 ring-slate-100">
              <div className="font-semibold text-slate-800">
                {t(`lab.maintenance.types.${log.maintenanceType}`)} · {log.reason}
              </div>
              <div className="text-slate-500">
                {log.loggedByName
                  ? t('lab.maintenanceLog.startedBy', { when: when(log.startedAt), name: log.loggedByName })
                  : t('lab.maintenanceLog.started', { when: when(log.startedAt) })}
              </div>
              {log.performedBy ? <div className="text-slate-500">{t('lab.maintenanceLog.doneBy', { name: log.performedBy })}</div> : null}
              {log.completedAt ? (
                <div className="text-emerald-700">
                  {log.completedByName
                    ? t('lab.maintenanceLog.backOnlineBy', { when: when(log.completedAt), name: log.completedByName })
                    : t('lab.maintenanceLog.backOnline', { when: when(log.completedAt) })}
                </div>
              ) : (
                <div className="text-amber-700">
                  {log.expectedReturnAt
                    ? t('lab.maintenanceLog.openExpected', { when: when(log.expectedReturnAt) })
                    : t('lab.maintenanceLog.open')}
                </div>
              )}
              {log.notes ? <div className="text-slate-500">{log.notes}</div> : null}
            </li>
          ))}
        </ol>
      )}
      {logs.length > limit ? (
        <button
          type="button"
          onClick={() => setLimit((current) => current + MAINTENANCE_HISTORY_STEP)}
          className="mt-2 text-xs font-bold text-slate-600 underline"
        >
          {t('lab.queue.showMore', { remaining: logs.length - limit })}
        </button>
      ) : null}
    </details>
  );
};

const EquipmentCard = ({
  item,
  department,
  lastQc,
  maintenanceLogs,
  onMaintenanceClick,
  onMarkOnlineClick,
  uptime,
  uptimeState = 'ready',
}: {
  item: LabPortalEquipment;
  department: LabDepartment;
  lastQc?: LabPortalQcRun;
  maintenanceLogs?: LabPortalMaintenanceLog[];
  onMaintenanceClick?: () => void;
  onMarkOnlineClick?: () => void;
  uptime?: LabEquipmentUptime;
  uptimeState?: 'loading' | 'failed' | 'ready';
}) => {
  const { t, i18n } = useTranslation();
  // QA-437: the badge shows the recorded status. It was guessed from free text: a warning was
  // shown as "SCHEDULED" or "QA IN PROGRESS", and "SCANNING" / "RUNNING" from the activity label.
  const displayLabel = t(`lab.equipment.status.${item.status}`);
  const labelToneClass = EQUIPMENT_STATUS_TONE[item.status];

  // Hosted layout differs per department:
  //   Radiology: status pill / NAME / model (equipmentType) / type (subtitle) / activity panel
  //   Laboratory: status pill / department (room) / NAME / equipmentType / activity description (subtitle)
  const isLab = department === 'laboratory';

  return (
    <SectionCard>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold ${labelToneClass}`}>
            {displayLabel}
          </span>
          {isLab && item.room ? (
            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{item.room}</p>
          ) : null}
          <h3 className={`${isLab ? 'mt-1' : 'mt-2'} font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900`}>{item.name}</h3>
          {!isLab && item.equipmentType && item.equipmentType !== item.subtitle ? (
            <p className="text-sm font-semibold text-slate-700">{item.equipmentType}</p>
          ) : null}
          {!isLab && item.subtitle ? <p className="text-xs text-slate-500">{item.subtitle}</p> : null}
          {isLab && item.equipmentType ? <p className="text-xs text-slate-500">{item.equipmentType}</p> : null}
          {isLab && item.subtitle ? (
            <p className="mt-2 text-xs font-semibold text-slate-700">{item.subtitle}</p>
          ) : null}
          {isLab && item.activeRemainingLabel ? (
            <p className="mt-1 text-xs text-slate-500">{item.activeRemainingLabel}</p>
          ) : null}
        </div>
      </div>

      {!isLab && item.activeUserLabel ? (
        <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs">
          <div className="font-semibold text-slate-700">{item.activeUserLabel}</div>
          {item.activeRemainingLabel ? <div className="text-slate-500">{item.activeRemainingLabel}</div> : null}
        </div>
      ) : null}

      {/* QA-443: "Today" and "Uptime" were fixed numbers nothing updates, and the stored QC text could
          contradict the last QC run. Only the last QC run is shown. */}
      <div className={`mt-3 flex items-center justify-between rounded-lg p-2 text-sm ${lastQc ? QC_TONE[lastQc.status] : 'bg-slate-50 text-slate-500'}`}>
        <span className="text-[10px] font-bold uppercase">{t('lab.equipment.lastQc')}</span>
        <span className="font-bold">{lastQc ? t(`lab.qcLog.statuses.${lastQc.status}`) : '—'}</span>
      </div>
      {/* QA-627 (B-L05): uptime from the logged status changes (no longer a fixed number). */}
      <EquipmentUptimeLine uptime={uptime} state={uptimeState} />

      {item.alert ? <div className="mt-2 text-xs text-amber-700">{item.alert}</div> : null}

      {item.reagents && item.reagents.length > 0 ? (
        <div className="mt-3">
          <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">{t('lab.equipment.reagents')}</div>
          <div className="mt-2 space-y-2">
            {item.reagents.map((r) => (
              <div key={r.name}>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700">{r.name}</span>
                  <span className={`font-bold ${r.percent < 50 ? 'text-amber-700' : 'text-slate-700'}`}>{t('lab.reagents.percent', { percent: r.percent })}</span>
                </div>
                <ProgressMeter value={r.percent} tone={r.percent < 50 ? 'accent-amber-500' : 'accent-emerald-500'} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {item.maintenanceDueAt ? (
        <p className="mt-3 text-xs text-slate-500">{t('lab.equipment.maintenanceDue', { date: formatLabDayMonth(item.maintenanceDueAt, i18n.language) })}</p>
      ) : null}

      {maintenanceLogs ? <MaintenanceHistory logs={maintenanceLogs} /> : null}

      {/* QA-437: radiology had "Schedule" (a link back to this page) and "Maintenance" (the lab
          equipment page, which hides radiology machines). Removed for now. */}
      {isLab ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {/* QA-443: "Stats" went to Analytics, which has no instrument statistics. Removed for now. */}
          <button
            type="button"
            onClick={onMaintenanceClick}
            className="flex-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700 hover:bg-amber-100 text-center"
          >
            {t('lab.equipment.logMaintenance')}
          </button>
          {item.status === 'maintenance' || item.status === 'warning' ? (
            <button
              type="button"
              onClick={onMarkOnlineClick}
              className="flex-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 text-center"
            >
              {t('lab.equipment.markOnline')}
            </button>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  );
};

const EquipmentPage = ({ context, department }: { context: LabPageContext; department: LabDepartment }) => {
  const { t } = useTranslation();
  const data = context.data;
  const items = (data?.equipment ?? []).filter((e) => e.department === department);
  const lowReagents = items.filter((i) => (i.reagents ?? []).some((r) => r.percent < 50));
  const [maintenanceTarget, setMaintenanceTarget] = useState<{ id: string; name: string } | null>(null);
  const [onlineTarget, setOnlineTarget] = useState<{ id: string; name: string } | null>(null);
  // QA-627 (B-L05): reloaded whenever an instrument's status changes.
  const uptimeResult = useLabEquipmentUptime(
    data?.facility?.id,
    items.map((item) => `${item.id}:${item.status}`).join(','),
  );
  const uptimeState = uptimeResult.failed ? 'failed' : uptimeResult.uptime ? 'ready' : 'loading';

  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="space-y-4 p-5">
        {department === 'laboratory' && lowReagents.length > 0 ? (
          <SectionCard className="border-amber-200 bg-amber-50">
            {/* QA-442: "Generate Purchase Order" only opened an empty email; it created no order. Removed for now. */}
            <h2 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-amber-950">
              {t('lab.reagents.low', {
                count: lowReagents.reduce((acc, e) => acc + e.reagents.filter((r) => r.percent < 50).length, 0),
              })}
            </h2>
            <ul className="mt-1 text-sm text-amber-800">
              {lowReagents.flatMap((eq) =>
                eq.reagents
                  .filter((r) => r.percent < 50)
                  .map((r) => (
                    <li key={`${eq.id}-${r.name}`}>
                      {t('lab.reagents.item', { instrument: eq.name, reagent: r.name, percent: r.percent })}
                    </li>
                  )),
              )}
            </ul>
          </SectionCard>
        ) : null}


        {data?.maintenanceLogsLoaded === false ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800" role="status">
            {t('lab.maintenanceLog.notLoaded')}
          </div>
        ) : null}

        {/* QA-444: an empty lab showed a blank page. */}
        {items.length === 0 ? <EmptyState label={t('lab.equipment.none')} /> : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <EquipmentCard
              key={item.id}
              item={item}
              department={department}
              maintenanceLogs={
                data?.maintenanceLogsLoaded === false
                  ? undefined
                  : (data?.maintenanceLogs ?? []).filter((log) => log.equipmentId === item.id)
              }
              lastQc={(data?.qcRuns ?? []).find(
                (run) => run.department === department && run.instrumentName === item.name,
              )}
              onMaintenanceClick={() => setMaintenanceTarget({ id: item.id, name: item.name })}
              onMarkOnlineClick={() => setOnlineTarget({ id: item.id, name: item.name })}
              uptime={uptimeResult.uptime?.get(item.id)}
              uptimeState={uptimeState}
            />
          ))}
        </div>
      </div>

      {/* QA-440: proper dialogs (type, expected return, limits, plain errors, Arabic). */}
      {maintenanceTarget ? (
        <MaintenanceDialog
          equipmentName={maintenanceTarget.name}
          onConfirm={(input) => context.actions.logMaintenance({ equipmentId: maintenanceTarget.id, ...input })}
          onClose={() => setMaintenanceTarget(null)}
        />
      ) : null}

      {onlineTarget ? (
        <MarkOnlineDialog
          equipmentName={onlineTarget.name}
          onConfirm={(notes) => context.actions.markEquipmentOnline(onlineTarget.id, notes)}
          onClose={() => setOnlineTarget(null)}
        />
      ) : null}
    </div>
  );
};

// ============================================================================
// NABIDH SUBMISSION CENTRE
// ============================================================================

/** QA-448: how many submitted events there are of each FHIR resource type. */
const NabidhResourceCounts = ({ events }: { events: LabPortalNabidhEvent[] }) => {
  const { t } = useTranslation();
  const counts = new Map<string, number>();
  events
    .filter((event) => event.status === 'submitted')
    .forEach((event) => counts.set(event.resourceType, (counts.get(event.resourceType) ?? 0) + 1));
  return (
    <div className="mt-3 rounded-xl border border-slate-100 p-3">
      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 rtl:tracking-normal">
        {t('lab.nabidh.resourcesSubmitted')}
      </div>
      {counts.size === 0 ? (
        <p className="mt-2 text-xs text-slate-500">{t('lab.nabidh.noneSubmitted')}</p>
      ) : (
        <dl className="mt-2 grid grid-cols-2 gap-2 text-center text-xs">
          {[...counts.entries()].map(([resourceType, count]) => (
            <div key={resourceType}>
              <dt className="font-bold text-slate-900">{resourceType}</dt>
              <dd className="font-['DM_Mono'] text-emerald-700">{t('lab.qcPage.number', { count })}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
};

/**
 * QA-447: one department's NABIDH figures and its open (pending or failed) events, 50 at a
 * time. The panels showed 5 open events with no way to see more, and "0 failed" always.
 */
const NabidhOpenList = ({ kind, events }: { kind: 'lab' | 'radiology'; events: LabPortalNabidhEvent[] }) => {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const sent = events.filter((e) => e.status === 'submitted').length;
  const open = events.filter((e) => e.status !== 'submitted');
  const percent = events.length > 0 ? Math.round((sent / events.length) * 100) : 0;
  return (
    <>
      <div className="mb-3">
        <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
          {kind === 'lab' ? t('lab.nabidh.labResults') : t('lab.nabidh.radiologyReports')}
        </h3>
        <p className="text-sm text-slate-500">{t('lab.nabidh.submittedOf', { sent, total: events.length, percent })}</p>
        <p className="text-xs text-slate-500">
          {t('lab.nabidh.openCounts', {
            pending: events.filter((e) => e.status === 'pending').length,
            failed: events.filter((e) => e.status === 'failed').length,
          })}
        </p>
        <ProgressMeter value={percent} tone="accent-emerald-500" />
      </div>
      <div className="space-y-2">
        {open.slice(0, limit).map((event) => (
          <article key={event.id} className="rounded-xl bg-slate-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-['DM_Mono'] text-xs font-bold text-slate-700">{event.referenceCode}</span>
              <Pill className={nabidhBadge[event.status]}>{t(`lab.nabidh.status.${event.status}`)}</Pill>
            </div>
            <h4 className="mt-1 text-sm font-bold text-slate-900">{event.patientName}</h4>
            <p className="text-xs text-slate-500">{event.reason ?? t('lab.nabidh.awaiting')}</p>
          </article>
        ))}
      </div>
      {open.length > limit ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => setLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {t('lab.queue.showMore', { remaining: open.length - limit })}
          </button>
        </div>
      ) : null}
    </>
  );
};

const NabidhPage = ({ context }: { context: LabPageContext }) => {
  const { t, i18n } = useTranslation();
  const events = context.data?.nabidhEvents ?? [];
  // QA-447: lab and radiology split once (DiagnosticReport counted in both), real failed counts.
  const summary = summarizeNabidh(events);
  const submitted = events.filter((e) => e.status === 'submitted').length;
  const pending = summary.pending;
  const failed = summary.failed;
  const labEvents = events.filter((e) => nabidhDepartment(e) === 'lab');
  const radEvents = events.filter((e) => nabidhDepartment(e) === 'radiology');
  const todayKey = clinicTodayKey();
  const submittedToday = events
    .filter((e) => e.status === 'submitted' && e.submittedAt && calendarDayKeyInTimeZone(e.submittedAt, CLINIC_TIME_ZONE) === todayKey)
    .sort((left, right) => new Date(right.submittedAt ?? 0).getTime() - new Date(left.submittedAt ?? 0).getTime());
  const [historyLimit, setHistoryLimit] = useState(LAB_QUEUE_PAGE_SIZE);
  const isPhone = useIsPhone();
  const runWhen = (value: string) =>
    t('lab.qcPage.when', { date: formatLabDayMonth(value, i18n.language), time: formatLabTime(value, i18n.language) });
  const meta = context.data?.facilityMeta;

  return (
    <div className="space-y-4">
      <SectionCard>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="text-3xl">🇦🇪</div>
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t('lab.nabidh.title')}</h2>
              {/* QA-448: "Real-time submission" and "✅ Connected · Last sync: 12 seconds ago" were fixed text. */}
              <p className="text-sm text-slate-500">{t('lab.nabidh.subtitle')}</p>
            </div>
          </div>
          <div className="text-end">
            <div className="font-['DM_Mono'] text-xs font-bold text-slate-700" dir="ltr">{meta?.nabidhVendorId ?? '—'}</div>
            <div className="text-xs text-slate-500">{t('lab.nabidh.vendorId')}</div>
          </div>
        </div>
      </SectionCard>

      <div className="grid gap-3 md:grid-cols-4">
        <KpiTile label="✅" value={`${submitted}/${events.length}`} caption={t('lab.nabidh.kpi.submitted')} tone="emerald" />
        <KpiTile label="⏳" value={pending} caption={t('lab.nabidh.kpi.pending')} tone="amber" />
        <KpiTile label="❌" value={failed} caption={t('lab.nabidh.kpi.failed')} tone="rose" />
        {(() => {
          const lastSubmitted = events
            .filter((event) => event.status === 'submitted' && event.submittedAt)
            .sort(
              (left, right) =>
                new Date(right.submittedAt ?? 0).getTime() -
                new Date(left.submittedAt ?? 0).getTime()
            )[0];
          return (
            <KpiTile
              label="📤"
              value={lastSubmitted?.submittedAt ? runWhen(lastSubmitted.submittedAt) : '—'}
              caption={t('lab.nabidh.kpi.lastSubmitted')}
              tone="slate"
            />
          );
        })()}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <SectionCard>
          <NabidhOpenList kind="lab" events={labEvents} />
          {/* QA-448: counts of the submitted events by FHIR resource (were fixed numbers). */}
          <NabidhResourceCounts events={labEvents} />
        </SectionCard>

        <SectionCard>
          <NabidhOpenList kind="radiology" events={radEvents} />
          {/* QA-448: counts of the submitted events by FHIR resource (were fixed numbers). */}
          <NabidhResourceCounts events={radEvents} />
          {/* QA-445: "Submit All Pending" marked events as submitted without sending them. Only the
              NABIDH service records a submission, after NABIDH's reply. */}
          {pending + failed > 0 ? (
            <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">{t('lab.nabidh.sentByService')}</p>
          ) : null}
        </SectionCard>
      </div>

      <SectionCard>
        <div className="flex items-center justify-between">
          <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
            {t('lab.nabidh.submittedToday', { count: submittedToday.length })}
          </h3>
          {/* QA-446: "Export Log" saved every event's patient name to a CSV file (and text starting with
              "=" could run as a formula). Removed for now, as the queue CSV export. */}
        </div>
        {/* QA-449: translated, Dubai time, start/end columns, cards on a phone. */}
        {/* QA-467: nothing submitted today showed only the table headers. */}
        {submittedToday.length === 0 ? (
          <div className="mt-3">
            <EmptyState label={t('lab.emptyStates.nabidhToday')} />
          </div>
        ) : isPhone ? (
          <ul className="mt-3 space-y-2">
            {submittedToday.slice(0, historyLimit).map((event) => (
              <li key={event.id} className="rounded-xl border border-slate-100 bg-white p-3 text-sm">
                <div className="font-semibold text-slate-900">{event.patientName}</div>
                <div className="text-xs text-slate-500">
                  {runWhen(event.submittedAt ?? event.createdAt)} · {event.resourceType}
                </div>
                <div className="font-['DM_Mono'] text-xs text-slate-500" dir="ltr">{event.referenceCode}</div>
              </li>
            ))}
          </ul>
        ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-100">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
              <tr>
                {(['when', 'patient', 'resource', 'status', 'reference'] as const).map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 text-start">
                    {t(`lab.nabidh.columns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {/* QA-447: today in Dubai time (it listed everything ever submitted), 50 at a time. */}
              {submittedToday.slice(0, historyLimit).map((event) => (
                <tr key={event.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-500">{runWhen(event.submittedAt ?? event.createdAt)}</td>
                  <td className="px-3 py-2 font-semibold text-slate-900">{event.patientName}</td>
                  <td className="px-3 py-2 text-slate-600">{event.resourceType}</td>
                  <td className="px-3 py-2 text-emerald-700">{t('lab.nabidh.status.submitted')}</td>
                  <td className="px-3 py-2 font-['DM_Mono'] text-xs text-slate-500" dir="ltr">{event.referenceCode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        {submittedToday.length > historyLimit ? (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setHistoryLimit((current) => current + LAB_QUEUE_PAGE_SIZE)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t('lab.queue.showMore', { remaining: submittedToday.length - historyLimit })}
            </button>
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
};

// ============================================================================
// ANALYTICS
// ============================================================================

const AnalyticsView = ({ data }: { data: LabPortalData | null }) => {
  const { t, i18n } = useTranslation();
  const [scope, setScope] = useState<AnalyticsScope>('all');
  const [period, setPeriod] = useState<AnalyticsPeriod>('today');

  // QA-452: real figures for the chosen period (Dubai time) and scope.
  const figures = analyticsFigures(data?.samples ?? [], data?.imagingStudies ?? [], period);
  const showLab = scope !== 'rad';
  const showRad = scope !== 'lab';
  const totalLab = figures.labCount;
  const totalRad = figures.radCount;
  const trends = figures.trend;
  // QA-451: today's critical values in Dubai time (it listed every one ever), with timings from
  // the recorded notification times (the figures were fixed text).
  const criticalTodayKey = clinicTodayKey();
  const criticals = (data?.criticalValues ?? []).filter(
    (value) => calendarDayKeyInTimeZone(value.observedAt, CLINIC_TIME_ZONE) === criticalTodayKey,
  );
  const criticalTiming = summarizeCriticalTiming(criticals);
  const isPhone = useIsPhone();
  const criticalMinutes = (c: LabPortalCriticalValue) =>
    c.status === 'notified' && c.notifiedInMinutes !== null
      ? `${t('lab.analytics.minutes', { count: c.notifiedInMinutes })}${c.notifiedInMinutes > CRITICAL_NOTIFY_TARGET_MINUTES ? ' ⚠️' : ''}`
      : '—';
  const criticalStatus = (c: LabPortalCriticalValue) =>
    c.status === 'pending' ? (
      <span className="text-amber-700">{t('lab.analytics.criticalPending')}</span>
    ) : (
      <span className="text-emerald-700">{t('lab.analytics.criticalNotified')}</span>
    );
  const nabidhSummary = summarizeNabidh(data?.nabidhEvents ?? []);
  const nabidhSentCount = (data?.nabidhEvents ?? []).filter((event) => event.status === 'submitted').length;
  const nabidh = {
    total: nabidhSummary.total,
    sent: nabidhSentCount,
    pending: nabidhSummary.pending,
    failed: nabidhSummary.failed,
    percent: nabidhSummary.total > 0 ? Math.round((nabidhSentCount / nabidhSummary.total) * 100) : null,
  };
  const maxVol = Math.max(1, ...trends.map((day) => Math.max(showLab ? day.lab : 0, showRad ? day.rad : 0)));
  const handleExport = () =>
    exportAnalyticsFigures(
      {
        labName: data?.facility?.name,
        period,
        scope,
        figures,
        criticalCount: criticals.length,
        criticalTiming,
        criticalTargetMinutes: CRITICAL_NOTIFY_TARGET_MINUTES,
        nabidh,
      },
      data?.facility?.slug,
      t
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(['all', 'lab', 'rad'] as const).map((s) => (
            <button type="button"
              key={s}
              onClick={() => setScope(s)}
              aria-pressed={scope === s}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${scope === s ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              {t(`lab.analytics.scope.${s}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* QA-452: "Custom" had no date picker; removed. */}
          {(['today', 'week', 'month'] as const).map((p) => (
            <button type="button"
              key={p}
              onClick={() => setPeriod(p)}
              aria-pressed={period === p}
              className={`rounded-lg px-3 py-2 text-xs font-bold ${period === p ? 'bg-indigo-50 text-indigo-700' : 'border border-slate-200 bg-white text-slate-600'}`}
            >
              {t(`lab.analytics.period.${p}`)}
            </button>
          ))}
          {/* QA-450 removed an "Export" that saved every patient's name and status. QA-607 (B-L07):
              a CSV of the figures on screen only (counts, trend, top lists, notification times,
              NABIDH counts), with no patient details. */}
          <button
            type="button"
            onClick={handleExport}
            data-testid="lab-analytics-export"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {t('lab.analyticsExport.button')}
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        {showLab ? <KpiTile label={t('lab.analytics.kpi.lab')} value={formatNumber(totalLab)} tone="indigo" /> : null}
        {showRad ? <KpiTile label={t('lab.analytics.kpi.rad')} value={formatNumber(totalRad)} tone="blue" /> : null}
        <KpiTile
          label={t(`lab.analytics.kpi.total.${period}`)}
          value={formatNumber((showLab ? totalLab : 0) + (showRad ? totalRad : 0))}
          tone="violet"
        />
        {/* QA-453: the NABIDH sent share was labelled "DHA Compliance Rate". */}
        <KpiTile
          label={t('lab.analytics.nabidhSent')}
          value={nabidh.percent !== null ? t('lab.analytics.percent', { percent: nabidh.percent }) : '—'}
          tone="emerald"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <SectionCard>
          <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.analytics.trendTitle')}</h3>
          <div className="mt-3 flex gap-3 text-xs">
            {showLab ? <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-indigo-500" /> {t('lab.analytics.scope.lab')}</span> : null}
            {showRad ? <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-blue-500" /> {t('lab.analytics.scope.rad')}</span> : null}
          </div>
          <ol className="mt-4 grid grid-cols-7 gap-2">
            {trends.map((day) => (
              <li
                key={day.dayKey}
                className="flex h-48 flex-col justify-end rounded-xl bg-slate-50 p-2"
                aria-label={t('lab.analytics.trendDay', {
                  day: formatLabDayMonth(`${day.dayKey}T08:00:00.000Z`, i18n.language),
                  lab: day.lab,
                  rad: day.rad,
                })}
              >
                <div className="flex flex-1 items-end gap-1">
                  {showLab ? <div className="w-full rounded-t bg-indigo-500" style={{ height: `${Math.round((day.lab / maxVol) * 100)}%` }} /> : null}
                  {showRad ? <div className="w-full rounded-t bg-blue-500" style={{ height: `${Math.round((day.rad / maxVol) * 100)}%` }} /> : null}
                </div>
                <div className="mt-2 text-center font-['DM_Mono'] text-[11px] text-slate-500">
                  {formatLabDayMonth(`${day.dayKey}T08:00:00.000Z`, i18n.language)}
                </div>
              </li>
            ))}
          </ol>
        </SectionCard>

        {showRad ? (
        <SectionCard>
          <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.analytics.modalityTitle')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('lab.analytics.studies', { count: totalRad })}</p>
          {/* QA-452: the modalities in the data (the fixed MRI/CT/X-Ray/USS/PET list missed real names). */}
          {/* QA-467: an empty period showed only "0 studies". */}
          {figures.modalities.length === 0 ? <p className="mt-3 text-xs text-slate-500">{t('lab.analytics.noneInPeriod')}</p> : null}
          <div className="mt-4 space-y-2">
            {figures.modalities.map((m) => {
              const pct = totalRad > 0 ? Math.round((m.count / totalRad) * 100) : 0;
              return (
                <div key={m.label}>
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-slate-700">{m.label}</span>
                    <span className="font-bold text-slate-700">{t('lab.analytics.share', { percent: pct, count: m.count })}</span>
                  </div>
                  <ProgressMeter value={pct} tone="accent-blue-500" />
                </div>
              );
            })}
          </div>
        </SectionCard>
        ) : null}
      </div>

      <SectionCard>
        <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
          {t('lab.analytics.criticalTitle', { count: criticals.length })}
        </h3>
        {/* QA-467: with no critical value today it showed empty table headers. */}
        {criticals.length === 0 ? (
          <p className="mt-1 text-xs text-slate-500">{t('lab.emptyStates.criticalToday')}</p>
        ) : criticalTiming.notified === 0 ? (
          <p className="mt-1 text-xs text-slate-500">{t('lab.analytics.criticalNoneNotified')}</p>
        ) : (
          <>
            <p className="mt-1 text-xs text-slate-500">
              {t('lab.analytics.criticalTiming', {
                average: criticalTiming.averageMinutes,
                fastest: criticalTiming.fastestMinutes,
                slowest: criticalTiming.slowestMinutes,
              })}
            </p>
            <p className={`text-xs font-semibold ${criticalTiming.overTarget > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {criticalTiming.overTarget > 0
                ? t('lab.analytics.criticalOverTarget', { count: criticalTiming.overTarget, target: CRITICAL_NOTIFY_TARGET_MINUTES })
                : t('lab.analytics.criticalWithinTarget', { target: CRITICAL_NOTIFY_TARGET_MINUTES })}
            </p>
          </>
        )}
        {/* QA-454: translated, start/end columns, cards on a phone. */}
        {criticals.length === 0 ? null : isPhone ? (
          <ul className="mt-3 space-y-2">
            {criticals.map((c) => (
              <li key={c.id} className="rounded-xl border border-slate-100 bg-white p-3 text-sm">
                <div className="font-semibold text-slate-900">{c.patientName}</div>
                <div className="text-xs text-slate-600">{c.testName} · {c.valueLabel}</div>
                <div className="mt-1 text-xs">{criticalStatus(c)} · {criticalMinutes(c)}</div>
              </li>
            ))}
          </ul>
        ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-100">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
              <tr>
                {(['patient', 'test', 'value', 'notifiedIn', 'status'] as const).map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 text-start">
                    {t(`lab.analytics.criticalColumns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {criticals.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{c.patientName}</td>
                  <td className="px-3 py-2 text-slate-700">{c.testName}</td>
                  <td className="px-3 py-2 text-slate-700" dir="ltr">{c.valueLabel}</td>
                  <td className="px-3 py-2 text-slate-600">{criticalMinutes(c)}</td>
                  <td className="px-3 py-2">{criticalStatus(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </SectionCard>

      <div className="grid gap-4 xl:grid-cols-2">
        {showLab ? (
        <SectionCard>
          <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.analytics.topLab')}</h3>
          {figures.topLabTests.length === 0 ? <p className="mt-3 text-xs text-slate-500">{t('lab.analytics.noneInPeriod')}</p> : null}
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {figures.topLabTests.map((m) => (
              <div key={m.label} className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                <span className="font-semibold text-slate-700">{m.label}</span>
                <span className="font-['DM_Mono'] text-lg font-bold text-indigo-700">{formatNumber(m.count)}</span>
              </div>
            ))}
          </div>
        </SectionCard>
        ) : null}
        {showRad ? (
        <SectionCard>
          <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{t('lab.analytics.topImaging')}</h3>
          {figures.topImagingStudies.length === 0 ? <p className="mt-3 text-xs text-slate-500">{t('lab.analytics.noneInPeriod')}</p> : null}
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {figures.topImagingStudies.map((m) => (
              <div key={m.label} className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                <span className="font-semibold text-slate-700">{m.label}</span>
                <span className="font-['DM_Mono'] text-lg font-bold text-blue-700">{formatNumber(m.count)}</span>
              </div>
            ))}
          </div>
        </SectionCard>
        ) : null}
      </div>

      {/* QA-453: "99.7% · 2 failed (resolved) · 0 currently failed" was fixed text. */}
      <SectionCard className="bg-gradient-to-br from-emerald-50 to-blue-50">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-['Plus_Jakarta_Sans'] text-2xl font-bold text-emerald-700">
              {nabidh.percent !== null ? t('lab.analytics.percent', { percent: nabidh.percent }) : '—'}
            </div>
            <p className="text-sm text-slate-700">{t('lab.analytics.nabidhRate', { sent: nabidh.sent, total: nabidh.total })}</p>
            <p className="text-xs text-slate-500">{t('lab.analytics.nabidhOpen', { pending: nabidh.pending, failed: nabidh.failed })}</p>
          </div>
          <Link
            to="/lab/nabidh"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            {t('lab.analytics.openNabidh')}
          </Link>
        </div>
      </SectionCard>

      {/* QA-450: "Export Reports" downloaded patient names (Critical Value Log) and a few counts
          named as DHA reports. Removed for now. */}
    </div>
  );
};

// ============================================================================
// PROFILE
// ============================================================================

const LICENCE_TONE: Record<LicenceStatus, string> = {
  valid: 'text-emerald-700',
  expiring: 'text-amber-700',
  expired: 'text-rose-700',
  unknown: 'text-slate-600',
  missing: 'text-slate-500',
};

/** QA-455: the licence status from its recorded expiry (was "✅ Valid" whatever the date). */
const LicenceStatusLine = ({ expiry }: { expiry: string | null | undefined }) => {
  const { t } = useTranslation();
  const status = licenceStatus(expiry);
  return (
    <p className={`mt-1 text-sm font-semibold ${LICENCE_TONE[status]}`}>
      {t(`lab.licence.${status}`, { expiry: expiry?.trim() ?? '' })}
    </p>
  );
};

/** Initials from the facility name when no short code is recorded. */
const facilityInitials = (name: string | null | undefined) =>
  (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

/** Recorded accreditations ("CAP Accredited ✅ | ISO 15189:2022 ✅") as a list, without ticks. */
const accreditationList = (text: string | null | undefined) =>
  (text ?? '')
    .split('|')
    .map((part) => part.replace(/✅/g, '').trim())
    .filter(Boolean);

const countLabels = (labels: string[]) => {
  const counts = new Map<string, number>();
  labels.forEach((label) => counts.set(label, (counts.get(label) ?? 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

// QA-456: each tab shows its own content (the tabs never changed what was shown).
const PROFILE_TABS = ['facility', 'labAccreditation', 'radiologyAccreditation', 'menu', 'staff', 'integrations'] as const;
type ProfileTab = (typeof PROFILE_TABS)[number];

const LicenceCard = ({
  title,
  licence,
  expiry,
  accreditations,
}: {
  title: string;
  licence: string | null | undefined;
  expiry: string | null | undefined;
  accreditations: string | null | undefined;
}) => {
  const { t } = useTranslation();
  const list = accreditationList(accreditations);
  return (
    <SectionCard>
      <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{title}</h3>
      <p className="mt-2 font-['DM_Mono'] text-sm font-bold text-slate-900" dir="ltr">{licence || '—'}</p>
      <LicenceStatusLine expiry={expiry} />
      <h4 className="mt-4 text-xs font-bold text-slate-600">{t('lab.profile.accreditations')}</h4>
      {list.length === 0 ? (
        <p className="mt-1 text-xs text-slate-500">{t('lab.profile.noneRecorded')}</p>
      ) : (
        <ul className="mt-1 list-disc space-y-1 ps-5 text-sm text-slate-700">
          {list.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
};

const ProfilePage = ({ data }: { data: LabPortalData | null }) => {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<ProfileTab>('facility');
  const tabsId = useId();
  const facility = data?.facility;
  const meta = data?.facilityMeta;
  const initials = meta?.shortCode || facilityInitials(facility?.name);
  const testCounts = countLabels((data?.samples ?? []).flatMap((sample) => sample.testNames));
  const studyCounts = countLabels(
    (data?.imagingStudies ?? []).filter((study) => study.status !== 'rejected').map((study) => study.studyName),
  );
  const nabidhEvents = data?.nabidhEvents ?? [];
  const nabidhSummary = summarizeNabidh(nabidhEvents);
  const nabidhSent = nabidhEvents.filter((event) => event.status === 'submitted').length;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const rtl = document.documentElement.dir === 'rtl';
    const next = PROFILE_TABS[(index + (rtl ? -step : step) + PROFILE_TABS.length) % PROFILE_TABS.length];
    setTab(next);
    document.getElementById(`${tabsId}-tab-${next}`)?.focus();
  };

  return (
    <div className="space-y-4">
      <SectionCard className="p-4">
        <div role="tablist" aria-label={t('lab.profile.tabsLabel')} className="flex flex-wrap gap-2">
          {PROFILE_TABS.map((id, index) => (
            <button
              type="button"
              key={id}
              id={`${tabsId}-tab-${id}`}
              role="tab"
              aria-selected={tab === id}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${tab === id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              {t(`lab.profile.tabs.${id}`)}
            </button>
          ))}
        </div>
      </SectionCard>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-tab-${tab}`}>
        {tab === 'facility' ? (
          <SectionCard>
            <div className="flex items-start gap-4">
              {initials ? (
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 font-['DM_Mono'] text-xl font-bold text-indigo-600" aria-hidden="true">
                  {initials}
                </div>
              ) : null}
              <div>
                <h2 className="font-['Plus_Jakarta_Sans'] text-2xl font-bold text-slate-900">{facility?.name}</h2>
                {meta?.arabicName ? <p className="text-sm text-slate-500" dir="rtl">{meta.arabicName}</p> : null}
                <p className="mt-2 text-sm text-slate-500">{facility?.address}</p>
              </div>
            </div>
            {/* QA-456: only recorded details ("Diagnostic Centre", "24/7" and a ✅ were filled in). */}
            <div className="mt-6 grid gap-3 md:grid-cols-2">
              {(
                [
                  ['type', meta?.facilityType],
                  ['hours', meta?.operatingHours],
                  ['phone', facility?.phone],
                  ['email', facility?.email],
                  ['website', meta?.website],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="rounded-xl bg-slate-50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 rtl:tracking-normal">
                    {t(`lab.profile.fields.${key}`)}
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900" dir={key === 'type' || key === 'hours' ? undefined : 'ltr'}>
                    {value || '—'}
                  </div>
                </div>
              ))}
            </div>
            {/* QA-455: both DHA licences with their real status; details on the accreditation tabs. */}
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {(
                [
                  ['labLicence', meta?.dhaLabLicense, meta?.dhaLabExpiry],
                  ['radiologyLicence', meta?.dhaRadiologyLicense, meta?.dhaRadiologyExpiry],
                ] as const
              ).map(([key, licence, expiry]) => (
                <div key={key} className="rounded-xl border border-slate-100 p-3">
                  <div className="text-xs font-bold text-slate-600">{t(`lab.profile.${key}`)}</div>
                  <div className="mt-1 font-['DM_Mono'] text-sm font-bold text-slate-900" dir="ltr">{licence || '—'}</div>
                  <LicenceStatusLine expiry={expiry} />
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {tab === 'labAccreditation' ? (
          <LicenceCard
            title={t('lab.profile.labLicence')}
            licence={meta?.dhaLabLicense}
            expiry={meta?.dhaLabExpiry}
            accreditations={meta?.dhaLabAccreditations}
          />
        ) : null}

        {tab === 'radiologyAccreditation' ? (
          <LicenceCard
            title={t('lab.profile.radiologyLicence')}
            licence={meta?.dhaRadiologyLicense}
            expiry={meta?.dhaRadiologyExpiry}
            accreditations={meta?.dhaRadiologyAccreditations}
          />
        ) : null}

        {tab === 'menu' ? (
          <SectionCard>
            <p className="text-xs text-slate-500">{t('lab.profile.menuNote')}</p>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {(
                [
                  ['menuTests', testCounts],
                  ['menuStudies', studyCounts],
                ] as const
              ).map(([key, rows]) => (
                <div key={key}>
                  <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
                    {t(`lab.profile.${key}`, { count: rows.length })}
                  </h3>
                  {rows.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">{t('lab.profile.noneYet')}</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-100">
                      {rows.map(([label, count]) => (
                        <li key={label} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="text-slate-800">{label}</span>
                          <span className="font-['DM_Mono'] text-xs text-slate-500">{t('lab.profile.timesOrdered', { count })}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {tab === 'staff' ? (
          // QA-457: the lab's own team from lab_list_staff (names and roles only).
          <SectionCard>
            {data?.staffLoaded === false ? (
              <p className="text-sm text-amber-800" role="status">{t('lab.profile.staffNotLoaded')}</p>
            ) : (data?.staff ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">{t('lab.profile.noStaff')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {(data?.staff ?? []).map((member, index) => (
                  <li key={`${member.fullName}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {member.fullName || t('lab.profile.unnamed')}
                        {member.isMe ? (
                          <span className="ms-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">{t('lab.profile.you')}</span>
                        ) : null}
                      </div>
                      <div className="text-xs text-slate-500">
                        {t(`lab.profile.roles.${member.roleLabel}`, { defaultValue: member.roleLabel })} ·{' '}
                        {t('lab.profile.memberSince', { date: formatLabDayMonth(member.memberSince, i18n.language) })}
                      </div>
                    </div>
                    {member.isActive ? null : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">{t('lab.profile.inactive')}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : null}

        {tab === 'integrations' ? (
          <SectionCard>
            <dl className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs font-bold text-slate-500">{t('lab.profile.nabidhVendor')}</dt>
                <dd className="mt-1 font-['DM_Mono'] text-sm font-bold text-slate-900" dir="ltr">{meta?.nabidhVendorId || '—'}</dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs font-bold text-slate-500">{t('lab.profile.nabidhRecords')}</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">
                  {t('lab.analytics.nabidhRate', { sent: nabidhSent, total: nabidhSummary.total })}
                </dd>
                <dd className="text-xs text-slate-500">
                  {t('lab.analytics.nabidhOpen', { pending: nabidhSummary.pending, failed: nabidhSummary.failed })}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs font-bold text-slate-500">{t('lab.profile.fields.integration')}</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{meta?.ceenaixIntegration || '—'}</dd>
              </div>
            </dl>
            <Link to="/lab/nabidh" className="mt-4 inline-flex rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
              {t('lab.analytics.openNabidh')}
            </Link>
          </SectionCard>
        ) : null}
      </div>
    </div>
  );
};

// ============================================================================
// SETTINGS
// ============================================================================

/**
 * QA-458: the settings looked like buttons and switches but saved nothing, and nothing in the
 * portal uses them. They are shown as read-only values with a note until they are wired up.
 */
const SettingsPage = ({ data }: { data: LabPortalData | null }) => {
  const { t } = useTranslation();
  // QA-459: the recorded setting texts in the page language when a translation exists.
  const known = t('lab.settings.text', { returnObjects: true }) as Record<string, string> | string;
  const text = (value: string) => (typeof known === 'object' && known[value]) || value;
  const sectionGroups = useMemo(() => {
    const settings = data?.settings ?? [];
    const map = new Map<string, typeof settings>();
    settings.forEach((s) => {
      const group = map.get(s.section) ?? [];
      group.push(s);
      map.set(s.section, group);
    });
    return Array.from(map.entries());
  }, [data?.settings]);

  return (
    <div className="space-y-4">
      {/* QA-625 (B-M10): patient booking windows, limit and preparation notes, in use. */}
      <LabBookingSettingsCard labId={data?.facility?.id} />
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600" role="note">
        {t('lab.settings.notInUse')}
      </p>
      {sectionGroups.length === 0 ? <EmptyState label={t('lab.settings.none')} /> : null}
      {sectionGroups.map(([section, items]) => (
        <SectionCard key={section}>
          <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
            {t('lab.settings.section', { section: text(section) })}
          </h2>
          <dl className="space-y-4">
            {items.map((setting) => {
              const selected = setting.options.find((option) => option.isSelected);
              return (
                <div key={setting.id} className="border-b border-slate-100 pb-4 last:border-b-0 last:pb-0">
                  <dt className="font-semibold text-slate-900">{text(setting.label)}</dt>
                  <dd className="mt-1 text-sm text-slate-600">
                    {text(setting.options.length > 0 ? selected?.label ?? setting.value : setting.value)}
                    {setting.options.length === 0 && !setting.enabled ? ` · ${t('lab.settings.off')}` : ''}
                  </dd>
                  {setting.options.length > 1 ? (
                    <dd className="mt-1 text-xs text-slate-400">
                      {t('lab.settings.choices', { choices: setting.options.map((option) => text(option.label)).join(' · ') })}
                    </dd>
                  ) : null}
                </div>
              );
            })}
          </dl>
        </SectionCard>
      ))}
    </div>
  );
};

// ============================================================================
// Page body router
// ============================================================================

/** QA-459: translated loading text. */
const LoadingWorkspace = () => {
  const { t } = useTranslation();
  return <EmptyState label={t('lab.loadingWorkspace')} />;
};

const LabPageBody = ({ page, context }: { page: LabPage; context: LabPageContext }) => {
  if (context.loading && !context.data) {
    return <LoadingWorkspace />;
  }

  switch (page) {
    case 'dashboard':
      return <DashboardView context={context} />;
    case 'queue':
      return <LabQueuePage context={context} />;
    case 'orders':
      return <LabOrdersPage context={context} />;
    case 'results':
      return <LabResultsPage context={context} />;
    case 'qc':
      return <QualityControlView context={context} />;
    case 'imaging-queue':
      return <ImagingQueueView context={context} />;
    case 'imaging-orders':
      return <ImagingOrdersPage context={context} />;
    case 'imaging-reports':
      return <RadiologyReportsPage context={context} />;
    case 'imaging-equipment':
      return <EquipmentPage context={context} department="radiology" />;
    case 'equipment':
      return <EquipmentPage context={context} department="laboratory" />;
    case 'nabidh':
      return <NabidhPage context={context} />;
    case 'analytics':
      return <AnalyticsView data={context.data} />;
    case 'profile':
      return <ProfilePage data={context.data} />;
    case 'settings':
      return <SettingsPage data={context.data} />;
    case 'notifications':
      return <LabNotificationsPanel />;
    case 'messages':
      return <MessagesWorkspace role="lab" />;
    default:
      return null;
  }
};

// ============================================================================
// Exports
// ============================================================================

export const LabDashboard = () => <LabRoute page="dashboard" />;
export const LabQueue = () => <LabRoute page="queue" />;
export const LabOrders = () => <LabRoute page="orders" />;
export const LabResults = () => <LabRoute page="results" />;
export const LabQualityControl = () => <LabRoute page="qc" />;
export const LabImagingQueue = () => <LabRoute page="imaging-queue" />;
export const LabImagingOrders = () => <LabRoute page="imaging-orders" />;
export const LabRadiologyReports = () => <LabRoute page="imaging-reports" />;
export const LabImagingEquipment = () => <LabRoute page="imaging-equipment" />;
export const LabEquipment = () => <LabRoute page="equipment" />;
export const LabNabidhSync = () => <LabRoute page="nabidh" />;
export const LabAnalytics = () => <LabRoute page="analytics" />;
export const LabProfile = () => <LabRoute page="profile" />;
export const LabSettings = () => <LabRoute page="settings" />;
export const LabNotifications = () => <LabRoute page="notifications" />;
export const LabMessages = () => <LabRoute page="messages" />;

export const LabReferrals = LabQueue;
export const LabResultEntry = LabResults;
export const LabRadiology = LabImagingQueue;
