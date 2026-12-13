import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Building,
  Bot,
  Brain,
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  FileText,
  Layers,
  LockKeyhole,
  LogOut,
  Phone,
  Plug,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Stethoscope,
  Terminal,
  UserCog,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  DhaLicenceDecisionForm,
  type DhaLicenceTarget,
} from '../../components/admin/DhaLicenceReview';
import { ClinicsView } from './Clinics';
import {
  createOrganization,
  setAdminInsurancePlanActive,
  updateAdminUserAccountStatus,
  updateAdminUserRole,
  upsertAdminInsurancePlan,
  useAdminAiAnalytics,
  useAdminAiDashboard,
  useAdminCompliance,
  useAdminDashboard,
  useAdminDiagnostics,
  useAdminInsurancePartners,
  useAdminInsurancePlans,
  useAdminMetrics,
  useAdminOrganizations,
  useAdminPatientDirectory,
  useAdminSystemHealth,
  useAdminUserDirectory,
  normalizeAdminUserSearch,
  normalizeAdminSearch,
  ADMIN_AUDIT_ACTIONS,
  ADMIN_SECURITY_KINDS,
  useAdminAuditList,
  useAdminSecurityList,
  useAdminDoctorList,
  useAdminDoctorSummary,
  useAdminOrganizationMemberCounts,
} from '../../hooks';
import type {
  AdminAuditAction,
  AdminAuditListRow,
  AdminSecurityEventRow,
  AdminSecurityKind,
  AdminDoctorLicenceGroup,
  AdminDoctorListRow,
  AdminComplianceData,
  AdminDiagnosticsData,
  CreateOrganizationInput,
} from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import type {
  AdminAiAnalyticsPayload,
  AdminAiDashboardPayload,
  AdminDashboardPayload,
  AdminInsurancePartnerRow,
  AdminMetricsPayload,
  AdminPatientRow,
  AdminSystemHealthPayload,
  AdminUserRow,
  InsurancePlan,
  Organization,
  ServiceHealthSnapshot,
  UserRole,
} from '../../types';
import { UserChangeDialog, type UserChange } from './UserChangeDialog';
import { OrgEditDialog } from './OrgEditDialog';
import { OrgMembersDialog } from './OrgMembersDialog';
import { OrgStatusDialog } from './OrgStatusDialog';
import { useRoleLabel } from './admin-roles';
import { IncidentsRegister } from './IncidentsRegister';
import { adminActionErrorMessage } from './admin-errors';
import { useIsPhone } from '../../hooks/use-is-phone';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';

// ---------------------------------------------------------------------------
// Types & helpers
// ---------------------------------------------------------------------------

type AdminPage =
  | 'dashboard'
  | 'patients'
  | 'doctors'
  | 'organizations'
  | 'insurance'
  | 'ai'
  | 'integrations'
  | 'revenue'
  | 'nabidh'
  | 'compliance'
  | 'audit'
  | 'security'
  | 'system'
  | 'diagnostics'
  | 'settings'
  | 'users'
  | 'clinics';

interface AdminContext {
  metrics: AdminMetricsPayload | null;
  organizations: Organization[];
  compliance: AdminComplianceData | null;
  systemHealth: AdminSystemHealthPayload | null;
  aiAnalytics: AdminAiAnalyticsPayload | null;
  diagnostics: AdminDiagnosticsData | null;
  dashboard: AdminDashboardPayload | null;
  patients: AdminPatientRow[];
  insurancePartners: AdminInsurancePartnerRow[];
  insurancePlans: InsurancePlan[];
  aiDashboard: AdminAiDashboardPayload | null;
  loading: boolean;
  error: string | null;
  refreshOrganizations: () => void;
  refreshCompliance: () => void;
  complianceError: string | null;
  refreshInsurancePlans: () => void;
  refetchAll: () => void;
}

interface AdminNavItem {
  page: AdminPage;
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: string | number | null;
  badgeTone?: 'teal' | 'amber' | 'red' | 'blue';
}

interface AdminNavSection {
  label: string;
  items: AdminNavItem[];
}

const titleCase = (value: string) =>
  value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());

const formatNumber = (value: number | null | undefined) =>
  typeof value === 'number' ? value.toLocaleString() : '0';

const formatAed = (value: number | null | undefined) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return 'AED 0';
  if (value >= 1_000_000) return `AED ${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `AED ${(value / 1_000).toFixed(0)}K`;
  return `AED ${value.toLocaleString()}`;
};

const formatDate = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

const todayStamp = () =>
  new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const todayTime = () =>
  `${new Date().toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  })} GST`;

const compactBadge = (value: number | undefined) => {
  if (typeof value !== 'number' || value <= 0) return undefined;
  if (value >= 1000) return value.toLocaleString();
  return value;
};

const buildAdminSections = (context: AdminContext): AdminNavSection[] => {
  const ctx = context.dashboard?.context;
  return [
    {
      label: 'OVERVIEW',
      items: [
        {
          page: 'dashboard',
          href: '/admin/dashboard',
          label: 'Dashboard',
          icon: BarChart3,
          badge: compactBadge(context.dashboard?.issues.length ?? ctx?.open_issues),
          badgeTone: 'amber',
        },
      ],
    },
    {
      label: 'USERS & ORGANIZATIONS',
      items: [
        {
          page: 'patients',
          href: '/admin/patients',
          label: 'Patients',
          icon: Users,
          badge: compactBadge(ctx?.total_patients),
          badgeTone: 'teal',
        },
        {
          page: 'doctors',
          href: '/admin/doctors',
          label: 'Doctors',
          icon: Stethoscope,
          badge: compactBadge(ctx?.pending_doctors),
          badgeTone: 'amber',
        },
        {
          page: 'organizations',
          href: '/admin/organizations',
          label: 'Organizations',
          icon: Building2,
          badge: compactBadge(context.dashboard?.orgsSummary.total ?? context.organizations.length),
          badgeTone: 'blue',
        },
        // QA-496: /admin/clinics opened in the old frame with its own menu; it is now part of this frame.
        {
          page: 'clinics',
          href: '/admin/clinics',
          label: 'Clinics',
          icon: Building,
        },
        {
          page: 'insurance',
          href: '/admin/insurance',
          label: 'Insurance',
          icon: ShieldCheck,
        },
        // QA-474: /admin/users (roles, suspend, reactivate) had no menu entry.
        {
          page: 'users',
          href: '/admin/users',
          label: 'Users',
          icon: UserCog,
        },
      ],
    },
    {
      label: 'PLATFORM',
      items: [
        {
          page: 'ai',
          href: '/admin/ai',
          label: 'AI Analytics',
          icon: Brain,
          badge: compactBadge(ctx?.ai_sessions_today),
          badgeTone: 'teal',
        },
        {
          page: 'integrations',
          href: '/admin/integrations',
          label: 'Integrations',
          icon: Plug,
          badge: degradedServiceCount(context.systemHealth) > 0 ? '⚠️' : undefined,
          badgeTone: 'amber',
        },
        {
          page: 'revenue',
          href: '/admin/revenue',
          label: 'Revenue',
          icon: CircleDollarSign,
        },
        {
          page: 'nabidh',
          href: '/admin/nabidh',
          label: 'NABIDH',
          icon: Activity,
        },
      ],
    },
    {
      label: 'COMPLIANCE & SECURITY',
      items: [
        {
          page: 'compliance',
          href: '/admin/compliance',
          label: 'DHA Compliance',
          icon: Shield,
          badge: compactBadge(context.compliance?.openIncidentCount),
          badgeTone: 'red',
        },
        {
          page: 'audit',
          href: '/admin/audit',
          label: 'Audit Logs',
          icon: ClipboardList,
        },
        {
          page: 'security',
          href: '/admin/security',
          label: 'Security',
          icon: LockKeyhole,
          // QA-501: the Security page no longer lists incidents (they stay on DHA Compliance).
        },
      ],
    },
    {
      label: 'SYSTEM',
      items: [
        {
          page: 'system',
          href: '/admin/system-health',
          label: 'System Health',
          icon: Terminal,
        },
        {
          page: 'settings',
          href: '/admin/platform-settings',
          label: 'Platform Settings',
          icon: Settings,
        },
      ],
    },
  ];
};

const degradedServiceCount = (systemHealth: AdminSystemHealthPayload | null) => {
  const services = [
    ...(systemHealth?.services ?? []),
    ...(systemHealth?.integrations ?? []),
    ...(systemHealth?.aiServices ?? []),
  ];
  return services.filter((service) => service.status !== 'healthy').length;
};

const useAdminContextValue = (): AdminContext => {
  const metrics = useAdminMetrics();
  const organizations = useAdminOrganizations();
  const compliance = useAdminCompliance();
  const systemHealth = useAdminSystemHealth();
  const aiAnalytics = useAdminAiAnalytics();
  const diagnostics = useAdminDiagnostics();
  const dashboard = useAdminDashboard();
  const patients = useAdminPatientDirectory();
  const insurancePartners = useAdminInsurancePartners();
  const insurancePlans = useAdminInsurancePlans();
  const aiDashboard = useAdminAiDashboard();

  const error =
    [
      metrics.error,
      organizations.error,
      compliance.error,
      systemHealth.error,
      aiAnalytics.error,
      diagnostics.error,
      dashboard.error,
      patients.error,
      insurancePartners.error,
      insurancePlans.error,
      aiDashboard.error,
    ].find(Boolean) ?? null;

  return {
    metrics: metrics.data ?? null,
    organizations: organizations.data ?? [],
    compliance: compliance.data ?? null,
    systemHealth: systemHealth.data ?? null,
    aiAnalytics: aiAnalytics.data ?? null,
    diagnostics: diagnostics.data ?? null,
    dashboard: dashboard.data ?? null,
    patients: patients.data ?? [],
    insurancePartners: insurancePartners.data ?? [],
    insurancePlans: insurancePlans.data ?? [],
    aiDashboard: aiDashboard.data ?? null,
    loading:
      metrics.loading ||
      organizations.loading ||
      compliance.loading ||
      systemHealth.loading ||
      aiAnalytics.loading ||
      diagnostics.loading ||
      dashboard.loading ||
      patients.loading ||
      insurancePartners.loading ||
      insurancePlans.loading ||
      aiDashboard.loading,
    error,
    refreshOrganizations: organizations.refetch,
    refreshCompliance: compliance.refetch,
    complianceError: compliance.error ?? null,
    refreshInsurancePlans: insurancePlans.refetch,
    refetchAll: () => {
      void metrics.refetch();
      void organizations.refetch();
      void compliance.refetch();
      void systemHealth.refetch();
      void aiAnalytics.refetch();
      void diagnostics.refetch();
      void dashboard.refetch();
      void patients.refetch();
      void insurancePartners.refetch();
      void insurancePlans.refetch();
      void aiDashboard.refetch();
    },
  };
};

// ---------------------------------------------------------------------------
// Shell (sidebar + header)
// ---------------------------------------------------------------------------

const navTone = (tone: AdminNavItem['badgeTone']) => {
  if (tone === 'red') return 'bg-red-500/15 text-red-300';
  if (tone === 'amber') return 'bg-amber-500/15 text-amber-300';
  if (tone === 'blue') return 'bg-blue-500/15 text-blue-300';
  return 'bg-teal-500/15 text-teal-300';
};

const SidebarSectionHeading = ({ label }: { label: string }) => (
  <div className="px-5 pb-2 pt-3 text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">
    {label}
  </div>
);

const SidebarLink = ({ item, current }: { item: AdminNavItem; current: boolean }) => {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.href}
      className={({ isActive }) => {
        const active = isActive || current;
        return `mx-2 flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition ${
          active
            ? 'bg-teal-500/10 font-semibold text-teal-200 ring-1 ring-teal-500/20'
            : 'text-slate-400 hover:bg-slate-900 hover:text-white'
        }`;
      }}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1 truncate">{item.label}</span>
      {item.badge !== undefined && item.badge !== null && item.badge !== 0 ? (
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${navTone(item.badgeTone)}`}>
          {item.badge}
        </span>
      ) : null}
    </NavLink>
  );
};

// Module-level CSV downloader: builds a simple CSV from an array of records,
// escapes embedded quotes/newlines, and triggers a browser download.
const exportRowsToCsv = (rows: Record<string, unknown>[], filename: string) => {
  if (!rows.length) return;
  const columns = Array.from(
    rows.reduce<Set<string>>((acc, row) => {
      Object.keys(row).forEach((key) => acc.add(key));
      return acc;
    }, new Set<string>()),
  );
  const escape = (raw: unknown): string => {
    const value = raw === null || raw === undefined ? '' : String(raw);
    return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  };
  const lines = [columns.join(','), ...rows.map((row) => columns.map((c) => escape(row[c])).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const titleForPage = (page: AdminPage): string => {
  const map: Record<AdminPage, string> = {
    dashboard: 'Platform Dashboard',
    patients: 'Patients',
    doctors: 'Doctors',
    organizations: 'Organizations',
    insurance: 'Insurance Partners',
    ai: 'AI Analytics',
    integrations: 'Integrations',
    revenue: 'Revenue',
    nabidh: 'NABIDH',
    compliance: 'DHA Compliance',
    audit: 'Audit Logs',
    security: 'Security',
    system: 'System Health',
    diagnostics: 'Diagnostics',
    settings: 'Platform Settings',
    users: 'Users',
    clinics: 'Clinics',
  };
  return map[page];
};

const AdminShell = ({
  page,
  context,
  children,
}: {
  page: AdminPage;
  context: AdminContext;
  children: ReactNode;
}) => {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const sections = useMemo(() => buildAdminSections(context), [context]);
  const ctx = context.dashboard?.context;
  const displayName = ctx?.super_admin_name || profile?.full_name || 'Dr. Parnia Yazdkhasti';
  const roleLabel = ctx?.super_admin_role_label || 'CEO & Co-Founder · AryAiX LLC';
  const initials = displayName
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const handleSignOut = async () => {
    const { error } = await signOut();
    if (!error) navigate('/auth/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-slate-50 font-['Inter'] text-slate-900">
      <aside className="sticky top-0 hidden h-screen w-[260px] shrink-0 flex-col bg-[#0f1f3a] text-white shadow-lg lg:flex">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-400 to-teal-600 font-bold">
            C
          </div>
          <div>
            <div className="font-['Plus_Jakarta_Sans'] text-base font-bold leading-tight">CeenAiX</div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-teal-300">
              Super Admin Portal
            </div>
          </div>
        </div>

        <div className="space-y-3 px-4 py-4">
          <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-[11px] font-bold uppercase tracking-wider">
            <span className="inline-flex items-center gap-1.5 text-teal-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-teal-400" />
              {ctx?.environment_label || 'PRODUCTION'}
            </span>
            <span className="text-slate-300">{ctx?.platform_version || 'v2.4.1'}</span>
          </div>

          <div className="rounded-xl bg-black/20 p-3 ring-1 ring-white/5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-purple-500 to-fuchsia-600 text-sm font-bold">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold">{displayName}</div>
                <div className="truncate text-[11px] text-slate-300">{roleLabel}</div>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between text-[11px] font-bold">
              <span className="rounded-full bg-teal-500/15 px-2 py-1 text-teal-300">
                Super Admin · Full Access
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Active
              </span>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto pb-3">
          {sections.map((section) => (
            <div key={section.label}>
              <SidebarSectionHeading label={section.label} />
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <SidebarLink
                    key={item.href}
                    item={item}
                    current={location.pathname === item.href || page === item.page}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-4 py-3">
          <div className="mb-3 flex items-center gap-2 text-[11px] font-bold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> All Systems Operational
          </div>
          <div className="mb-3 text-[11px] text-slate-400">
            CeenAiX {ctx?.platform_version || 'v2.4.1'} · {ctx?.environment_label || 'Production'}
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="flex w-full items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-300 transition hover:bg-rose-500/20"
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-slate-500">
            Admin Portal <ChevronRight className="h-3.5 w-3.5" />{' '}
            <span className="truncate font-semibold text-slate-700">{titleForPage(page)}</span>
          </div>
          <div className="ml-4 hidden max-w-md flex-1 items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-500 lg:flex">
            <Search className="mr-2 h-4 w-4" />
            <input
              placeholder="Search users, doctors, organizations, audit logs..."
              className="w-full bg-transparent placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 md:inline">
              {formatNumber(ctx?.active_sessions ?? context.metrics?.totals.users ?? 0)} active sessions
            </span>
            {context.dashboard?.issues.length ? (
              <span className="hidden rounded-full bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-700 md:inline">
                {context.dashboard.issues.length} issues detected
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => navigate('/admin/audit')}
              className="relative rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-100"
              aria-label="Open audit log"
              title="Open audit log"
            >
              <Bell className="h-4 w-4" />
              {context.dashboard?.issues.length ? (
                <span className="absolute -right-1 -top-1 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                  {context.dashboard.issues.length}
                </span>
              ) : null}
            </button>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-purple-500 to-fuchsia-600 text-sm font-bold text-white">
              {initials}
            </div>
          </div>
        </header>

        <nav className="lg:hidden flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          {sections.flatMap((section) => section.items).map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.href || page === item.page;
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => navigate(item.href)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0f1f3a] text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
                {item.badge ? (
                  <span className="rounded-full bg-teal-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {context.error ? (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
            >
              Failed to load admin data: {context.error}
              <button
                type="button"
                onClick={() => context.refetchAll()}
                className="ml-2 font-semibold underline"
              >
                Retry
              </button>
            </div>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

const Card = ({
  children,
  className = '',
  shadow = true,
}: {
  children: ReactNode;
  className?: string;
  shadow?: boolean;
}) => (
  <section
    className={`rounded-2xl border border-slate-200 bg-white p-5 ${shadow ? 'shadow-sm' : ''} ${className}`}
  >
    {children}
  </section>
);

const Pill = ({
  children,
  tone = 'slate',
  className = '',
}: {
  children: ReactNode;
  tone?: 'teal' | 'amber' | 'rose' | 'blue' | 'slate' | 'emerald' | 'purple' | 'violet';
  className?: string;
}) => {
  const tones = {
    teal: 'bg-teal-50 text-teal-700 ring-teal-200',
    amber: 'bg-amber-50 text-amber-700 ring-amber-200',
    rose: 'bg-rose-50 text-rose-700 ring-rose-200',
    blue: 'bg-blue-50 text-blue-700 ring-blue-200',
    slate: 'bg-slate-100 text-slate-700 ring-slate-200',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    purple: 'bg-purple-50 text-purple-700 ring-purple-200',
    violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

const PageHeader = ({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) => (
  <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
    <div>
      <h1 className="font-['Plus_Jakarta_Sans'] text-3xl font-bold text-slate-900">{title}</h1>
      {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
    </div>
    {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
  </div>
);

const KpiTile = ({
  label,
  value,
  caption,
  trend,
  icon: Icon,
  iconTone = 'bg-teal-50 text-teal-600 ring-teal-100',
}: {
  label: string;
  value: string | number;
  caption?: string;
  trend?: string;
  icon?: LucideIcon;
  iconTone?: string;
}) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{label}</p>
        <p className="mt-2 font-['DM_Mono'] text-3xl font-bold text-slate-900">{value}</p>
      </div>
      {Icon ? (
        <div className={`flex h-10 w-10 items-center justify-center rounded-xl ring-1 ${iconTone}`}>
          <Icon className="h-5 w-5" />
        </div>
      ) : null}
    </div>
    {caption ? <p className="mt-3 text-sm text-slate-500">{caption}</p> : null}
    {trend ? <p className="mt-1 text-xs font-bold text-emerald-600">{trend}</p> : null}
  </div>
);

// ---------------------------------------------------------------------------
// Dashboard view
// ---------------------------------------------------------------------------

const issuesIcon: Record<string, LucideIcon> = {
  license: AlertTriangle,
  security: LockKeyhole,
  integration: Plug,
};

const issueTone = (severity: string) => {
  if (severity === 'critical' || severity === 'high') return 'border-rose-200 bg-rose-50';
  if (severity === 'medium') return 'border-amber-200 bg-amber-50';
  return 'border-blue-200 bg-blue-50';
};

const issueIconTone = (severity: string) => {
  if (severity === 'critical' || severity === 'high') return 'bg-rose-100 text-rose-600';
  if (severity === 'medium') return 'bg-amber-100 text-amber-600';
  return 'bg-blue-100 text-blue-600';
};

const issueCtaRoute = (ctaKind: string | null, category: string | null): string => {
  const kind = (ctaKind ?? '').toLowerCase();
  const cat = (category ?? '').toLowerCase();
  if (kind.includes('license') || cat === 'license') return '/admin/doctors';
  if (kind.includes('security') || cat === 'security') return '/admin/security';
  if (kind.includes('integration') || cat === 'integration') return '/admin/integrations';
  if (kind.includes('compliance') || cat === 'compliance') return '/admin/compliance';
  if (kind.includes('audit')) return '/admin/audit';
  if (kind.includes('revenue') || kind.includes('billing')) return '/admin/revenue';
  if (kind.includes('nabidh')) return '/admin/nabidh';
  if (kind.includes('user')) return '/admin/users';
  if (kind.includes('org') || kind.includes('tenant')) return '/admin/organizations';
  if (kind.includes('ai')) return '/admin/ai-analytics';
  return '/admin/diagnostics';
};

const RevenueBars = ({
  revenueDaily,
}: {
  revenueDaily: { day_label: string; total_aed: number; consults_aed: number; ai_aed: number; lab_aed: number; target_aed: number }[];
}) => {
  if (revenueDaily.length === 0) {
    return (
      <div className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">
        No revenue data available yet.
      </div>
    );
  }
  const max = Math.max(...revenueDaily.map((row) => Math.max(row.total_aed, row.target_aed)), 1);
  return (
    <div>
      <div className="grid h-44 grid-cols-7 items-end gap-2">
        {revenueDaily.map((row) => {
          const totalH = (row.total_aed / max) * 100;
          const consultsH = (row.consults_aed / max) * 100;
          const aiH = (row.ai_aed / max) * 100;
          return (
            <div key={row.day_label} className="flex flex-col items-center justify-end gap-1">
              <div className="flex h-full w-full items-end gap-1">
                <div
                  className="flex-1 rounded-t-md bg-emerald-500"
                  style={{ height: `${totalH}%` }}
                  title={`Total ${formatAed(row.total_aed)}`}
                />
                <div
                  className="flex-1 rounded-t-md bg-blue-500"
                  style={{ height: `${consultsH}%` }}
                  title={`Consults ${formatAed(row.consults_aed)}`}
                />
                <div
                  className="flex-1 rounded-t-md bg-purple-500"
                  style={{ height: `${aiH}%` }}
                  title={`AI ${formatAed(row.ai_aed)}`}
                />
              </div>
              <span className="text-[10px] font-bold text-slate-500">{row.day_label}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-xs">
        <span className="inline-flex items-center gap-1.5 text-slate-600">
          <span className="h-2 w-2 rounded-sm bg-emerald-500" /> Total
        </span>
        <span className="inline-flex items-center gap-1.5 text-slate-600">
          <span className="h-2 w-2 rounded-sm bg-blue-500" /> Consultations
        </span>
        <span className="inline-flex items-center gap-1.5 text-slate-600">
          <span className="h-2 w-2 rounded-sm bg-purple-500" /> AI Services
        </span>
        <span className="ml-auto text-slate-500">
          Daily target {formatAed(revenueDaily[0]?.target_aed ?? 0)}
        </span>
      </div>
    </div>
  );
};

const SystemHealthCard = ({ context }: { context: AdminContext }) => {
  const services = [
    ...(context.systemHealth?.services ?? []),
    ...(context.systemHealth?.integrations ?? []),
    ...(context.systemHealth?.aiServices ?? []),
  ];
  const degraded = degradedServiceCount(context.systemHealth);
  return (
    <Card>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">System Health</h2>
        {degraded > 0 ? (
          <Pill tone="amber">Degraded Service</Pill>
        ) : (
          <Pill tone="emerald">All Healthy</Pill>
        )}
      </div>
      <ul className="space-y-2 text-sm">
        {services.slice(0, 9).map((service) => (
          <li
            key={service.id}
            className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-100"
          >
            <div>
              <div className="font-semibold text-slate-900">{service.service_name}</div>
              <div className="text-xs text-slate-500">
                {service.message ?? service.region ?? service.category}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Pill
                tone={
                  service.status === 'healthy'
                    ? 'emerald'
                    : service.status === 'degraded'
                      ? 'amber'
                      : 'rose'
                }
              >
                {service.status}
              </Pill>
              <span className="font-['DM_Mono'] text-xs text-slate-500">
                {service.latency_ms ? `${service.latency_ms}ms` : '—'}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
};

const QuickActions = ({ context }: { context: AdminContext }) => {
  const navigate = useNavigate();
  const ctx = context.dashboard?.context;
  const actions: Array<{ label: string; value: string; icon: LucideIcon; href: string }> = [
    {
      label: 'Verify Doctor',
      value: `${formatNumber(ctx?.pending_doctors ?? 0)} pending`,
      icon: Stethoscope,
      href: '/admin/doctors',
    },
    {
      label: 'Approve Org',
      value: `${formatNumber(context.organizations.filter((org) => org.status === 'pending').length)} requests`,
      icon: Building2,
      href: '/admin/organizations',
    },
    {
      label: 'Platform Revenue',
      value: `${formatAed(ctx?.revenue_today_aed ?? 0)} today`,
      icon: CircleDollarSign,
      href: '/admin/revenue',
    },
    {
      label: 'AI Dashboard',
      value: `${formatNumber(ctx?.ai_sessions_today ?? 0)} sessions`,
      icon: Bot,
      href: '/admin/ai-analytics',
    },
    {
      label: 'DHA Compliance',
      value: `Score: ${ctx?.dha_score?.toFixed(1) ?? '—'}%`,
      icon: ShieldCheck,
      href: '/admin/compliance',
    },
    {
      label: 'Fraud Review',
      value: `${context.insurancePartners.reduce((acc, p) => acc + p.fraud_alert_count, 0)} flagged`,
      icon: AlertTriangle,
      href: '/admin/insurance',
    },
    {
      label: 'Generate Report',
      value: 'April 2026',
      icon: FileText,
      href: '/admin/revenue',
    },
    {
      label: 'System Logs',
      value: `${formatNumber(degradedServiceCount(context.systemHealth))} degraded`,
      icon: Terminal,
      href: '/admin/diagnostics',
    },
  ];
  return (
    <Card>
      <div className="mb-4">
        <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">Quick Actions</h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              type="button"
              key={action.label}
              onClick={() => navigate(action.href)}
              className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:border-teal-300 hover:bg-teal-50/30"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">{action.label}</div>
                <div className="truncate text-xs text-slate-500">{action.value}</div>
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
};

const DashboardView = ({ context }: { context: AdminContext }) => {
  const navigate = useNavigate();
  const ctx = context.dashboard?.context;
  const issues = context.dashboard?.issues ?? [];
  const portals = context.dashboard?.portals ?? [];
  const liveActivity = context.dashboard?.liveActivity ?? [];
  const checklist = context.dashboard?.complianceChecklist ?? [];
  const licenseAlerts = context.dashboard?.licenseAlerts ?? [];
  const revenueDaily = context.dashboard?.revenueDaily ?? [];
  const orgsSummary = context.dashboard?.orgsSummary;

  return (
    <div className="space-y-5">
      <PageHeader title="Platform Dashboard" subtitle={`${todayStamp()} · ${todayTime()}`}>
        <Pill tone="emerald">{formatNumber(ctx?.active_sessions ?? 0)} active sessions</Pill>
        {issues.length ? <Pill tone="amber">{issues.length} issues detected</Pill> : null}
      </PageHeader>

      {issues.length ? (
        <Card className="!p-4">
          <div className="grid gap-3 md:grid-cols-3">
            {issues.map((issue) => {
              const Icon = issuesIcon[issue.category] ?? AlertTriangle;
              return (
                <div
                  key={issue.id}
                  className={`flex items-start gap-3 rounded-xl border p-3 ${issueTone(issue.severity)}`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${issueIconTone(
                      issue.severity,
                    )}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900">{issue.title}</div>
                    {issue.detail ? (
                      <div className="mt-0.5 truncate text-xs text-slate-600">{issue.detail}</div>
                    ) : null}
                  </div>
                  {issue.cta_label ? (
                    <button
                      type="button"
                      onClick={() => {
                        const target = issueCtaRoute(issue.cta_kind, issue.category);
                        navigate(target);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      {issue.cta_label}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <KpiTile
          label="Registered Patients"
          value={formatNumber(ctx?.total_patients ?? 0)}
          caption={`${formatNumber(ctx?.patients_30d_active ?? 0)} active (30d)`}
          trend={`↑ +${ctx?.patient_change_pct?.toFixed(1) ?? '0.0'}% this month`}
          icon={Users}
          iconTone="bg-teal-50 text-teal-600 ring-teal-100"
        />
        <KpiTile
          label="Verified Doctors"
          value={formatNumber(ctx?.verified_doctors ?? 0)}
          caption={`${formatNumber(ctx?.pending_doctors ?? 0)} pending DHA verification`}
          trend={`↑ +${ctx?.doctors_added_this_month ?? 0} this month`}
          icon={Stethoscope}
          iconTone="bg-blue-50 text-blue-600 ring-blue-100"
        />
        <KpiTile
          label="Connected Orgs"
          value={formatNumber(ctx?.connected_orgs ?? 0)}
          caption={`${ctx?.orgs_clinics ?? 0} clinics · ${ctx?.orgs_hospitals ?? 0} hospitals · ${ctx?.orgs_pharmacies ?? 0} pharma · ${ctx?.orgs_labs ?? 0} labs`}
          trend={`↑ +${ctx?.orgs_added_this_month ?? 0} this month`}
          icon={Building2}
          iconTone="bg-violet-50 text-violet-600 ring-violet-100"
        />
        <KpiTile
          label="AI Consultations Today"
          value={formatNumber(ctx?.ai_sessions_today ?? 0)}
          caption={`${formatNumber(ctx?.ai_sessions_month ?? 0)} this month · ${formatNumber(ctx?.ai_sessions_alltime ?? 0)} all time`}
          trend="↑ +23.1% vs last month"
          icon={Bot}
          iconTone="bg-purple-50 text-purple-600 ring-purple-100"
        />
        <KpiTile
          label="Platform Revenue"
          value={formatAed(ctx?.revenue_today_aed ?? 0)}
          caption={
            ctx?.revenue_target_aed
              ? `${(((ctx?.revenue_today_aed ?? 0) / ctx.revenue_target_aed) * 100).toFixed(1)}% of ${formatAed(ctx?.revenue_target_aed)} target`
              : 'Month-to-date'
          }
          trend={`↑ +${ctx?.revenue_change_pct?.toFixed(1) ?? '0.0'}% MTD`}
          icon={CircleDollarSign}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
        <KpiTile
          label="Platform Uptime (30d)"
          value={`${ctx?.uptime_pct?.toFixed(2) ?? '0.00'}%`}
          caption="All systems operational ✅"
          trend={`${ctx?.uptime_incidents_month ?? 0} incidents this month ✅`}
          icon={Activity}
          iconTone="bg-green-50 text-green-600 ring-green-100"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">Connected Organizations — UAE</h2>
              <p className="text-sm text-slate-500">
                {orgsSummary?.total ?? context.organizations.length} organizations
              </p>
            </div>
            <div className="flex gap-2">
              <button className="rounded-lg bg-teal-600 px-3 py-1 text-xs font-bold text-white">map</button>
              <button className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50">
                satellite
              </button>
            </div>
          </div>
          <div className="relative aspect-[16/10] overflow-hidden rounded-xl bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 ring-1 ring-slate-200">
            <div
              aria-hidden
              className="absolute inset-0 opacity-60"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 30% 60%, rgba(20,184,166,0.18) 0px, transparent 80px), radial-gradient(circle at 60% 40%, rgba(59,130,246,0.18) 0px, transparent 110px), radial-gradient(circle at 70% 70%, rgba(168,85,247,0.18) 0px, transparent 90px)',
              }}
            />
            <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">
              <div className="rounded-full bg-white/80 px-3 py-1 ring-1 ring-slate-200 backdrop-blur">
                UAE · Dubai, Abu Dhabi, Sharjah, RAK, Ajman, Fujairah
              </div>
            </div>
            {context.organizations.slice(0, 6).map((org, idx) => {
              const positions = [
                { top: '24%', left: '32%' },
                { top: '34%', left: '52%' },
                { top: '46%', left: '40%' },
                { top: '52%', left: '64%' },
                { top: '64%', left: '46%' },
                { top: '70%', left: '60%' },
              ];
              const pos = positions[idx % positions.length];
              return (
                <div
                  key={org.id}
                  className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full bg-white px-2 py-1 text-[10px] font-bold text-slate-700 shadow ring-1 ring-slate-200"
                  style={{ top: pos.top, left: pos.left }}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-teal-500" />
                  {org.name}
                </div>
              );
            })}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs md:grid-cols-5">
            <Pill tone="violet">Hospital</Pill>
            <Pill tone="blue">Clinic</Pill>
            <Pill tone="emerald">Pharmacy</Pill>
            <Pill tone="amber">Lab / Imaging</Pill>
            <Pill tone="rose">Insurance</Pill>
          </div>
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">Live Activity</h2>
              <p className="text-xs font-bold text-emerald-600">REAL-TIME</p>
            </div>
            <button className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50">
              Pause
            </button>
          </div>
          <div className="space-y-2">
            {liveActivity.map((event) => (
              <div key={event.id} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900">{event.title}</div>
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">
                    {event.ago_label || ''}
                  </span>
                </div>
                {event.detail ? <div className="mt-0.5 text-xs text-slate-500">{event.detail}</div> : null}
              </div>
            ))}
            {liveActivity.length === 0 ? (
              <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
                No live activity yet.
              </div>
            ) : null}
          </div>
          <div className="mt-3 text-xs text-slate-500">
            Showing live activity across all CeenAiX portals · Today: {formatNumber(ctx?.ai_sessions_today)} AI sessions
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">Portal Status</h2>
            <Pill tone="emerald">LIVE</Pill>
          </div>
          <ul className="space-y-2 text-sm">
            {portals.map((portal) => (
              <li
                key={portal.id}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-100"
              >
                <div>
                  <div className="font-semibold text-slate-900">{portal.portal_name}</div>
                  <div className="text-xs text-slate-500">{portal.active_users} active</div>
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={portal.status === 'online' ? 'emerald' : 'amber'}>
                    {portal.status === 'online' ? 'Online' : portal.status}
                  </Pill>
                  <span className="font-['DM_Mono'] text-xs text-slate-500">{portal.latency_ms}ms</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="xl:col-span-2">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">Platform Revenue</h2>
              <p className="text-xs text-slate-500">
                April 2026 · {formatAed(ctx?.revenue_target_aed ?? 0)} target
              </p>
            </div>
            <div className="flex gap-2">
              <button className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white">Daily</button>
              <button className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600">
                Weekly
              </button>
              <button className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600">
                Monthly
              </button>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-100">
              <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Total Revenue</div>
              <div className="font-['DM_Mono'] text-2xl font-bold text-emerald-900">
                {formatAed(ctx?.revenue_today_aed ?? 0)}
              </div>
              <div className="text-xs text-emerald-700">
                +{ctx?.revenue_change_pct?.toFixed(1) ?? '0.0'}% vs last month
              </div>
            </div>
            <div className="rounded-xl bg-purple-50 p-3 ring-1 ring-purple-100">
              <div className="text-[10px] font-bold uppercase tracking-wide text-purple-700">AI Services</div>
              <div className="font-['DM_Mono'] text-2xl font-bold text-purple-900">
                {formatAed(ctx?.ai_revenue_today_aed ?? 0)}
              </div>
              <div className="text-xs text-purple-700">
                {(((ctx?.ai_revenue_today_aed ?? 0) / Math.max(ctx?.revenue_today_aed ?? 1, 1)) * 100).toFixed(1)}% of total
              </div>
            </div>
            <div className="rounded-xl bg-blue-50 p-3 ring-1 ring-blue-100">
              <div className="text-[10px] font-bold uppercase tracking-wide text-blue-700">Consultations</div>
              <div className="font-['DM_Mono'] text-2xl font-bold text-blue-900">
                {formatAed((ctx?.revenue_today_aed ?? 0) - (ctx?.ai_revenue_today_aed ?? 0))}
              </div>
              <div className="text-xs text-blue-700">remaining mix</div>
            </div>
          </div>
          <div className="mt-5">
            <RevenueBars revenueDaily={revenueDaily} />
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">DHA Compliance</h2>
              <p className="text-xs font-bold text-emerald-600">NABIDH APPROVED</p>
            </div>
            <div className="font-['DM_Mono'] text-3xl font-bold text-emerald-700">
              {ctx?.dha_score?.toFixed(1) ?? '—'}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-100">
            <div className="text-xs font-bold text-emerald-700">DHA License</div>
            <div className="font-['DM_Mono'] text-sm font-bold text-emerald-900">
              {ctx?.dha_license || 'DHA-PLAT-2025-XXXXXX'}
            </div>
            <div className="text-xs text-emerald-700">
              Valid · Expires {ctx?.dha_license_expires || 'Dec 2026'}
            </div>
          </div>
          <div className="mt-4 text-[10px] font-bold uppercase tracking-wide text-slate-500">Compliance Checklist</div>
          <ul className="mt-2 space-y-2 text-sm">
            {checklist.map((item) => (
              <li key={item.id} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div>
                  <div className="font-semibold text-slate-900">{item.label}</div>
                  {item.detail ? <div className="text-xs text-slate-500">{item.detail}</div> : null}
                </div>
              </li>
            ))}
          </ul>
          {licenseAlerts.length ? (
            <>
              <div className="mt-4 text-[10px] font-bold uppercase tracking-wide text-slate-500">License Expiry Alerts</div>
              <ul className="mt-2 space-y-2 text-sm">
                {licenseAlerts.map((alert) => (
                  <li
                    key={alert.id}
                    className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-100"
                  >
                    <span className="font-semibold text-slate-900">{alert.doctor_name}</span>
                    <Pill tone={alert.severity === 'high' ? 'rose' : 'amber'}>{alert.days_remaining}d</Pill>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">AI Platform Analytics</h2>
              <p className="text-xs font-bold text-purple-600">Powered by Claude Sonnet · CeenAiX AI</p>
            </div>
            <div className="flex gap-1">
              <button className="rounded-lg bg-purple-600 px-2 py-1 text-[11px] font-bold text-white">Today</button>
              <button className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600">Week</button>
              <button className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600">Month</button>
            </div>
          </div>
          <div className="rounded-xl bg-purple-50 p-3 ring-1 ring-purple-100">
            <div className="text-xs font-bold uppercase tracking-wide text-purple-700">AI Consultations</div>
            <div className="font-['DM_Mono'] text-3xl font-bold text-purple-900">
              {formatNumber(ctx?.ai_sessions_today ?? 0)}
            </div>
            <div className="text-xs text-purple-700">
              {formatNumber(ctx?.ai_sessions_month ?? 0)} this month · {formatNumber(ctx?.ai_sessions_alltime ?? 0)} all time
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-bold text-slate-500">Avg response</div>
              <div className="font-['DM_Mono'] text-base font-bold text-slate-900">
                {ctx?.ai_avg_response_sec?.toFixed(1) ?? '—'}s
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-bold text-slate-500">Satisfaction</div>
              <div className="font-['DM_Mono'] text-base font-bold text-slate-900">
                {ctx?.ai_satisfaction?.toFixed(1) ?? '—'}/5.0 ⭐
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-bold text-slate-500">Booking conv.</div>
              <div className="font-['DM_Mono'] text-base font-bold text-slate-900">
                {ctx?.ai_to_booking_pct?.toFixed(1) ?? '—'}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-bold text-slate-500">Escalation rate</div>
              <div className="font-['DM_Mono'] text-base font-bold text-slate-900">0.03%</div>
            </div>
          </div>
          <div className="mt-3 text-xs text-emerald-700">
            {ctx?.ai_safety_flags_today ?? 0} safety flags today · All reviewed ✅
          </div>
          <div className="text-xs text-slate-500">
            {ctx?.ai_safety_escalated ?? 0} escalated to human doctor (protocol)
          </div>
        </Card>

        <SystemHealthCard context={context} />
      </div>

      <QuickActions context={context} />
    </div>
  );
};

// ---------------------------------------------------------------------------
// Patients view
// ---------------------------------------------------------------------------

type PatientFilter = 'all' | 'active' | 'inactive' | 'flagged' | 'suspended';

const PatientsView = ({ context }: { context: AdminContext }) => {
  const navigate = useNavigate();
  const ctx = context.dashboard?.context;
  const patients = context.patients;
  const [filter, setFilter] = useState<PatientFilter>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    let rows = patients;
    if (filter !== 'all') {
      rows = rows.filter((p) => p.status_label === filter);
    }
    if (search.trim()) {
      const haystack = search.toLowerCase();
      rows = rows.filter(
        (p) =>
          p.full_name.toLowerCase().includes(haystack) ||
          p.patient_code.toLowerCase().includes(haystack) ||
          (p.insurance_plan ?? '').toLowerCase().includes(haystack) ||
          (p.city ?? '').toLowerCase().includes(haystack),
      );
    }
    return rows;
  }, [patients, filter, search]);

  const tabs: { key: PatientFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: ctx?.total_patients ?? patients.length },
    {
      key: 'active',
      label: 'Active',
      count: ctx?.patients_30d_active ?? patients.filter((p) => p.status_label === 'active').length,
    },
    { key: 'inactive', label: 'Inactive', count: patients.filter((p) => p.status_label === 'inactive').length },
    {
      key: 'flagged',
      label: 'Flagged',
      count: ctx?.patients_flagged ?? patients.filter((p) => p.status_label === 'flagged').length,
    },
    {
      key: 'suspended',
      label: 'Suspended',
      count: ctx?.patients_suspended ?? patients.filter((p) => p.status_label === 'suspended').length,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Patients" subtitle="Platform-wide patient management">
        <button
          type="button"
          onClick={() => navigate('/admin/ai-analytics')}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Analytics
        </button>
        <button
          type="button"
          onClick={() =>
            exportRowsToCsv(
              filtered.map((p) => ({
                patient_code: p.patient_code,
                full_name: p.full_name,
                age: p.age ?? '',
                gender: p.gender ?? '',
                city: p.city ?? '',
                insurance_plan: p.insurance_plan ?? '',
                status_label: p.status_label,
              })) as unknown as Record<string, unknown>[],
              `patients-${new Date().toISOString().slice(0, 10)}.csv`,
            )
          }
          disabled={!filtered.length}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Export
        </button>
        <button
          type="button"
          onClick={() => navigate('/auth/register?role=patient')}
          className="rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          Register Patient
        </button>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiTile
          label="Total Patients"
          value={formatNumber(ctx?.total_patients ?? 0)}
          trend={`↑ +${ctx?.patient_change_pct?.toFixed(1) ?? '0.0'}% vs last month`}
          icon={Users}
          iconTone="bg-teal-50 text-teal-600 ring-teal-100"
        />
        <KpiTile
          label="Active (30 days)"
          value={formatNumber(ctx?.patients_30d_active ?? 0)}
          caption={
            ctx?.total_patients
              ? `${(((ctx?.patients_30d_active ?? 0) / ctx.total_patients) * 100).toFixed(1)}% of total`
              : ''
          }
          icon={Activity}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
        <KpiTile
          label="New This Month"
          value={formatNumber(ctx?.patients_new_month ?? 0)}
          trend="↑ +12.4% vs March"
          icon={CheckCircle2}
          iconTone="bg-blue-50 text-blue-600 ring-blue-100"
        />
        <KpiTile
          label="Pending Verification"
          value="0"
          caption="All patients auto-verified ✅"
          icon={ShieldCheck}
          iconTone="bg-purple-50 text-purple-600 ring-purple-100"
        />
        <KpiTile
          label="Flagged / Suspended"
          value={`${(ctx?.patients_flagged ?? 0) + (ctx?.patients_suspended ?? 0)}`}
          caption={`${ctx?.patients_flagged ?? 0} flagged · ${ctx?.patients_suspended ?? 0} suspended`}
          icon={AlertTriangle}
          iconTone="bg-rose-50 text-rose-600 ring-rose-100"
        />
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setFilter(tab.key)}
                className={`rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                  filter === tab.key
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label} <span className="opacity-70">({formatNumber(tab.count)})</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {/*
              Insurance / Region / "More Filters" / Sort selectors had only
              a single inert option; removed so the toolbar isn't dishonest
              about controls that did nothing. Real multi-faceted filtering
              ships when the admin_patients RPC accepts those parameters.
            */}
          </div>
        </div>

        <div className="mb-3 flex items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <Search className="mr-2 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name, PT-ID, insurance, location..."
            className="w-full bg-transparent placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr className="border-b border-slate-200">
                <th className="px-3 py-2">Patient</th>
                <th className="px-3 py-2">PT ID</th>
                <th className="px-3 py-2">Emirates ID</th>
                <th className="px-3 py-2">Insurance</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Joined / Last Active / Risk</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 hover:bg-slate-50/60">
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-teal-400 to-teal-600 text-xs font-bold text-white">
                        {row.initials}
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">
                          {row.full_name}
                          {row.badge_emoji ? <span className="ml-1">{row.badge_emoji}</span> : null}
                          {row.badge_label ? (
                            <span className="ml-1 text-[10px] font-bold text-amber-600">{row.badge_label}</span>
                          ) : null}
                        </div>
                        <div className="text-xs text-slate-500">
                          {row.age ? `${row.age}` : ''}
                          {row.gender ? `${row.gender === 'female' ? 'F' : 'M'}` : ''}
                          {row.blood_type ? ` · ${row.blood_type}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 font-['DM_Mono'] text-xs font-bold text-slate-700">{row.patient_code}</td>
                  <td className="px-3 py-3 font-['DM_Mono'] text-xs text-slate-500">{row.emirates_id_masked}</td>
                  <td className="px-3 py-3">
                    <div className="text-sm font-semibold text-slate-700">{row.insurance_plan ?? '—'}</div>
                    <div className="text-xs text-slate-500">{row.insurance_member_id_masked ?? ''}</div>
                  </td>
                  <td className="px-3 py-3 text-slate-700">{row.city ?? '—'}</td>
                  <td className="px-3 py-3 text-xs">
                    <div className="text-slate-500">{row.joined_label ?? '—'}</div>
                    <div className="font-semibold text-slate-700">{row.last_active_label ?? '—'}</div>
                    <Pill
                      tone={
                        row.risk_level === 'critical'
                          ? 'rose'
                          : row.risk_level === 'high'
                            ? 'amber'
                            : row.risk_level === 'medium'
                              ? 'blue'
                              : 'emerald'
                      }
                    >
                      {row.risk_level}
                    </Pill>
                  </td>
                  <td className="px-3 py-3">
                    <Pill
                      tone={
                        row.status_label === 'active'
                          ? 'emerald'
                          : row.status_label === 'inactive'
                            ? 'slate'
                            : row.status_label === 'flagged'
                              ? 'amber'
                              : 'rose'
                      }
                    >
                      {row.status_label === 'active'
                        ? '✅ Active'
                        : row.status_label === 'inactive'
                          ? '⏸ Inactive'
                          : row.status_label === 'flagged'
                            ? '🚩 Flagged'
                            : '🔒 Suspended'}
                    </Pill>
                  </td>
                  <td className="px-3 py-3 text-right text-slate-400">⋯</td>
                </tr>
              ))}
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    No patients match the current filter.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
          <span>
            Showing {filtered.length} of {formatNumber(ctx?.total_patients ?? patients.length)} patients
          </span>
          {/*
            Real pagination ships once the admin patients RPC supports
            offset/limit; for now the list is paged client-side on the
            current `filtered` set inside this view via the search input.
          */}
        </div>
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Doctors view
// ---------------------------------------------------------------------------

type DoctorFilter = 'all' | AdminDoctorLicenceGroup;

const DOCTOR_TABS: DoctorFilter[] = ['all', 'pending', 'expiring', 'expired', 'blocked', 'active'];

const doctorLicenceTone = (group: AdminDoctorLicenceGroup): 'emerald' | 'amber' | 'rose' | 'slate' => {
  if (group === 'active') return 'emerald';
  if (group === 'expiring') return 'amber';
  if (group === 'expired' || group === 'blocked') return 'rose';
  return 'slate';
};

/** QA-477: real licence counts (made-up banners and tiles removed). */
const DOCTOR_SUMMARY_TILES: { group: AdminDoctorLicenceGroup; icon: LucideIcon; tone: string }[] = [
  { group: 'pending', icon: ClipboardList, tone: 'bg-blue-50 text-blue-600 ring-blue-100' },
  { group: 'expiring', icon: AlertTriangle, tone: 'bg-amber-50 text-amber-600 ring-amber-100' },
  { group: 'expired', icon: AlertTriangle, tone: 'bg-rose-50 text-rose-600 ring-rose-100' },
  { group: 'blocked', icon: Shield, tone: 'bg-rose-50 text-rose-600 ring-rose-100' },
];

const DoctorsView = () => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<DoctorFilter>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [licenceTarget, setLicenceTarget] = useState<DhaLicenceTarget | null>(null);
  // QA-476: real doctors from the database, 50 at a time (it was a made-up example list).
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [specialty, setSpecialty] = useState('');
  const list = useAdminDoctorList({
    search: debouncedSearch,
    licence: filter === 'all' ? null : filter,
    specialty: specialty || null,
  });
  const specialtyOptions = specialty && !list.specialties.includes(specialty) ? [...list.specialties, specialty] : list.specialties;
  const searching = normalizeAdminSearch(debouncedSearch) !== '' || specialty !== '';
  const left = Math.max(list.total - list.rows.length, 0);
  const dateOrDash = (value: string | null) => (value ? formatClinicDate(value, i18n.language) : '—');
  const isPhone = useIsPhone();
  const reviewButton = (row: AdminDoctorListRow) => (
    <button
      type="button"
      onClick={() =>
        setLicenceTarget({
          subjectType: 'doctor',
          subjectId: row.user_id,
          displayName: row.full_name,
          status: row.dha_status,
          licenseNumber: row.license_number,
          licenseExpiry: row.license_expiry,
          evidence: row.dha_verification_evidence,
        })
      }
      aria-label={t('admin.portal.doctors.table.reviewFor', { name: row.full_name || row.email || '—' })}
      className="rounded-lg bg-emerald-600 px-2 py-1 text-xs font-bold text-white hover:bg-emerald-700"
    >
      {t('admin.portal.doctors.table.review')}
    </button>
  );
  const licenceLabel = (row: AdminDoctorListRow) =>
    row.licence_group === 'blocked'
      ? t(`admin.portal.doctors.licence.${row.dha_status === 'rejected' ? 'rejected' : 'suspended'}`)
      : t(`admin.portal.doctors.licence.${row.licence_group}`);

  const summary = useAdminDoctorSummary();

  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.portal.doctors.title')} subtitle={t('admin.portal.doctors.subtitle')}>
        {/* QA-479: "Add Doctor" opened the sign-up page with reset=1, which signed the admin out.
            Doctors sign up themselves or are invited by a clinic; an admin links them to a clinic. */}
        <button
          type="button"
          onClick={() => navigate('/admin/clinics')}
          className="rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          {t('admin.portal.doctors.linkToClinic')}
        </button>
      </PageHeader>

      <section aria-label={t('admin.portal.doctors.summary.label')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {DOCTOR_SUMMARY_TILES.map((tile) => (
          <button
            key={tile.group}
            type="button"
            onClick={() => setFilter(tile.group)}
            className={`flex items-start justify-between gap-3 rounded-2xl border bg-white p-5 text-start shadow-sm transition hover:border-teal-300 ${
              filter === tile.group ? 'border-teal-400 ring-1 ring-teal-200' : 'border-slate-200'
            }`}
          >
            <span className="min-w-0">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 rtl:tracking-normal">
                {t(`admin.portal.doctors.summary.${tile.group}.label`)}
              </span>
              <span className="mt-2 block font-['DM_Mono'] text-3xl font-bold text-slate-900">
                {summary.loading && !summary.data ? '…' : formatLocaleDigits(summary.data?.[tile.group] ?? 0, i18n.language)}
              </span>
              <span className="mt-2 block text-xs text-slate-500">
                {t(`admin.portal.doctors.summary.${tile.group}.caption`)}
              </span>
            </span>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ${tile.tone}`}>
              <tile.icon className="h-5 w-5" />
            </span>
          </button>
        ))}
      </section>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {DOCTOR_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={filter === tab}
                onClick={() => setFilter(tab)}
                className={`rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                  filter === tab
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t(`admin.portal.doctors.tabs.${tab}`, { count: list.counts[tab] })}
              </button>
            ))}
          </div>
          {/* QA-480: the Specialty and Licence dropdowns did nothing. Specialty filters on the
              server; the licence tabs already filter by licence. */}
          <select
            value={specialty}
            onChange={(event) => setSpecialty(event.target.value)}
            aria-label={t('admin.portal.doctors.list.specialtyLabel')}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">{t('admin.portal.doctors.list.allSpecialties')}</option>
            {specialtyOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        <div className="mb-3 flex items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <Search className="me-2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.doctors.list.searchLabel')}
            placeholder={t('admin.portal.doctors.list.searchPlaceholder')}
            className="w-full bg-transparent placeholder:text-slate-400 focus:outline-none"
          />
        </div>
        {list.error ? (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {t('admin.portal.doctors.list.loadFailed')}
            <button type="button" onClick={list.refetch} className="font-semibold underline">
              {t('admin.portal.doctors.list.retry')}
            </button>
          </div>
        ) : null}

        {isPhone ? (
          <ul className="space-y-3">
            {list.rows.map((row) => (
              <li key={row.user_id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{row.full_name || '—'}</p>
                    <p className="truncate text-xs text-slate-500" dir="ltr">
                      {row.email ?? '—'}
                    </p>
                  </div>
                  <Pill tone={doctorLicenceTone(row.licence_group)}>{licenceLabel(row)}</Pill>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-slate-500">{t('admin.portal.doctors.table.licence')}</dt>
                  <dd className="text-end font-['DM_Mono'] text-slate-700" dir="ltr">
                    {row.license_number || '—'}
                  </dd>
                  <dt className="text-slate-500">{t('admin.portal.doctors.table.specialty')}</dt>
                  <dd className="text-end text-slate-700">{row.specialization || '—'}</dd>
                  <dt className="text-slate-500">{t('admin.portal.doctors.table.clinics')}</dt>
                  <dd className="text-end text-slate-700">{row.clinics || '—'}</dd>
                  <dt className="text-slate-500">{t('admin.portal.doctors.table.expiry')}</dt>
                  <dd className="text-end text-slate-700">{dateOrDash(row.license_expiry)}</dd>
                </dl>
                <div className="mt-3 flex justify-end">{reviewButton(row)}</div>
              </li>
            ))}
          </ul>
        ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-start text-[11px] uppercase tracking-wider text-slate-500 rtl:tracking-normal">
              <tr className="border-b border-slate-200">
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.doctor')}</th>
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.licence')}</th>
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.specialty')}</th>
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.clinics')}</th>
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.expiry')}</th>
                <th className="px-3 py-2 text-start">{t('admin.portal.doctors.table.checkedBy')}</th>
                <th className="px-3 py-2 text-end">{t('admin.portal.doctors.table.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.user_id} className="border-b border-slate-100 hover:bg-slate-50/60">
                  <td className="px-3 py-3">
                    <div className="font-semibold text-slate-900">{row.full_name || '—'}</div>
                    <div className="text-xs text-slate-500" dir="ltr">
                      {row.email ?? '—'}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-['DM_Mono'] text-xs font-bold text-slate-700" dir="ltr">
                      {row.license_number || '—'}
                    </div>
                    <Pill tone={doctorLicenceTone(row.licence_group)}>{licenceLabel(row)}</Pill>
                  </td>
                  <td className="px-3 py-3 text-slate-700">{row.specialization || '—'}</td>
                  <td className="px-3 py-3 text-slate-700">{row.clinics || '—'}</td>
                  <td className="px-3 py-3 text-slate-600">{dateOrDash(row.license_expiry)}</td>
                  <td className="px-3 py-3 text-xs text-slate-500">
                    {row.dha_verified_at
                      ? t('admin.portal.doctors.table.checkedByValue', {
                          name: row.verified_by_name || '—',
                          date: dateOrDash(row.dha_verified_at),
                        })
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-end">
                    {reviewButton(row)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {!list.loading && !list.error && list.rows.length === 0 ? (
          <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            {searching || filter !== 'all' ? (
              <>
                <p>{t('admin.portal.doctors.list.noMatch')}</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setDebouncedSearch('');
                    setFilter('all');
                    setSpecialty('');
                  }}
                  className="mt-2 font-semibold text-teal-700 underline"
                >
                  {t('admin.portal.doctors.list.reset')}
                </button>
              </>
            ) : (
              <p>{t('admin.portal.doctors.list.empty')}</p>
            )}
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>
            {list.loading && list.rows.length === 0
              ? t('admin.portal.doctors.list.loading')
              : t('admin.portal.doctors.list.showing', { shown: list.rows.length, count: list.total })}
          </span>
          {left > 0 ? (
            <button
              type="button"
              onClick={list.loadMore}
              disabled={list.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.loadingMore
                ? t('admin.portal.doctors.list.loadingMore')
                : t('admin.portal.doctors.list.showMore', { count: left })}
            </button>
          ) : null}
        </div>
      </Card>

      {licenceTarget ? (
        <DhaLicenceDecisionForm
          target={licenceTarget}
          onClose={() => setLicenceTarget(null)}
          onSaved={() => {
            setLicenceTarget(null);
            list.refetch();
            summary.refetch();
          }}
        />
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Organizations view
// ---------------------------------------------------------------------------

type OrgKindFilter = 'all' | 'hospital' | 'clinic' | 'pharmacy' | 'lab' | 'insurance';
type OrgKind = Exclude<OrgKindFilter, 'all'>;

const ORG_KIND_OPTIONS: OrgKind[] = ['hospital', 'clinic', 'lab', 'pharmacy', 'insurance'];
const ORG_PAGE_SIZE = 50;

interface OnboardOrganizationModalProps {
  open: boolean;
  defaultKind?: OrgKind;
  onClose: () => void;
  onCreated: (org: Organization) => void;
}

/** QA-490: translated, with plain messages for the database's reasons (it showed the raw text). */
const OnboardOrganizationModal = ({
  open,
  defaultKind = 'hospital',
  onClose,
  onCreated,
}: OnboardOrganizationModalProps) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<OrgKind>(defaultKind);
  const [city, setCity] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [seatsAllocated, setSeatsAllocated] = useState('0');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setKind(defaultKind);
      setName('');
      setCity('');
      setContactName('');
      setContactEmail('');
      setSeatsAllocated('0');
      setNotes('');
      setError(null);
      setSubmitting(false);
    }
  }, [open, defaultKind]);

  if (!open) return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('admin.portal.errors.orgNameRequired'));
      return;
    }
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
      setError(t('admin.portal.errors.contactEmailInvalid'));
      return;
    }
    const seats = Number.parseInt(seatsAllocated, 10);
    const payload: CreateOrganizationInput = {
      name: trimmedName,
      kind,
      city: city.trim() || null,
      primaryContactName: contactName.trim() || null,
      primaryContactEmail: contactEmail.trim() || null,
      notes: notes.trim() || null,
      seatsAllocated: Number.isFinite(seats) && seats > 0 ? seats : 0,
      status: 'pending',
    };
    setSubmitting(true);
    try {
      const created = await createOrganization(payload);
      onCreated(created);
    } catch (err) {
      setError(adminActionErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const labelClass = 'text-xs font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal';
  const inputClass =
    'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboard-org-title"
        className="flex max-h-[calc(100vh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white text-start shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="onboard-org-title" className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
              {t('admin.portal.orgs.onboard.title')}
            </h2>
            <p className="text-xs text-slate-500">{t('admin.portal.orgs.onboard.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            aria-label={t('admin.portal.licence.close')}
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5">
          <fieldset>
            <legend className={labelClass}>{t('admin.portal.orgs.onboard.type')}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {ORG_KIND_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option}
                  aria-pressed={kind === option}
                  onClick={() => setKind(option)}
                  className={`rounded-xl border p-3 text-start transition ${
                    kind === option
                      ? 'border-teal-500 bg-teal-50 ring-2 ring-teal-500/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="text-sm font-bold text-slate-900">{t(`admin.portal.orgs.kind.${option}`)}</div>
                  <div className="text-[11px] text-slate-500">{t(`admin.portal.orgs.kindDescription.${option}`)}</div>
                </button>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor="org-name" className={labelClass}>
              {t('admin.portal.orgs.edit.name')} <span className="text-rose-600">*</span>
            </label>
            <input
              id="org-name"
              type="text"
              value={name}
              maxLength={FORM_FIELD_LIMITS.shortText}
              onChange={(event) => setName(event.target.value)}
              autoComplete="off"
              className={inputClass}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="org-city" className={labelClass}>
                {t('admin.portal.orgs.edit.city')}
              </label>
              <input
                id="org-city"
                type="text"
                value={city}
                maxLength={FORM_FIELD_LIMITS.shortText}
                onChange={(event) => setCity(event.target.value)}
                autoComplete="off"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="org-seats" className={labelClass}>
                {t('admin.portal.orgs.onboard.seats')}
              </label>
              <input
                id="org-seats"
                type="number"
                min={0}
                value={seatsAllocated}
                onChange={(event) => setSeatsAllocated(event.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="org-contact-name" className={labelClass}>
                {t('admin.portal.orgs.edit.contactName')}
              </label>
              <input
                id="org-contact-name"
                type="text"
                value={contactName}
                maxLength={FORM_FIELD_LIMITS.personName}
                onChange={(event) => setContactName(event.target.value)}
                autoComplete="off"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="org-contact-email" className={labelClass}>
                {t('admin.portal.orgs.edit.contactEmail')}
              </label>
              <input
                id="org-contact-email"
                type="email"
                dir="ltr"
                value={contactEmail}
                maxLength={FORM_FIELD_LIMITS.email}
                onChange={(event) => setContactEmail(event.target.value)}
                autoComplete="off"
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label htmlFor="org-notes" className={labelClass}>
              {t('admin.portal.orgs.edit.notes')}
            </label>
            <textarea
              id="org-notes"
              value={notes}
              maxLength={FORM_FIELD_LIMITS.clinicalNotes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
              className={inputClass}
            />
          </div>

          {error ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              disabled={submitting}
            >
              {t('admin.portal.users.change.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {submitting ? t('admin.portal.orgs.onboard.creating') : t('admin.portal.orgs.onboard.create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const OrganizationsView = ({ context }: { context: AdminContext }) => {
  const orgs = context.organizations;
  const [filterKind, setFilterKind] = useState<OrgKindFilter>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [onboardKind, setOnboardKind] = useState<OrgKind>('hospital');
  const [createdToast, setCreatedToast] = useState<string | null>(null);
  const createdToastTimeoutRef = useRef<number | null>(null);
  const { t, i18n } = useTranslation();
  const resetFilters = () => {
    setFilterKind('all');
    setStatusFilter('all');
    setSearch('');
  };
  // QA-484: status change with a reason (audited); new organizations stayed pending.
  const [statusTarget, setStatusTarget] = useState<Organization | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  // QA-485: members of an organization (add by email, end membership), audited.
  const [membersTarget, setMembersTarget] = useState<Organization | null>(null);
  const memberCounts = useAdminOrganizationMemberCounts();
  // QA-488: edit an organization's details (audited).
  const [editTarget, setEditTarget] = useState<Organization | null>(null);

  useEffect(() => {
    return () => {
      if (createdToastTimeoutRef.current !== null) {
        window.clearTimeout(createdToastTimeoutRef.current);
      }
    };
  }, []);

  const openOnboard = (preset: OrgKind) => {
    setOnboardKind(preset);
    setOnboardOpen(true);
  };

  // QA-491: 50 at a time; a new search or filter starts again at 50; extra spaces ignored.
  const [shown, setShown] = useState(ORG_PAGE_SIZE);
  useEffect(() => {
    setShown(ORG_PAGE_SIZE);
  }, [filterKind, statusFilter, search]);
  const kindCounts = useMemo(() => {
    const counts: Record<OrgKind, number> = { hospital: 0, clinic: 0, pharmacy: 0, lab: 0, insurance: 0 };
    for (const org of orgs) counts[org.kind as OrgKind] = (counts[org.kind as OrgKind] ?? 0) + 1;
    return counts;
  }, [orgs]);
  const filtered = useMemo(() => {
    let rows = orgs;
    if (filterKind !== 'all') rows = rows.filter((o) => o.kind === filterKind);
    if (statusFilter !== 'all') rows = rows.filter((o) => o.status === statusFilter);
    const term = normalizeAdminSearch(search).toLowerCase();
    if (term) {
      const q = term;
      rows = rows.filter(
        (o) =>
          o.name.toLowerCase().includes(q) ||
          (o.city ?? '').toLowerCase().includes(q) ||
          (o.slug ?? '').toLowerCase().includes(q) ||
          (o.notes ?? '').toLowerCase().includes(q),
      );
    }
    return rows;
  }, [orgs, filterKind, statusFilter, search]);

  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.portal.orgs.page.title')} subtitle={t('admin.portal.orgs.page.subtitle')}>
        {/* QA-489: the Export (CSV with free-text notes) is removed for now, like the Doctors export. */}
        <button
          type="button"
          onClick={() => openOnboard('pharmacy')}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {t('admin.portal.orgs.page.onboardPharmacy')}
        </button>
        <button
          type="button"
          onClick={() => openOnboard('lab')}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {t('admin.portal.orgs.page.onboardLab')}
        </button>
        <button
          type="button"
          onClick={() => openOnboard('hospital')}
          className="rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          {t('admin.portal.orgs.page.add')}
        </button>
      </PageHeader>

      {createdToast ? (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {createdToast}
        </div>
      ) : null}

      {statusNotice ? (
        <div role="status" className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">
          {statusNotice}
        </div>
      ) : null}

      {membersTarget ? (
        <OrgMembersDialog
          org={membersTarget}
          onClose={() => {
            setMembersTarget(null);
            memberCounts.refetch();
          }}
        />
      ) : null}

      {editTarget ? (
        <OrgEditDialog
          org={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={(updated) => {
            setEditTarget(null);
            setStatusNotice(t('admin.portal.orgs.edit.saved', { name: updated.name }));
            context.refreshOrganizations();
          }}
        />
      ) : null}

      {statusTarget ? (
        <OrgStatusDialog
          org={statusTarget}
          onClose={() => setStatusTarget(null)}
          onSaved={(updated) => {
            setStatusTarget(null);
            setStatusNotice(
              t('admin.portal.orgs.statusChange.saved', {
                name: updated.name,
                status: t(`admin.portal.orgs.status.${updated.status}`),
              })
            );
            context.refreshOrganizations();
          }}
        />
      ) : null}

      <OnboardOrganizationModal
        open={onboardOpen}
        defaultKind={onboardKind}
        onClose={() => setOnboardOpen(false)}
        onCreated={(org) => {
          setOnboardOpen(false);
          context.refreshOrganizations();
          setCreatedToast(
            t('admin.portal.orgs.onboard.created', { name: org.name, kind: t(`admin.portal.orgs.kind.${org.kind}`) })
          );
          if (createdToastTimeoutRef.current !== null) {
            window.clearTimeout(createdToastTimeoutRef.current);
          }
          createdToastTimeoutRef.current = window.setTimeout(() => {
            setCreatedToast(null);
            createdToastTimeoutRef.current = null;
          }, 5000);
        }}
      />

      <div className="grid gap-5 lg:grid-cols-[260px,1fr]">
        <Card>
          <h3 className="mb-3 font-['Plus_Jakarta_Sans'] text-base font-bold">{t('admin.portal.orgs.page.filters')}</h3>
          <div className="mb-3 flex items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <Search className="me-2 h-4 w-4 text-slate-400" />
            <input
              value={search}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              onChange={(event) => setSearch(event.target.value)}
              type="search"
              aria-label={t('admin.portal.orgs.page.searchLabel')}
              placeholder={t('admin.portal.orgs.page.searchPlaceholder')}
              className="w-full bg-transparent placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <div className="mb-3">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal">
              {t('admin.portal.orgs.onboard.type')}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {ORG_KIND_OPTIONS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={filterKind === kind}
                  onClick={() => setFilterKind((current) => (current === kind ? 'all' : kind))}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    filterKind === kind
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t(`admin.portal.orgs.kind.${kind}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="mb-3">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal">
              {t('admin.portal.orgs.page.status')}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {['active', 'pending', 'suspended', 'archived'].map((status) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={statusFilter === status}
                  onClick={() => setStatusFilter((current) => (current === status ? 'all' : status))}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    statusFilter === status
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t(`admin.portal.orgs.status.${status}`)}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t('admin.portal.orgs.page.clear')}
          </button>
        </Card>

        <div className="space-y-4">
          <Card className="!p-4">
            <dl className="grid gap-2 text-sm sm:grid-cols-3 xl:grid-cols-6">
              {ORG_KIND_OPTIONS.map((kind) => (
                <div key={kind} className="flex gap-1">
                  <dt className="font-bold text-slate-900">{t(`admin.portal.orgs.page.count.${kind}`)}</dt>
                  <dd>{formatLocaleDigits(kindCounts[kind], i18n.language)}</dd>
                </div>
              ))}
              <div className="flex gap-1">
                <dt className="font-bold text-slate-900">{t('admin.portal.orgs.page.count.total')}</dt>
                <dd>{formatLocaleDigits(orgs.length, i18n.language)}</dd>
              </div>
            </dl>
          </Card>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filtered.slice(0, shown).map((org) => (
              <OrganizationCard
                key={org.id}
                org={org}
                activeMembers={memberCounts.data ? (memberCounts.data[org.id] ?? 0) : null}
                onChangeStatus={() => setStatusTarget(org)}
                onMembers={() => setMembersTarget(org)}
                onEdit={() => setEditTarget(org)}
              />
            ))}
            {filtered.length === 0 ? (
              <Card className="md:col-span-2 xl:col-span-3">
                <div className="py-12 text-center text-slate-500">
                  {orgs.length === 0 ? (
                    t('admin.portal.orgs.page.empty')
                  ) : (
                    <>
                      <p>{t('admin.portal.orgs.page.noMatch')}</p>
                      <button type="button" onClick={resetFilters} className="mt-2 font-semibold text-teal-700 underline">
                        {t('admin.portal.orgs.page.clear')}
                      </button>
                    </>
                  )}
                </div>
              </Card>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
            <span>{t('admin.portal.orgs.page.showing', { shown: Math.min(shown, filtered.length), count: filtered.length })}</span>
            {filtered.length > shown ? (
              <button
                type="button"
                onClick={() => setShown((current) => current + ORG_PAGE_SIZE)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t('admin.portal.doctors.list.showMore', { count: filtered.length - shown })}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

const OrganizationCard = ({
  org,
  activeMembers,
  onChangeStatus,
  onMembers,
  onEdit,
}: {
  org: Organization;
  /** QA-487: real count of current members; null while loading or when it failed. */
  activeMembers: number | null;
  onChangeStatus: () => void;
  onMembers: () => void;
  onEdit: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const kindTone =
    org.kind === 'hospital'
      ? 'violet'
      : org.kind === 'pharmacy'
        ? 'emerald'
        : org.kind === 'lab'
          ? 'amber'
          : org.kind === 'insurance'
            ? 'rose'
            : 'blue';
  return (
    <Card>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h3 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{org.name}</h3>
          <div className="font-['DM_Mono'] text-[11px] text-slate-500" dir="ltr">
            {org.slug}
          </div>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        <Pill tone={kindTone}>{t(`admin.portal.orgs.kind.${org.kind}`)}</Pill>
        {org.city ? <Pill tone="slate">{org.city}</Pill> : null}
        <Pill
          tone={
            org.status === 'active'
              ? 'emerald'
              : org.status === 'pending'
                ? 'amber'
                : org.status === 'suspended'
                  ? 'rose'
                  : 'slate'
          }
        >
          {t(`admin.portal.orgs.status.${org.status}`)}
        </Pill>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl bg-slate-50 p-2">
          <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal">
            {t('admin.portal.orgs.card.activeMembers')}
          </dt>
          <dd className="font-['DM_Mono'] text-base font-bold text-slate-900">
            {activeMembers === null ? '—' : formatLocaleDigits(activeMembers, i18n.language)}
          </dd>
        </div>
        <div className="rounded-xl bg-slate-50 p-2">
          <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal">
            {t('admin.portal.orgs.onboard.type')}
          </dt>
          <dd className="text-base font-bold text-slate-900">{t(`admin.portal.orgs.kind.${org.kind}`)}</dd>
        </div>
      </dl>
      <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
        {/* QA-488: "View" (an ignored ?org= on Users), "Billing" (made-up revenue) and "Audit"
            (the unfiltered log) are removed; "Edit" edits the details, audited. */}
        <button
          type="button"
          onClick={onEdit}
          aria-label={t('admin.portal.orgs.edit.openFor', { name: org.name })}
          className="rounded-lg border border-slate-200 px-3 py-1 text-slate-700 hover:bg-slate-50"
        >
          {t('admin.portal.orgs.edit.open')}
        </button>
        <button
          type="button"
          onClick={onMembers}
          aria-label={t('admin.portal.orgs.members.openFor', { name: org.name })}
          className="rounded-lg border border-teal-200 px-3 py-1 text-teal-700 hover:bg-teal-50"
        >
          {t('admin.portal.orgs.members.open')}
        </button>
        <button
          type="button"
          onClick={onChangeStatus}
          aria-label={t('admin.portal.orgs.statusChange.openFor', { name: org.name })}
          className="rounded-lg bg-teal-600 px-3 py-1 text-white hover:bg-teal-700"
        >
          {t('admin.portal.orgs.statusChange.open')}
        </button>
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------------------
// Insurance view
// ---------------------------------------------------------------------------

type InsuranceFilter = 'all' | 'premium' | 'standard' | 'api_issues' | 'fraud';

const emptyInsurancePlanForm = {
  name: '',
  providerCompany: '',
  coverageType: '',
  annualLimit: '',
  coPayPercentage: '',
  networkType: '',
  isActive: true,
};

const InsuranceView = ({ context }: { context: AdminContext }) => {
  const navigate = useNavigate();
  const partners = context.insurancePartners;
  const plans = context.insurancePlans;
  const [filter, setFilter] = useState<InsuranceFilter>('all');
  const [planForm, setPlanForm] = useState(emptyInsurancePlanForm);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planMessage, setPlanMessage] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'premium') return partners.filter((p) => p.partner_tier === 'premium');
    if (filter === 'standard') return partners.filter((p) => p.partner_tier === 'standard');
    if (filter === 'api_issues') return partners.filter((p) => p.api_status !== 'healthy');
    if (filter === 'fraud') return partners.filter((p) => p.fraud_alert_count > 0);
    return partners;
  }, [partners, filter]);

  const totalMembers = partners.reduce((acc, p) => acc + p.members, 0);
  const totalClaimsToday = partners.reduce((acc, p) => acc + p.claims_today, 0);
  const totalClaimValueToday = partners.reduce((acc, p) => acc + p.claim_value_today_aed, 0);
  const apisHealthy = partners.filter((p) => p.api_status === 'healthy').length;
  const fraudOpen = partners.reduce((acc, p) => acc + p.fraud_alert_count, 0);
  const monthlyRevenue = partners.reduce((acc, p) => {
    const match = p.platform_revenue_label?.match(/AED\s*([\d,]+)/);
    return acc + (match ? parseInt(match[1].replace(/,/g, ''), 10) : 0);
  }, 0);

  const tabs: { key: InsuranceFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'premium', label: 'Premium Partners' },
    { key: 'standard', label: 'Standard Partners' },
    { key: 'api_issues', label: 'API Issues' },
    { key: 'fraud', label: 'Has Fraud Alerts' },
  ];

  const damanWarning = partners.find((p) => p.api_status !== 'healthy');

  const resetPlanForm = () => {
    setEditingPlanId(null);
    setPlanForm(emptyInsurancePlanForm);
  };

  const editPlan = (plan: InsurancePlan) => {
    setEditingPlanId(plan.id);
    setPlanForm({
      name: plan.name,
      providerCompany: plan.provider_company,
      coverageType: plan.coverage_type ?? '',
      annualLimit: plan.annual_limit?.toString() ?? '',
      coPayPercentage: plan.co_pay_percentage?.toString() ?? '',
      networkType: plan.network_type ?? '',
      isActive: plan.is_active,
    });
  };

  const submitPlan = async (event: React.FormEvent) => {
    event.preventDefault();
    setPlanBusy(true);
    setPlanMessage(null);
    try {
      await upsertAdminInsurancePlan({
        planId: editingPlanId,
        name: planForm.name,
        providerCompany: planForm.providerCompany,
        coverageType: planForm.coverageType || null,
        annualLimit: planForm.annualLimit ? Number(planForm.annualLimit) : null,
        coPayPercentage: planForm.coPayPercentage ? Number(planForm.coPayPercentage) : null,
        networkType: planForm.networkType || null,
        isActive: planForm.isActive,
      });
      setPlanMessage(editingPlanId ? 'Insurance plan updated.' : 'Insurance plan created.');
      resetPlanForm();
      await context.refreshInsurancePlans();
      context.refetchAll();
    } catch (err) {
      setPlanMessage(err instanceof Error ? err.message : 'Unable to save insurance plan.');
    } finally {
      setPlanBusy(false);
    }
  };

  const togglePlanActive = async (plan: InsurancePlan) => {
    setPlanBusy(true);
    setPlanMessage(null);
    try {
      await setAdminInsurancePlanActive(plan.id, !plan.is_active);
      setPlanMessage(plan.is_active ? 'Insurance plan deactivated.' : 'Insurance plan activated.');
      await context.refreshInsurancePlans();
      context.refetchAll();
    } catch (err) {
      setPlanMessage(err instanceof Error ? err.message : 'Unable to update insurance plan.');
    } finally {
      setPlanBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Insurance Partners"
        subtitle="Manage insurer integrations, claims processing, fraud monitoring, and API health"
      >
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
          {partners.length} Active
        </span>
        <button
          type="button"
          onClick={() => navigate('/admin/ai-analytics')}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Analytics
        </button>
        <button
          type="button"
          onClick={() =>
            exportRowsToCsv(
              filtered.map((p) => ({
                name: p.insurer_name,
                cbuae_license: p.cbuae_license,
                partner_tier: p.partner_tier,
                api_status: p.api_status,
                members: p.members,
                claims_today: p.claims_today,
                claim_value_today_aed: p.claim_value_today_aed,
                fraud_alert_count: p.fraud_alert_count,
                platform_revenue_label: p.platform_revenue_label ?? '',
              })) as unknown as Record<string, unknown>[],
              `insurance-partners-${new Date().toISOString().slice(0, 10)}.csv`,
            )
          }
          disabled={!filtered.length}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Export
        </button>
        <button
          type="button"
          onClick={() => navigate('/admin/organizations')}
          className="rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          Onboard Insurer Org
        </button>
      </PageHeader>

      {damanWarning ? (
        <Card className="!p-3">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm ring-1 ring-amber-200">
            <span className="font-semibold text-amber-800">
              {damanWarning.api_warning_label ||
                `${damanWarning.insurer_name} API degraded — ${damanWarning.api_latency_ms}ms avg response since 1:20 PM`}
            </span>
            <a
              href={`mailto:?subject=${encodeURIComponent(
                `Insurer integration alert — ${damanWarning.insurer_name}`
              )}&body=${encodeURIComponent(
                `${damanWarning.insurer_name} API is reporting degraded status (${damanWarning.api_status}, latency ${damanWarning.api_latency_ms ?? '—'}ms).\n\nPlease investigate.`
              )}`}
              className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white"
            >
              Notify
            </a>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <KpiTile
          label="Active Insurers"
          value={partners.length}
          caption={`${partners.filter((p) => p.partner_tier === 'premium').length} premium · ${partners.filter((p) => p.partner_tier === 'standard').length} standard`}
          icon={Layers}
          iconTone="bg-blue-50 text-blue-600 ring-blue-100"
        />
        <KpiTile
          label="Insured Members"
          value={formatNumber(totalMembers)}
          caption="60.2% of all platform patients"
          icon={Users}
          iconTone="bg-teal-50 text-teal-600 ring-teal-100"
        />
        <KpiTile
          label="Claims Today"
          value={formatNumber(totalClaimsToday)}
          caption={`${formatAed(totalClaimValueToday)} total value`}
          icon={ClipboardList}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
        <KpiTile
          label="Insurance Revenue/Month"
          value={formatAed(monthlyRevenue)}
          caption={`From API + data services · ${partners.length} insurers`}
          icon={CircleDollarSign}
          iconTone="bg-purple-50 text-purple-600 ring-purple-100"
        />
        <KpiTile
          label="Open Fraud Alerts"
          value={fraudOpen}
          caption="Investigations in progress"
          icon={AlertTriangle}
          iconTone="bg-rose-50 text-rose-600 ring-rose-100"
        />
        <KpiTile
          label="APIs Healthy"
          value={`${apisHealthy}/${partners.length} ✅`}
          caption={
            partners.find((p) => p.api_status !== 'healthy')?.insurer_name
              ? `⚠️ ${partners.find((p) => p.api_status !== 'healthy')?.insurer_name} degraded`
              : 'All operational'
          }
          icon={Plug}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">Insurance Plan Catalog</h2>
            <p className="mt-1 text-sm text-slate-500">
              These canonical plans are used by patient insurance and public insurance surfaces.
            </p>
          </div>
          <Pill tone="blue">{plans.length} plans</Pill>
        </div>
        {planMessage ? (
          <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800">
            {planMessage}
          </div>
        ) : null}
        <form onSubmit={submitPlan} className="mb-5 grid gap-3 lg:grid-cols-8">
          <input
            value={planForm.providerCompany}
            onChange={(event) => setPlanForm((current) => ({ ...current, providerCompany: event.target.value }))}
            maxLength={FORM_FIELD_LIMITS.shortText}
            placeholder="Provider"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm lg:col-span-2"
            required
          />
          <input
            value={planForm.name}
            onChange={(event) => setPlanForm((current) => ({ ...current, name: event.target.value }))}
            maxLength={FORM_FIELD_LIMITS.shortText}
            placeholder="Plan name"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm lg:col-span-2"
            required
          />
          <input
            value={planForm.coverageType}
            onChange={(event) => setPlanForm((current) => ({ ...current, coverageType: event.target.value }))}
            maxLength={FORM_FIELD_LIMITS.shortText}
            placeholder="Coverage type"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <input
            value={planForm.annualLimit}
            onChange={(event) => setPlanForm((current) => ({ ...current, annualLimit: event.target.value }))}
            type="number"
            min={0}
            placeholder="Limit AED"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <input
            value={planForm.coPayPercentage}
            onChange={(event) => setPlanForm((current) => ({ ...current, coPayPercentage: event.target.value }))}
            type="number"
            min={0}
            max={100}
            step="0.01"
            placeholder="Co-pay %"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={planBusy}
              className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {editingPlanId ? 'Update' : 'Create'}
            </button>
            {editingPlanId ? (
              <button
                type="button"
                onClick={resetPlanForm}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
            ) : null}
          </div>
        </form>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2">Provider</th>
                <th className="px-3 py-2">Plan</th>
                <th className="px-3 py-2">Coverage</th>
                <th className="px-3 py-2">Limit</th>
                <th className="px-3 py-2">Co-pay</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {plans.map((plan) => (
                <tr key={plan.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{plan.provider_company}</td>
                  <td className="px-3 py-2 text-slate-700">{plan.name}</td>
                  <td className="px-3 py-2 text-slate-500">{plan.coverage_type ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{formatAed(plan.annual_limit)}</td>
                  <td className="px-3 py-2 text-slate-500">{plan.co_pay_percentage ?? 0}%</td>
                  <td className="px-3 py-2">
                    <Pill tone={plan.is_active ? 'emerald' : 'slate'}>{plan.is_active ? 'Active' : 'Inactive'}</Pill>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => editPlan(plan)}
                        className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={planBusy}
                        onClick={() => void togglePlanActive(plan)}
                        className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60"
                      >
                        {plan.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {plans.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                    No insurance plans found.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                filter === tab.key
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((partner) => (
            <InsurancePartnerCard key={partner.id} partner={partner} />
          ))}
        </div>

        <div className="mt-4 text-sm text-slate-500">
          {partners.length} insurance partners · {formatNumber(totalMembers)} insured members · Monthly claims:{' '}
          {formatAed(totalClaimValueToday * 30)}
        </div>
      </Card>
    </div>
  );
};

const InsurancePartnerCard = ({ partner }: { partner: AdminInsurancePartnerRow }) => {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-purple-600 text-base font-bold text-white">
            {partner.initials}
          </div>
          <div>
            <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{partner.insurer_name}</h3>
            <div className="font-['DM_Mono'] text-[11px] text-slate-500">{partner.cbuae_license}</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {partner.partner_tier === 'premium' ? (
                <Pill tone="amber">⭐ Premium Partner</Pill>
              ) : (
                <Pill tone="slate">Standard Partner</Pill>
              )}
              {partner.is_government ? <Pill tone="violet">🏛️ Government</Pill> : null}
              {partner.is_new_partner ? <Pill tone="blue">New</Pill> : null}
            </div>
          </div>
        </div>
        <Pill
          tone={
            partner.api_status === 'healthy' ? 'emerald' : partner.api_status === 'degraded' ? 'amber' : 'rose'
          }
        >
          {partner.api_status === 'healthy'
            ? `✅ ${partner.api_latency_ms ?? 0}ms`
            : partner.api_status === 'degraded'
              ? `⚠️ API ${partner.api_latency_ms ?? 0}ms`
              : `🔥 Down`}
        </Pill>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-2 text-xs">
        <div className="rounded-xl bg-slate-50 p-2 text-center">
          <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{formatNumber(partner.members)}</div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Members</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2 text-center">
          <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{partner.claims_today}</div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Claims Today</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2 text-center">
          <div className="font-['DM_Mono'] text-base font-bold text-slate-900">
            {formatAed(partner.claim_value_today_aed)}
          </div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Value Today</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2 text-center">
          <div className="font-['DM_Mono'] text-base font-bold text-slate-900">
            {partner.auto_approval_pct.toFixed(1)}%
          </div>
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Auto %</div>
        </div>
      </div>

      {partner.plan_pills.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {partner.plan_pills.map((plan) => (
            <Pill key={plan} tone="blue">
              {plan}
            </Pill>
          ))}
        </div>
      ) : null}

      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>{partner.partner_since}</span>
        <span className="font-bold text-slate-700">{partner.platform_revenue_label}</span>
      </div>

      <div className="mt-3 space-y-1 text-xs">
        {partner.api_warning_label ? (
          <div className="rounded-lg bg-amber-50 px-2 py-1 font-bold text-amber-700 ring-1 ring-amber-200">
            {partner.api_warning_label}
          </div>
        ) : null}
        {partner.sla_breach_label ? (
          <div className="rounded-lg bg-rose-50 px-2 py-1 font-bold text-rose-700 ring-1 ring-rose-200">
            {partner.sla_breach_label}
          </div>
        ) : null}
        {partner.notes ? (
          <div className="rounded-lg bg-slate-50 px-2 py-1 text-slate-700 ring-1 ring-slate-200">{partner.notes}</div>
        ) : null}
        <div
          className={`rounded-lg px-2 py-1 font-bold ring-1 ${
            partner.sla_status === 'compliant'
              ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
              : 'bg-rose-50 text-rose-700 ring-rose-200'
          }`}
        >
          {partner.breach_label}
        </div>
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------------------
// AI Analytics view
// ---------------------------------------------------------------------------

type AiTab = 'performance' | 'conversations' | 'population' | 'safety' | 'models';

const AiView = ({ context }: { context: AdminContext }) => {
  const ctx = context.aiDashboard?.context ?? context.dashboard?.context ?? null;
  const langs = context.aiDashboard?.languages ?? [];
  const topics = context.aiDashboard?.topics ?? [];
  const portals = context.aiDashboard?.portals ?? [];
  const [tab, setTab] = useState<AiTab>('performance');

  const tabs: { key: AiTab; label: string }[] = [
    { key: 'performance', label: 'AI Performance' },
    { key: 'conversations', label: 'Conversations' },
    { key: 'population', label: 'Population Health' },
    { key: 'safety', label: 'Safety Monitor' },
    { key: 'models', label: 'Model Management' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="AI Analytics" subtitle="Claude Sonnet · CeenAiX AI v2.4.1 · Production">
        <Pill tone="emerald">
          ✅ All AI systems operational · {ctx?.ai_avg_response_sec?.toFixed(1) ?? '—'}s avg ·{' '}
          {ctx?.ai_uptime_pct?.toFixed(2) ?? '—'}% uptime
        </Pill>
        {/* The AI analytics RPC only returns a single window; the chips
            below are intentionally view-state placeholders until the hook
            supports a date filter. Once it does, the same buttons can set
            local state and refetch — keeping callsites stable. */}
        <button
          type="button"
          disabled
          aria-disabled
          title="Date-window filtering ships when the AI analytics RPC supports a window parameter."
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-400 cursor-not-allowed"
        >
          today
        </button>
        <button
          type="button"
          disabled
          aria-disabled
          title="Date-window filtering ships when the AI analytics RPC supports a window parameter."
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-400 cursor-not-allowed"
        >
          week
        </button>
        <button
          type="button"
          disabled
          aria-disabled
          title="Date-window filtering ships when the AI analytics RPC supports a window parameter."
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-400 cursor-not-allowed"
        >
          month
        </button>
        <button
          type="button"
          onClick={() => {
            const lines = [
              'CeenAiX AI Analytics export',
              `Generated ${new Date().toISOString()}`,
              '',
              `Sessions today: ${ctx?.ai_sessions_today ?? '—'}`,
              `Sessions this month: ${ctx?.ai_sessions_month ?? '—'}`,
              `Sessions all-time: ${ctx?.ai_sessions_alltime ?? '—'}`,
              `Active now: ${ctx?.ai_active_now ?? '—'}`,
              `Avg response: ${ctx?.ai_avg_response_sec ?? '—'}s`,
              `Uptime: ${ctx?.ai_uptime_pct ?? '—'}%`,
              `Safety flags today: ${ctx?.ai_safety_flags_today ?? '—'}`,
              '',
              'Languages:',
              ...langs.map((l) => `- ${l.label}: ${l.sessions} sessions (${l.percent ?? '—'}%)`),
              '',
              'Topics:',
              ...topics.map((t) => `- ${t.label}: ${t.sessions ?? '—'} sessions`),
              '',
              'Portals:',
              ...portals.map((p) => `- ${p.label}: ${p.sessions ?? '—'} sessions`),
            ];
            const blob = new Blob([lines.join('\n')], {
              type: 'text/plain;charset=utf-8',
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `ai-analytics-${new Date().toISOString().slice(0, 10)}.txt`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
          }}
          className="rounded-xl bg-purple-600 px-3 py-2 text-sm font-semibold text-white hover:bg-purple-700"
        >
          Export AI Report
        </button>
      </PageHeader>

      <Card className="bg-gradient-to-br from-purple-50 to-violet-50 ring-purple-200">
        <div className="text-xs font-bold uppercase tracking-[0.2em] text-purple-700">CeenAiX Clinical AI</div>
        <div className="mt-1 text-sm text-slate-600">Powered by Claude Sonnet · Anthropic</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Pill tone="purple">{ctx?.platform_version || 'v2.4.1'}</Pill>
          <Pill tone="emerald">Production</Pill>
          <Pill tone="blue">UAE Region</Pill>
          <Pill tone="violet">FHIR R4</Pill>
        </div>
        <div className="mt-3 text-xs text-slate-500">Last updated: {formatDate(ctx?.updated_at)}</div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiTile
            label="Sessions Today"
            value={formatNumber(ctx?.ai_sessions_today ?? 0)}
            icon={Bot}
            iconTone="bg-purple-100 text-purple-700 ring-purple-200"
          />
          <KpiTile
            label="Active Now"
            value={formatNumber(ctx?.ai_active_now ?? 0)}
            icon={Activity}
            iconTone="bg-emerald-100 text-emerald-700 ring-emerald-200"
          />
          <KpiTile
            label="Avg Response"
            value={`${ctx?.ai_avg_response_sec?.toFixed(1) ?? '—'}s`}
            icon={Zap}
            iconTone="bg-amber-100 text-amber-700 ring-amber-200"
          />
          <KpiTile
            label="Uptime 30d"
            value={`${ctx?.ai_uptime_pct?.toFixed(2) ?? '—'}%`}
            icon={CheckCircle2}
            iconTone="bg-blue-100 text-blue-700 ring-blue-200"
          />
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <KpiTile
          label="AI Sessions Today"
          value={formatNumber(ctx?.ai_sessions_today ?? 0)}
          caption={`Active: ${ctx?.ai_active_now ?? 0} sessions`}
          trend="↑ +23.1% vs yesterday"
          icon={Bot}
          iconTone="bg-purple-50 text-purple-600 ring-purple-100"
        />
        <KpiTile
          label="This Month"
          value={formatNumber(ctx?.ai_sessions_month ?? 0)}
          caption={`All-time: ${formatNumber(ctx?.ai_sessions_alltime ?? 0)}`}
          trend="↑ +22.7% vs March"
          icon={Activity}
        />
        <KpiTile
          label="Patient Satisfaction"
          value={`${ctx?.ai_satisfaction?.toFixed(1) ?? '—'} ★`}
          caption={`From ${formatNumber(ctx?.ai_satisfaction_count ?? 0)} ratings`}
          trend="↑ +0.2 vs last month"
          icon={CheckCircle2}
          iconTone="bg-blue-50 text-blue-600 ring-blue-100"
        />
        <KpiTile
          label="AI → Appointment"
          value={`${ctx?.ai_to_booking_pct?.toFixed(1) ?? '—'}%`}
          caption={`${formatNumber(ctx?.ai_to_booking_count ?? 0)} bookings today`}
          icon={Phone}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
        <KpiTile
          label="Safety Flags Today"
          value={ctx?.ai_safety_flags_today ?? 0}
          caption={`${ctx?.ai_safety_escalated ?? 0} escalated · ${ctx?.ai_safety_resolved ?? 0} resolved ✅`}
          icon={AlertTriangle}
          iconTone="bg-amber-50 text-amber-600 ring-amber-100"
        />
        <KpiTile
          label="AI-Driven Revenue"
          value={formatAed(ctx?.ai_revenue_today_aed ?? 0)}
          caption={`Net margin: ${formatAed(ctx?.ai_revenue_net_aed ?? 0)} · ${ctx?.ai_revenue_margin_pct?.toFixed(1) ?? '—'}% margin`}
          icon={CircleDollarSign}
          iconTone="bg-rose-50 text-rose-600 ring-rose-100"
        />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setTab(entry.key)}
            className={`rounded-t-xl px-4 py-2 text-sm font-semibold transition ${
              tab === entry.key
                ? 'border-x border-t border-slate-200 bg-white text-slate-900'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === 'performance' ? (
        <Card>
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">AI Session Volume — April 2026</h2>
          <div className="mt-4 grid gap-5 lg:grid-cols-3">
            {portals.map((portal) => (
              <Card key={portal.id} className="!p-4">
                <h3 className="font-bold text-slate-900">{portal.label}</h3>
                <p className="text-xs text-slate-500">{portal.sub_label}</p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  {portal.metric_1_label ? (
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="font-bold text-slate-500">{portal.metric_1_label}</div>
                      <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{portal.metric_1_value}</div>
                    </div>
                  ) : null}
                  {portal.metric_2_label ? (
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="font-bold text-slate-500">{portal.metric_2_label}</div>
                      <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{portal.metric_2_value}</div>
                    </div>
                  ) : null}
                  {portal.metric_3_label ? (
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="font-bold text-slate-500">{portal.metric_3_label}</div>
                      <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{portal.metric_3_value}</div>
                    </div>
                  ) : null}
                  {portal.metric_4_label ? (
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="font-bold text-slate-500">{portal.metric_4_label}</div>
                      <div className="font-['DM_Mono'] text-base font-bold text-slate-900">{portal.metric_4_value}</div>
                    </div>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        </Card>
      ) : null}

      {tab === 'conversations' ? (
        <Card>
          <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Session Language — Today</h2>
          <ul className="space-y-3">
            {langs.map((lang) => (
              <li key={lang.id} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900">{lang.label}</div>
                  <div className="font-['DM_Mono'] text-sm font-bold text-slate-700">
                    {formatNumber(lang.sessions)} · {lang.percent.toFixed(0)}%
                  </div>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-slate-200">
                  <div
                    className="h-2 rounded-full bg-purple-500"
                    style={{ width: `${Math.min(lang.percent, 100)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-500">
            62% Arabic reflects UAE population. AI fully bilingual AR/EN throughout all portals.
          </p>
        </Card>
      ) : null}

      {tab === 'population' ? (
        <Card>
          <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Top AI Topics Today</h2>
          <ul className="space-y-3">
            {topics.map((topic) => (
              <li key={topic.id} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-100">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900">{topic.label}</div>
                  <div className="font-['DM_Mono'] text-sm font-bold text-slate-700">{topic.percent.toFixed(0)}%</div>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-slate-200">
                  <div className="h-2 rounded-full bg-blue-500" style={{ width: `${Math.min(topic.percent, 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {tab === 'safety' ? (
        <Card>
          <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Safety Monitor</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <KpiTile
              label="Flags Today"
              value={ctx?.ai_safety_flags_today ?? 0}
              caption="All reviewed ✅"
              icon={AlertTriangle}
              iconTone="bg-amber-50 text-amber-600 ring-amber-100"
            />
            <KpiTile
              label="Escalated"
              value={ctx?.ai_safety_escalated ?? 0}
              caption="To human doctors"
              icon={Stethoscope}
              iconTone="bg-rose-50 text-rose-600 ring-rose-100"
            />
            <KpiTile
              label="Resolved"
              value={ctx?.ai_safety_resolved ?? 0}
              caption="Within SLA"
              icon={CheckCircle2}
              iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
            />
          </div>
          <p className="mt-4 text-sm text-slate-600">
            All flagged conversations are reviewed by a CeenAiX clinical operations agent within 5 minutes. Critical
            safety events trigger DHA notification per protocol.
          </p>
        </Card>
      ) : null}

      {tab === 'models' ? (
        <Card>
          <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Model Management</h2>
          <ul className="space-y-3">
            <li className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-100">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-slate-900">Claude Sonnet (Anthropic)</div>
                <Pill tone="emerald">Active</Pill>
              </div>
              <div className="text-xs text-slate-500">
                Primary model · {ctx?.platform_version || 'v2.4.1'} · UAE region
              </div>
            </li>
            <li className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-100">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-slate-900">Claude Haiku (Fallback)</div>
                <Pill tone="slate">Standby</Pill>
              </div>
              <div className="text-xs text-slate-500">Triggers on Anthropic API timeout &gt; 10s</div>
            </li>
          </ul>
        </Card>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Other views (system, integrations, nabidh, compliance/audit/security, revenue, settings, users)
// ---------------------------------------------------------------------------

const ServicesView = ({
  context,
  mode,
}: {
  context: AdminContext;
  mode: 'system' | 'integrations' | 'nabidh';
}) => {
  const services =
    mode === 'integrations'
      ? context.systemHealth?.integrations ?? []
      : mode === 'nabidh'
        ? (context.systemHealth?.integrations ?? []).filter(
            (service) =>
              service.service_name.toLowerCase().includes('nabidh') ||
              service.message?.toLowerCase().includes('nabidh'),
          )
        : [...(context.systemHealth?.services ?? []), ...(context.systemHealth?.aiServices ?? [])];

  return (
    <div className="space-y-5">
      <PageHeader
        title={mode === 'integrations' ? 'Integrations' : mode === 'nabidh' ? 'NABIDH' : 'System Health'}
        subtitle="Latest service health snapshots"
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {services.map((service) => (
          <ServiceCard key={service.id} service={service} />
        ))}
        {services.length === 0 ? (
          <Card className="md:col-span-2 xl:col-span-3">
            <div className="py-12 text-center text-slate-500">No service checks returned for this category.</div>
          </Card>
        ) : null}
      </div>
    </div>
  );
};

const ServiceCard = ({ service }: { service: ServiceHealthSnapshot }) => (
  <Card>
    <div className="flex items-start justify-between gap-3">
      <div>
        <h3 className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">{service.service_name}</h3>
        <p className="text-xs text-slate-500">
          {service.region ?? 'UAE'} · {titleCase(service.category)}
        </p>
      </div>
      <Pill tone={service.status === 'healthy' ? 'emerald' : service.status === 'degraded' ? 'amber' : 'rose'}>
        {service.status}
      </Pill>
    </div>
    <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">
      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Latency</div>
      <div className="font-['DM_Mono'] text-2xl font-bold text-slate-900">{service.latency_ms ?? 0}ms</div>
    </div>
    <p className="mt-3 text-sm text-slate-500">{service.message ?? 'No current incidents reported.'}</p>
  </Card>
);

const ComplianceView = ({
  context,
  mode,
}: {
  context: AdminContext;
  mode: 'compliance' | 'audit';
}) => {
  const { t, i18n } = useTranslation();
  const failed = Boolean(context.complianceError) && !context.compliance;
  useEffect(() => {
    if (failed) console.error('[admin] compliance failed to load:', context.complianceError);
  }, [failed, context.complianceError]);
  if (mode === 'audit') return <AuditLogsView />;
  const incidents = context.compliance?.incidents ?? [];
  const digits = (value: number | null | undefined) => formatLocaleDigits(value ?? 0, i18n.language);
  // QA-503: only open incidents count as high-severity flags (closed ones were counted too).
  const openHighSeverity = incidents.filter(
    (i) => (i.severity === 'critical' || i.severity === 'high') && (i.status === 'open' || i.status === 'investigating')
  ).length;
  // QA-498: the compliance checklist (licence, NABIDH, ISO, encryption, retention claims, always
  // ticked) and the DHA score (97.4% when missing) were made up; removed for now.
  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.portal.compliance.title')} subtitle={t('admin.portal.compliance.subtitle')} />
      {failed ? (
        // QA-503: a failed load showed zeros and "No incidents recorded", as if that were the answer.
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {t('admin.portal.compliance.loadFailed')}
          <button type="button" onClick={context.refreshCompliance} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <KpiTile
              label={t('admin.portal.compliance.openIncidents')}
              value={digits(context.compliance?.openIncidentCount)}
              icon={AlertTriangle}
              iconTone="bg-rose-50 text-rose-600 ring-rose-100"
            />
            <KpiTile
              label={t('admin.portal.compliance.auditEvents30d')}
              value={digits(context.compliance?.auditEventCount30d)}
              icon={ClipboardList}
              iconTone="bg-teal-50 text-teal-600 ring-teal-100"
            />
            <KpiTile
              label={t('admin.portal.compliance.openHighSeverity')}
              value={digits(openHighSeverity)}
              icon={LockKeyhole}
              iconTone="bg-amber-50 text-amber-600 ring-amber-100"
            />
          </div>
          {/* QA-502: record an incident and change its status with a reason (audited). */}
          <IncidentsRegister incidents={incidents} onChanged={context.refreshCompliance} />
        </>
      )}
    </div>
  );
};

const SECURITY_KIND_TONE: Record<AdminSecurityKind, 'rose' | 'amber' | 'blue' | 'emerald' | 'slate'> = {
  admin_granted: 'rose',
  admin_removed: 'amber',
  role_changed: 'blue',
  suspended: 'amber',
  reactivated: 'emerald',
};

/**
 * QA-501: real account-security events from the audit log (admin access granted or removed,
 * role changes, suspensions, reactivations) with who, whose account, the reason and when.
 * The page showed the incidents register under the title "Security Events".
 */
const SecurityView = () => {
  const { t, i18n } = useTranslation();
  const roleLabel = useRoleLabel();
  const [kind, setKind] = useState<AdminSecurityKind | ''>('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const datesBackwards = from !== '' && to !== '' && to < from;
  const list = useAdminSecurityList({
    kind: kind || null,
    search: debouncedSearch,
    from: datesBackwards ? null : from || null,
    to: datesBackwards ? null : to || null,
  });
  const left = list.total - list.rows.length;
  const filtered = kind !== '' || normalizeAdminSearch(debouncedSearch) !== '' || from !== '' || to !== '';
  const reset = () => {
    setKind('');
    setSearch('');
    setDebouncedSearch('');
    setFrom('');
    setTo('');
  };
  const when = (value: string) => `${formatClinicDate(value, i18n.language)} · ${formatClinicTime(value, i18n.language)}`;
  const valueLabel = (event: AdminSecurityEventRow, value: string | null) => {
    if (!value) return '—';
    return event.kind === 'suspended' || event.kind === 'reactivated'
      ? t(`admin.portal.users.status.${value}`, { defaultValue: value })
      : roleLabel(value);
  };
  const fieldClass = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm';

  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.portal.security.title')} subtitle={t('admin.portal.security.subtitle')} />
      <section aria-label={t('admin.portal.security.tilesLabel')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {ADMIN_SECURITY_KINDS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => setKind(kind === value ? '' : value)}
            className={`rounded-2xl border bg-white p-5 text-start shadow-sm transition hover:border-teal-300 ${
              kind === value ? 'border-teal-400 ring-2 ring-teal-100' : 'border-slate-200'
            }`}
          >
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
              {t(`admin.portal.security.kinds.${value}`)}
            </p>
            <p className="mt-2 font-['DM_Mono'] text-3xl font-bold text-slate-900">
              {formatLocaleDigits(list.counts[value], i18n.language)}
            </p>
            <p className="mt-1 text-xs text-slate-500">{t('admin.portal.security.last30Days')}</p>
          </button>
        ))}
      </section>
      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.security.searchLabel')}
            placeholder={t('admin.portal.security.searchPlaceholder')}
            className={`${fieldClass} w-full max-w-sm`}
          />
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as AdminSecurityKind | '')}
            aria-label={t('admin.portal.security.kindLabel')}
            className={fieldClass}
          >
            <option value="">{t('admin.portal.security.allKinds')}</option>
            {ADMIN_SECURITY_KINDS.map((value) => (
              <option key={value} value={value}>
                {t(`admin.portal.security.kinds.${value}`)}
              </option>
            ))}
          </select>
          <label className="text-xs text-slate-500">
            {t('admin.portal.audit.list.from')}
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={`${fieldClass} mt-1 block`} />
          </label>
          <label className="text-xs text-slate-500">
            {t('admin.portal.audit.list.to')}
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className={`${fieldClass} mt-1 block`} />
          </label>
          {filtered ? (
            <button type="button" onClick={reset} className="px-2 py-2 text-sm font-semibold text-teal-700 underline">
              {t('admin.portal.audit.list.reset')}
            </button>
          ) : null}
        </div>
        {datesBackwards ? (
          <p role="alert" className="mb-3 text-sm text-rose-700">
            {t('admin.portal.audit.list.datesBackwards')}
          </p>
        ) : null}
        {list.error ? (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
            {t('admin.portal.security.loadFailed')}
            <button type="button" onClick={list.refetch} className="font-semibold underline">
              {t('admin.portal.doctors.list.retry')}
            </button>
          </div>
        ) : null}
        <ul className="divide-y divide-slate-100">
          {list.rows.map((event) => (
            <li key={event.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={SECURITY_KIND_TONE[event.kind]}>{t(`admin.portal.security.kinds.${event.kind}`)}</Pill>
                  <span className="font-semibold text-slate-900">{event.target_name ?? t('admin.portal.security.unknownAccount')}</span>
                  {event.target_email ? (
                    <span dir="ltr" className="text-xs text-slate-500">
                      {event.target_email}
                    </span>
                  ) : null}
                </div>
                <p className="text-slate-700">
                  {t('admin.portal.security.change', {
                    from: valueLabel(event, event.from_value),
                    to: valueLabel(event, event.to_value),
                  })}
                </p>
                {event.reason ? (
                  <p className="text-slate-700">
                    <span className="font-semibold">{t('admin.portal.audit.list.reason')}</span> {event.reason}
                  </p>
                ) : null}
                <p className="text-xs text-slate-500">
                  {t('admin.portal.security.by', { name: event.actor_name ?? t('admin.portal.security.system') })}
                </p>
              </div>
              <span className="whitespace-nowrap text-xs text-slate-500">{when(event.created_at)}</span>
            </li>
          ))}
        </ul>
        {!list.loading && !list.error && list.rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            {filtered ? t('admin.portal.security.noMatch') : t('admin.portal.security.empty')}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>
            {list.loading && list.rows.length === 0
              ? t('admin.portal.security.loading')
              : list.error
                ? null
                : t('admin.portal.security.showing', { shown: list.rows.length, count: list.total })}
          </span>
          {left > 0 ? (
            <button
              type="button"
              onClick={list.loadMore}
              disabled={list.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.loadingMore
                ? t('admin.portal.doctors.list.loadingMore')
                : t('admin.portal.doctors.list.showMore', { count: left })}
            </button>
          ) : null}
        </div>
      </Card>
    </div>
  );
};

/**
 * QA-499: the whole audit log, 50 at a time, with a search and filters (action, area, Dubai
 * dates). The page showed the latest 25 events only.
 */
const AuditLogsView = () => {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [action, setAction] = useState<AdminAuditAction | ''>('');
  const [table, setTable] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const datesBackwards = from !== '' && to !== '' && to < from;
  const list = useAdminAuditList({
    search: debouncedSearch,
    action: action || null,
    table: table || null,
    from: datesBackwards ? null : from || null,
    to: datesBackwards ? null : to || null,
  });
  const left = list.total - list.rows.length;
  const filtered = normalizeAdminSearch(debouncedSearch) !== '' || action !== '' || table !== '' || from !== '' || to !== '';
  const reset = () => {
    setSearch('');
    setDebouncedSearch('');
    setAction('');
    setTable('');
    setFrom('');
    setTo('');
  };
  const when = (value: string) => `${formatClinicDate(value, i18n.language)} · ${formatClinicTime(value, i18n.language)}`;
  // QA-500: areas and fields in words (unknown ones keep their database name).
  const area = (value: string) => t(`admin.portal.audit.areas.${value}`, { defaultValue: value });
  const field = (value: string) => t(`admin.portal.audit.fields.${value}`, { defaultValue: value });
  const isPhone = useIsPhone();
  const actorName = (event: AdminAuditListRow) => event.actor_name ?? t('admin.portal.audit.system');
  const details = (event: AdminAuditListRow) =>
    event.reason || event.changed_fields?.length ? (
      <div>
        {event.reason ? (
          <div>
            <span className="font-semibold">{t('admin.portal.audit.list.reason')}</span> {event.reason}
          </div>
        ) : null}
        {event.changed_fields?.length ? (
          <div className="text-xs text-slate-500">
            {t('admin.portal.audit.list.changed', {
              fields: event.changed_fields.map(field).join(i18n.language.startsWith('ar') ? '، ' : ', '),
            })}
          </div>
        ) : null}
      </div>
    ) : null;
  const fieldClass = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm';

  return (
    <div className="space-y-5">
      {/* QA-498: "7yr retention" was not true (nothing keeps or removes rows by age). The database
          has no rule that lets anyone edit or delete an audit row. */}
      <PageHeader title={t('admin.portal.audit.title')} subtitle={t('admin.portal.audit.subtitle')} />
      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.audit.list.searchLabel')}
            placeholder={t('admin.portal.audit.list.searchPlaceholder')}
            className={`${fieldClass} w-full max-w-sm`}
          />
          <select
            value={action}
            onChange={(event) => setAction(event.target.value as AdminAuditAction | '')}
            aria-label={t('admin.portal.audit.list.actionLabel')}
            className={fieldClass}
          >
            <option value="">{t('admin.portal.audit.list.allActions')}</option>
            {ADMIN_AUDIT_ACTIONS.map((value) => (
              <option key={value} value={value}>
                {t(`admin.portal.audit.actions.${value}`)}
              </option>
            ))}
          </select>
          <select
            value={table}
            onChange={(event) => setTable(event.target.value)}
            aria-label={t('admin.portal.audit.list.areaLabel')}
            className={fieldClass}
          >
            <option value="">{t('admin.portal.audit.list.allAreas')}</option>
            {list.tables.map((value) => (
              <option key={value} value={value}>
                {area(value)}
              </option>
            ))}
          </select>
          <label className="text-xs text-slate-500">
            {t('admin.portal.audit.list.from')}
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className={`${fieldClass} mt-1 block`}
            />
          </label>
          <label className="text-xs text-slate-500">
            {t('admin.portal.audit.list.to')}
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className={`${fieldClass} mt-1 block`}
            />
          </label>
          {filtered ? (
            <button type="button" onClick={reset} className="px-2 py-2 text-sm font-semibold text-teal-700 underline">
              {t('admin.portal.audit.list.reset')}
            </button>
          ) : null}
        </div>
        {datesBackwards ? (
          <p role="alert" className="mb-3 text-sm text-rose-700">
            {t('admin.portal.audit.list.datesBackwards')}
          </p>
        ) : null}
        {list.error ? (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
            {t('admin.portal.audit.list.loadFailed')}
            <button type="button" onClick={list.refetch} className="font-semibold underline">
              {t('admin.portal.doctors.list.retry')}
            </button>
          </div>
        ) : null}
        {isPhone ? (
          // QA-503: cards on a phone (the five-column table did not fit).
          <ul className="divide-y divide-slate-100">
            {list.rows.map((event) => (
              <li key={event.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{actorName(event)}</span>
                  <span className="text-xs text-slate-500">{when(event.created_at)}</span>
                </div>
                {event.actor_email ? (
                  <div dir="ltr" className="text-start text-xs text-slate-500">
                    {event.actor_email}
                  </div>
                ) : null}
                <div className="text-slate-700">
                  {t(`admin.portal.audit.actions.${event.action}`)} · {area(event.table_name)}
                </div>
                {details(event)}
                {event.record_id ? (
                  <div dir="ltr" className="text-start font-['DM_Mono'] text-xs text-slate-400">
                    {event.record_id}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-start text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.actor')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.action')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.area')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.details')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.record')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.audit.columns.when')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.rows.map((event) => (
                  <tr key={event.id}>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-900">{actorName(event)}</div>
                      {event.actor_email ? (
                        <div dir="ltr" className="text-start text-xs text-slate-500">
                          {event.actor_email}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-slate-700">{t(`admin.portal.audit.actions.${event.action}`)}</td>
                    <td className="px-3 py-2 text-slate-500">{area(event.table_name)}</td>
                    <td className="px-3 py-2 text-slate-700">{details(event) ?? '—'}</td>
                    <td dir="ltr" className="px-3 py-2 text-start font-['DM_Mono'] text-xs text-slate-500">
                      {event.record_id ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{when(event.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!list.loading && !list.error && list.rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {filtered ? t('admin.portal.audit.list.noMatch') : t('admin.portal.audit.list.empty')}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>
            {list.loading && list.rows.length === 0
              ? t('admin.portal.audit.list.loading')
              : list.error
                ? null
                : t('admin.portal.audit.list.showing', { shown: list.rows.length, count: list.total })}
          </span>
          {left > 0 ? (
            <button
              type="button"
              onClick={list.loadMore}
              disabled={list.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.loadingMore
                ? t('admin.portal.doctors.list.loadingMore')
                : t('admin.portal.doctors.list.showMore', { count: left })}
            </button>
          ) : null}
        </div>
      </Card>
    </div>
  );
};

const RevenueView = ({ context }: { context: AdminContext }) => {
  const ctx = context.dashboard?.context;
  const series = context.dashboard?.revenueDaily ?? [];
  return (
    <div className="space-y-5">
      <PageHeader title="Platform Revenue" subtitle="April 2026 · platform-wide revenue performance" />
      <div className="grid gap-4 md:grid-cols-3">
        <KpiTile
          label="Today"
          value={formatAed(ctx?.revenue_today_aed ?? 0)}
          caption={`Target ${formatAed(ctx?.revenue_target_aed ?? 0)}`}
          icon={CircleDollarSign}
          iconTone="bg-emerald-50 text-emerald-600 ring-emerald-100"
        />
        <KpiTile
          label="AI Revenue"
          value={formatAed(ctx?.ai_revenue_today_aed ?? 0)}
          caption={`Net margin ${formatAed(ctx?.ai_revenue_net_aed ?? 0)}`}
          icon={Bot}
          iconTone="bg-purple-50 text-purple-600 ring-purple-100"
        />
        <KpiTile
          label="Margin %"
          value={`${ctx?.ai_revenue_margin_pct?.toFixed(1) ?? '0.0'}%`}
          caption="AI services margin"
          icon={Activity}
          iconTone="bg-blue-50 text-blue-600 ring-blue-100"
        />
      </div>
      <Card>
        <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Daily Revenue Trend</h2>
        <RevenueBars revenueDaily={series} />
      </Card>
    </div>
  );
};

const SettingsView = ({ context }: { context: AdminContext }) => (
  <div className="space-y-5">
    <PageHeader title="Platform Settings" subtitle="Feature flags, environment configuration, and runtime settings" />
    <div className="grid gap-4 md:grid-cols-2">
      {(context.diagnostics?.featureFlags ?? []).map((flag) => (
        <Card key={flag.id}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{flag.environment}</div>
              <h3 className="mt-1 font-semibold text-slate-900">{flag.name}</h3>
              <p className="mt-1 text-sm text-slate-500">{flag.description ?? flag.key}</p>
            </div>
            <Pill tone={flag.is_enabled ? 'emerald' : 'slate'}>{flag.is_enabled ? 'On' : 'Off'}</Pill>
          </div>
          <div className="mt-3 text-xs text-slate-500">Rollout: {flag.rollout_percent}%</div>
        </Card>
      ))}
      {context.diagnostics?.featureFlags.length === 0 ? (
        <Card className="md:col-span-2">
          <div className="py-12 text-center text-slate-500">No feature flags defined yet.</div>
        </Card>
      ) : null}
    </div>
  </div>
);

const DiagnosticsView = ({ context }: { context: AdminContext }) => {
  const services = [
    ...(context.systemHealth?.services ?? []),
    ...(context.systemHealth?.integrations ?? []),
    ...(context.systemHealth?.aiServices ?? []),
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="Diagnostics" subtitle="Runtime diagnostics, feature flags, service checks" />
      <div className="grid gap-4 md:grid-cols-4">
        <KpiTile label="Feature Flags" value={formatNumber(context.diagnostics?.featureFlags.length)} icon={Settings} />
        <KpiTile
          label="Platform Settings"
          value={formatNumber(context.diagnostics?.platformSettings.length)}
          icon={Terminal}
        />
        <KpiTile label="Service Checks" value={formatNumber(services.length)} icon={Activity} />
        <KpiTile
          label="Degraded"
          value={formatNumber(degradedServiceCount(context.systemHealth))}
          icon={AlertTriangle}
          iconTone="bg-amber-50 text-amber-600 ring-amber-100"
        />
      </div>
      <Card>
        <h2 className="mb-4 font-['Plus_Jakarta_Sans'] text-lg font-bold">Service health</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {services.map((service) => (
            <ServiceCard key={service.id} service={service} />
          ))}
        </div>
      </Card>
    </div>
  );
};

/** Roles an admin can give on /admin/users (a user's own other role is added to their list). */
const ADMIN_ROLE_OPTIONS: UserRole[] = [
  'patient',
  'doctor',
  'pharmacy',
  'lab',
  'insurance',
  'clinic',
  'facility_admin',
  'super_admin',
];

const UsersView = ({ role }: { role?: UserRole }) => {
  const { t, i18n } = useTranslation();
  const roleLabel = useRoleLabel();
  const isPhone = useIsPhone();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  // QA-472: a role or status change waits for the confirmation dialog and a reason.
  const [pending, setPending] = useState<{ user: AdminUserRow; change: UserChange } | null>(null);
  // QA-473: the server searches every user, 50 at a time (it was the newest 120 only).
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const directory = useAdminUserDirectory({ search: debouncedSearch, role: role ?? null });
  const rows = directory.rows;
  const left = Math.max(directory.total - rows.length, 0);
  const searching = normalizeAdminUserSearch(debouncedSearch) !== '';

  const confirmPending = async (reason: string) => {
    if (!pending) return;
    const { user, change } = pending;
    const name = user.full_name || user.email || '—';
    if (change.kind === 'role') {
      await updateAdminUserRole(user.user_id, change.to, reason);
      setMessage(t('admin.portal.users.saved.role', { name }));
    } else {
      await updateAdminUserAccountStatus(user.user_id, change.to, reason);
      setMessage(
        t(change.to === 'suspended' ? 'admin.portal.users.saved.suspended' : 'admin.portal.users.saved.reactivated', {
          name,
        })
      );
    }
    directory.refetch();
  };

  const dateOrDash = (value: string | null) => (value ? formatClinicDate(value, i18n.language) : '—');
  const lastSignIn = (row: AdminUserRow) =>
    row.last_sign_in_at ? dateOrDash(row.last_sign_in_at) : t('admin.portal.users.table.neverSignedIn');

  const roleSelect = (row: AdminUserRow) => {
    const options = ADMIN_ROLE_OPTIONS.includes(row.role) ? ADMIN_ROLE_OPTIONS : [...ADMIN_ROLE_OPTIONS, row.role];
    return (
      <select
        value={row.role}
        aria-label={t('admin.portal.users.table.roleFor', { name: row.full_name || row.email || '—' })}
        onChange={(event) => {
          const next = event.target.value as UserRole;
          if (next === row.role) return;
          setMessage(null);
          setPending({ user: row, change: { kind: 'role', to: next } });
        }}
        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700"
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {roleLabel(value)}
          </option>
        ))}
      </select>
    );
  };

  const statusPill = (row: AdminUserRow) => (
    <Pill tone={row.account_status === 'suspended' ? 'rose' : row.profile_completed ? 'emerald' : 'amber'}>
      {t(
        row.account_status === 'suspended'
          ? 'admin.portal.users.status.suspended'
          : row.profile_completed
            ? 'admin.portal.users.status.active'
            : 'admin.portal.users.status.onboarding'
      )}
    </Pill>
  );

  const statusButton = (row: AdminUserRow) => (
    <button
      type="button"
      onClick={() => {
        setMessage(null);
        setPending({
          user: row,
          change: { kind: 'status', to: row.account_status === 'suspended' ? 'active' : 'suspended' },
        });
      }}
      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
        row.account_status === 'suspended'
          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
          : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
      }`}
    >
      {t(row.account_status === 'suspended' ? 'admin.portal.users.table.reactivate' : 'admin.portal.users.table.suspend')}
    </button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('admin.portal.users.title')}
        subtitle={
          directory.loading && rows.length === 0
            ? t('admin.portal.users.list.loading')
            : t('admin.portal.users.list.showing', { shown: rows.length, count: directory.total })
        }
      />
      {message ? (
        <div role="status" className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">
          {message}
        </div>
      ) : null}
      {pending ? (
        <UserChangeDialog
          user={pending.user}
          change={pending.change}
          onConfirm={confirmPending}
          onClose={() => setPending(null)}
        />
      ) : null}
      <Card>
        <div className="mb-3 flex items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <Search className="me-2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.users.list.searchLabel')}
            placeholder={t('admin.portal.users.list.searchPlaceholder')}
            className="w-full bg-transparent placeholder:text-slate-400 focus:outline-none"
          />
        </div>
        {directory.error ? (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            {t('admin.portal.users.list.loadFailed')}
            <button type="button" onClick={directory.refetch} className="font-semibold underline">
              {t('admin.portal.users.list.retry')}
            </button>
          </div>
        ) : null}
        {isPhone ? (
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.user_id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{row.full_name || '—'}</p>
                    <p className="truncate text-xs text-slate-500" dir="ltr">
                      {row.email ?? '—'}
                    </p>
                  </div>
                  {statusPill(row)}
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-slate-500">{t('admin.portal.users.table.city')}</dt>
                  <dd className="text-end text-slate-700">{row.city ?? '—'}</dd>
                  <dt className="text-slate-500">{t('admin.portal.users.table.joined')}</dt>
                  <dd className="text-end text-slate-700">{dateOrDash(row.created_at)}</dd>
                  <dt className="text-slate-500">{t('admin.portal.users.table.lastSignIn')}</dt>
                  <dd className="text-end text-slate-700">{lastSignIn(row)}</dd>
                </dl>
                <div className="mt-3 flex items-center justify-between gap-2">
                  {roleSelect(row)}
                  {statusButton(row)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-start text-[11px] uppercase tracking-wider text-slate-500 rtl:tracking-normal">
                <tr>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.user')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.role')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.email')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.city')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.joined')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.lastSignIn')}</th>
                  <th className="px-3 py-2 text-start">{t('admin.portal.users.table.status')}</th>
                  <th className="px-3 py-2 text-end">{t('admin.portal.users.table.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.user_id}>
                    <td className="px-3 py-2 font-semibold text-slate-900">{row.full_name || '—'}</td>
                    <td className="px-3 py-2">
                      {roleSelect(row)}
                    </td>
                    <td className="px-3 py-2 text-slate-600" dir="ltr">
                      {row.email ?? '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.city ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-500">{dateOrDash(row.created_at)}</td>
                    <td className="px-3 py-2 text-slate-500">{lastSignIn(row)}</td>
                    <td className="px-3 py-2">
                      {statusPill(row)}
                    </td>
                    <td className="px-3 py-2 text-end">
                      {statusButton(row)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!directory.loading && !directory.error && rows.length === 0 ? (
          <div className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            {searching ? (
              <>
                <p>{t('admin.portal.users.list.noMatch')}</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setDebouncedSearch('');
                  }}
                  className="mt-2 font-semibold text-teal-700 underline"
                >
                  {t('admin.portal.users.list.reset')}
                </button>
              </>
            ) : (
              <p>{t('admin.portal.users.list.empty')}</p>
            )}
          </div>
        ) : null}
        {left > 0 ? (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={directory.loadMore}
              disabled={directory.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {directory.loadingMore
                ? t('admin.portal.users.list.loadingMore')
                : t('admin.portal.users.list.showMore', { count: left })}
            </button>
          </div>
        ) : null}
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Body & route exports
// ---------------------------------------------------------------------------

const AdminBody = ({ page, context }: { page: AdminPage; context: AdminContext }) => {
  if (context.loading && !context.metrics && !context.dashboard) {
    return (
      <Card>
        <div className="py-12 text-center text-slate-500">Loading admin workspace…</div>
      </Card>
    );
  }
  if (page === 'dashboard') return <DashboardView context={context} />;
  if (page === 'patients') return <PatientsView context={context} />;
  if (page === 'doctors') return <DoctorsView />;
  if (page === 'organizations') return <OrganizationsView context={context} />;
  if (page === 'insurance') return <InsuranceView context={context} />;
  if (page === 'ai') return <AiView context={context} />;
  if (page === 'integrations') return <ServicesView context={context} mode="integrations" />;
  if (page === 'system') return <ServicesView context={context} mode="system" />;
  if (page === 'nabidh') return <ServicesView context={context} mode="nabidh" />;
  if (page === 'security') return <SecurityView />;
  if (page === 'compliance' || page === 'audit') return <ComplianceView context={context} mode={page} />;
  if (page === 'revenue') return <RevenueView context={context} />;
  if (page === 'diagnostics') return <DiagnosticsView context={context} />;
  if (page === 'users') return <UsersView />;
  if (page === 'clinics') return <ClinicsView />;
  return <SettingsView context={context} />;
};

const AdminRoute = ({ page }: { page: AdminPage }) => {
  const context = useAdminContextValue();
  useEffect(() => {
    document.title = `${titleForPage(page)} · CeenAiX Admin`;
  }, [page]);
  return (
    <AdminShell page={page} context={context}>
      <AdminBody page={page} context={context} />
    </AdminShell>
  );
};

export const AdminDashboard = () => <AdminRoute page="dashboard" />;
export const AdminPatients = () => <AdminRoute page="patients" />;
export const AdminDoctors = () => <AdminRoute page="doctors" />;
export const AdminOrganizations = () => <AdminRoute page="organizations" />;
export const AdminInsurance = () => <AdminRoute page="insurance" />;
export const AdminAiAnalytics = () => <AdminRoute page="ai" />;
export const AdminIntegrations = () => <AdminRoute page="integrations" />;
export const AdminRevenue = () => <AdminRoute page="revenue" />;
export const AdminNabidh = () => <AdminRoute page="nabidh" />;
export const AdminCompliance = () => <AdminRoute page="compliance" />;
export const AdminAudit = () => <AdminRoute page="audit" />;
export const AdminSecurity = () => <AdminRoute page="security" />;
export const AdminSystemHealth = () => <AdminRoute page="system" />;
export const AdminPlatformSettings = () => <AdminRoute page="settings" />;
export const AdminUsers = () => <AdminRoute page="users" />;
export const AdminDiagnostics = () => <AdminRoute page="diagnostics" />;
export const AdminClinics = () => <AdminRoute page="clinics" />;
