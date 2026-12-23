import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Languages,
  LogOut,
  Settings as SettingsIcon,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../lib/auth-context';
import { clinicTodayKey } from '../lib/clinic-booking-time';
import { pharmacyLicenceStatus, usePharmacyIdentity, type PharmacyLicenceStatus } from '../hooks/use-pharmacy-identity';
import { LanguageSwitcher } from './LanguageSwitcher';
import { OpsSignOutDialog } from './OpsSignOutDialog';
import { PharmacyNotificationBell, PharmacyUnreadNotificationsBadge } from './PharmacyNotificationBell';
import { RowActionsMenu } from './RowActionsMenu';

export interface OpsShellNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  description?: string;
  badge?: number | string | null;
  badgeTone?: 'blue' | 'amber';
  /** QA-316: a badge the frame keeps up to date itself (the pharmacy's unread notifications). */
  liveBadge?: 'pharmacyNotifications';
  section?: 'main' | 'analytics' | 'account';
  disabled?: boolean;
}

interface OpsShellProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  navItems: OpsShellNavItem[];
  actions?: ReactNode;
  children: ReactNode;
  accent?: 'slate' | 'emerald' | 'cyan' | 'violet';
  variant?: 'default' | 'pharmacy';
}

const LICENCE_PILL: Record<PharmacyLicenceStatus, string> = {
  active: 'bg-emerald-400/20 text-emerald-100',
  expires_soon: 'bg-amber-400/20 text-amber-100',
  expired: 'bg-red-500/25 text-red-100',
  not_confirmed: 'bg-white/10 text-white/70',
  not_on_file: 'bg-white/10 text-white/70',
};

/** QA-601 (B-P05): the pharmacy's real name, licence number and licence status, and who is signed in. */
function PharmacySidebarCard({ displayName }: { displayName: string }) {
  const { t } = useTranslation('common');
  const { data: identity } = usePharmacyIdentity();
  const status = identity ? pharmacyLicenceStatus(identity, clinicTodayKey()) : null;
  return (
    <div className="mx-3 my-3 shrink-0 rounded-xl border border-emerald-300/25 bg-emerald-500/15 p-3" data-testid="pharmacy-user-card">
      {identity ? (
        <>
          <div className="truncate text-[13px] font-bold text-white" data-testid="pharmacy-card-name">{identity.name}</div>
          <div className="mt-0.5 truncate text-[11px] text-emerald-200" data-testid="pharmacy-card-licence">
            {identity.licenseNumber
              ? t('opsShell.pharmacyLicence', { number: identity.licenseNumber })
              : t('opsShell.pharmacyLicenceNone')}
          </div>
          {status ? (
            <span
              data-testid="pharmacy-card-licence-status"
              data-status={status}
              className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${LICENCE_PILL[status]}`}
            >
              {t(`opsShell.licenceStatus.${status}`)}
            </span>
          ) : null}
          <div className="mt-2 truncate border-t border-emerald-300/20 pt-2 text-[11px] text-emerald-100/80" data-testid="pharmacy-card-person">
            {t('opsShell.signedInAs', { name: displayName })}
          </div>
        </>
      ) : (
        <>
          <div className="truncate text-[13px] font-bold text-white">{displayName}</div>
          <div className="mt-0.5 text-[11px] text-emerald-200">{t('opsShell.pharmacyTeam', { defaultValue: 'Pharmacy team' })}</div>
        </>
      )}
    </div>
  );
}

const ACCENT_BAR: Record<NonNullable<OpsShellProps['accent']>, string> = {
  slate: 'from-slate-600 to-slate-800',
  emerald: 'from-emerald-500 to-teal-600',
  cyan: 'from-cyan-500 to-blue-600',
  violet: 'from-violet-500 to-fuchsia-600',
};

export const OpsShell = ({
  title,
  subtitle,
  eyebrow,
  navItems,
  actions,
  children,
  accent = 'slate',
  variant = 'default',
}: OpsShellProps) => {
  const { profile, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { i18n, t } = useTranslation('common');
  const isArabic = i18n.language.startsWith('ar');
  const [pharmacyCollapsed, setPharmacyCollapsed] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const displayName =
    profile?.full_name?.trim() || profile?.first_name?.trim() || user?.email?.split('@')[0] || 'CeenAiX';

  // Initials in any script (a one-word Arabic name used to give a single letter or a fallback).
  const userInitials = (() => {
    const parts = displayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return (parts.length >= 2 ? [...parts[0]][0] + [...parts[1]][0] : [...parts[0]].slice(0, 2).join('')).toUpperCase();
  })();

  if (variant === 'pharmacy') {
    const pharmacySections = [
      // QA-310: section titles in the page language (they were English capitals).
      { id: 'main' as const, title: t('opsShell.sectionMain', { defaultValue: 'Main' }), items: navItems.filter((item) => (item.section ?? 'main') === 'main') },
      { id: 'analytics' as const, title: t('opsShell.sectionAnalytics', { defaultValue: 'Analytics' }), items: navItems.filter((item) => item.section === 'analytics') },
      { id: 'account' as const, title: t('opsShell.sectionAccount', { defaultValue: 'Account' }), items: navItems.filter((item) => item.section === 'account') },
    ].filter((section) => section.items.length > 0);

    // QA-311: a menu item is the current page also on its sub-pages (e.g. /pharmacy/dispensing?id=…).
    const isActive = (href: string) => location.pathname === href || location.pathname.startsWith(`${href}/`);

    return (
      <div className="flex h-screen overflow-hidden bg-slate-50">
        <aside
          className={`relative hidden h-full shrink-0 flex-col bg-emerald-950 transition-all duration-300 lg:flex ${
            pharmacyCollapsed ? 'w-[72px]' : 'w-[260px]'
          }`}
        >
          <button
            type="button"
            onClick={() => setPharmacyCollapsed((current) => !current)}
            className="absolute -end-3 top-16 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:shadow-md"
            aria-label={
              pharmacyCollapsed
                ? t('opsShell.expandSidebar', { defaultValue: 'Expand the menu' })
                : t('opsShell.collapseSidebar', { defaultValue: 'Collapse the menu' })
            }
            aria-expanded={!pharmacyCollapsed}
          >
            {/* QA-311: the arrows point the right way in Arabic too. */}
            {pharmacyCollapsed ? (
              <ChevronRight className="h-3 w-3 rtl:rotate-180" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-3 w-3 rtl:rotate-180" aria-hidden="true" />
            )}
          </button>

          <div className="flex h-16 shrink-0 items-center border-b border-emerald-300/20 px-4">
            {pharmacyCollapsed ? (
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-700 text-lg font-bold text-white">
                C
              </div>
            ) : (
              <div>
                <div className="text-lg font-bold text-white">CeenAiX</div>
                <div className="text-[9px] uppercase tracking-[0.3em] text-emerald-300 rtl:tracking-normal">
                  {t('opsShell.pharmacyPortal', { defaultValue: 'Pharmacy portal' })}
                </div>
              </div>
            )}
          </div>

          {/* QA-307: no made-up card ("Al Shifa Pharmacy / Al Barsha · DHA Licensed ✅", "Head Pharmacist",
              "Active shift" for every pharmacy). QA-601 (B-P05): the real pharmacy and licence, and who is
              signed in (there is no shift data, so no "on shift"). */}
          {!pharmacyCollapsed ? <PharmacySidebarCard displayName={displayName} /> : null}

          <nav aria-label={t('opsShell.menu', { defaultValue: 'Menu' })} className="flex-1 overflow-y-auto py-2">
            {pharmacySections.map((section) => (
              <div key={section.id} className="mb-2">
                {!pharmacyCollapsed ? (
                  <div className="px-4 py-1 text-[9px] uppercase tracking-[0.3em] text-emerald-300/60 rtl:tracking-normal">
                    {section.title}
                  </div>
                ) : null}

                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  const content = (
                    <>
                      <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-emerald-300' : 'text-white/60'}`} aria-hidden="true" />
                      {!pharmacyCollapsed ? (
                        <>
                          <span className={`ms-3 flex-1 text-start text-[13px] ${active ? 'font-semibold text-white' : 'text-white/75'}`}>
                            {item.label}
                          </span>
                          {item.liveBadge === 'pharmacyNotifications' ? (
                            <PharmacyUnreadNotificationsBadge className="flex min-w-[18px] items-center justify-center rounded-full bg-blue-500 px-1.5 text-[10px] font-bold text-white" />
                          ) : item.badge ? (
                            <span
                              className={`flex min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white ${
                                item.badgeTone === 'amber' ? 'bg-amber-500' : 'bg-blue-500'
                              }`}
                            >
                              {item.badge}
                            </span>
                          ) : null}
                        </>
                      ) : null}
                      {pharmacyCollapsed && item.liveBadge === 'pharmacyNotifications' ? (
                        <PharmacyUnreadNotificationsBadge className="absolute end-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-500 px-1 text-[9px] font-bold text-white" />
                      ) : null}
                      {pharmacyCollapsed && item.badge ? (
                        <span
                          className={`absolute end-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold text-white ${
                            item.badgeTone === 'amber' ? 'bg-amber-500' : 'bg-blue-500'
                          }`}
                        >
                          {item.badge}
                        </span>
                      ) : null}
                    </>
                  );

                  return item.disabled ? (
                    <button
                      key={item.href}
                      type="button"
                      disabled
                      className={`relative flex h-11 w-full items-center px-4 opacity-60 ${
                        pharmacyCollapsed ? 'justify-center px-0' : ''
                      }`}
                    >
                      {content}
                    </button>
                  ) : (
                    // QA-311: real links (open in a new tab, "current page" for screen readers); with the
                    // menu collapsed the link keeps its name.
                    <NavLink
                      key={item.href}
                      to={item.href}
                      aria-current={active ? 'page' : undefined}
                      aria-label={pharmacyCollapsed ? item.label : undefined}
                      title={pharmacyCollapsed ? item.label : undefined}
                      className={`relative flex h-11 w-full items-center border-s-[3px] transition ${
                        pharmacyCollapsed ? 'justify-center px-0' : 'px-4'
                      } ${
                        active
                          ? 'border-emerald-300 bg-emerald-500/25'
                          : 'border-transparent hover:bg-white/[0.07]'
                      }`}
                    >
                      {content}
                    </NavLink>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* QA-307: no made-up boxes ("Live prescription queue · DB-bound dispensing and inventory · DHA
              sync ready", and "DHA COMPLIANT" with the licence number DHA-PHARM-2019-003481 for everyone). */}
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            aria-label={pharmacyCollapsed ? t('portalShell.signOut', { defaultValue: 'Sign out' }) : undefined}
            className={`flex h-12 shrink-0 items-center border-t border-emerald-300/15 px-4 text-white/40 transition hover:bg-red-500/10 hover:text-red-200 ${
              pharmacyCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <LogOut className="h-4 w-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            {!pharmacyCollapsed ? (
              <span className="ms-3 text-[13px]">{t('portalShell.signOut', { defaultValue: 'Sign Out' })}</span>
            ) : null}
          </button>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="sticky top-0 z-30 min-h-16 shrink-0 border-b border-slate-200 bg-white">
            <div className="flex h-16 items-center gap-4 px-6">
              <div className="min-w-0 shrink">
                <h1 className="truncate text-[18px] font-bold text-slate-900">{title}</h1>
                <div className="truncate text-[12px] text-slate-400">
                  {subtitle ?? ''}
                </div>
              </div>
              {/* QA-307: no "New prescription queue synced from Supabase" banner (always shown). */}
              {/* QA-308: no buttons that do nothing ("Scan Barcode" without a scanner, "New Manual Rx" that
                  only opened Dispensing, a bell with an always-on dot and no notifications, and a name with a
                  menu arrow but no menu). */}
              <div className="ms-auto flex shrink-0 items-center gap-2" data-testid="pharmacy-top-actions">
                {/* QA-315: the bell, with the unread count. */}
                <PharmacyNotificationBell />
                {/* QA-309: the language toggle, on every screen size (the pharmacy portal had none). */}
                <LanguageSwitcher dense variant="light" />
                {/* QA-601 (B-P03): the name opens the account menu (Profile, Settings, language, Sign out) on
                    every screen size; it replaces the phone-only sign-out button (QA-309). */}
                <RowActionsMenu
                  label={t('opsShell.accountMenu')}
                  testId="pharmacy-account-menu"
                  triggerClassName="flex items-center gap-2 rounded-lg px-2 py-1.5 text-start transition hover:bg-slate-100"
                  trigger={
                    <>
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-emerald-600 to-emerald-700 text-xs font-bold text-white"
                        aria-hidden="true"
                      >
                        {userInitials}
                      </span>
                      <span className="hidden text-[13px] font-medium text-slate-700 lg:inline">{displayName}</span>
                      <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    </>
                  }
                  actions={[
                    {
                      key: 'profile',
                      label: t('opsShell.menuProfile'),
                      icon: <UserRound className="h-4 w-4" aria-hidden="true" />,
                      onSelect: () => navigate('/pharmacy/profile'),
                    },
                    {
                      key: 'settings',
                      label: t('opsShell.menuSettings'),
                      icon: <SettingsIcon className="h-4 w-4" aria-hidden="true" />,
                      onSelect: () => navigate('/pharmacy/settings'),
                    },
                    {
                      key: 'language',
                      label: isArabic ? t('opsShell.menuEnglish') : t('opsShell.menuArabic'),
                      icon: <Languages className="h-4 w-4" aria-hidden="true" />,
                      onSelect: () => {
                        void i18n.changeLanguage(isArabic ? 'en' : 'ar');
                      },
                    },
                    {
                      key: 'sign-out',
                      label: t('portalShell.signOut', { defaultValue: 'Sign out' }),
                      tone: 'danger',
                      icon: <LogOut className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />,
                      onSelect: () => setShowLogoutConfirm(true),
                    },
                  ]}
                />
              </div>
            </div>
          </header>
          <nav
            aria-label={t('opsShell.menu', { defaultValue: 'Menu' })}
            className="lg:hidden flex shrink-0 gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              const className = `inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
              } ${item.disabled ? 'opacity-60' : ''}`;
              const inner = (
                <>
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.liveBadge === 'pharmacyNotifications' ? (
                    <PharmacyUnreadNotificationsBadge className="rounded-full bg-blue-500 px-1.5 py-0.5 text-[9px] font-bold text-white" />
                  ) : null}
                  {item.badge ? (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white ${
                        item.badgeTone === 'amber' ? 'bg-amber-500' : 'bg-blue-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </>
              );
              // QA-311: real links on a phone and tablet too.
              return item.disabled ? (
                <button key={item.href} type="button" disabled className={className}>
                  {inner}
                </button>
              ) : (
                <NavLink key={item.href} to={item.href} aria-current={active ? 'page' : undefined} className={className}>
                  {inner}
                </NavLink>
              );
            })}
          </nav>
          <main className="flex-1 overflow-auto">{children}</main>
        </div>
        <OpsSignOutDialog open={showLogoutConfirm} onClose={() => setShowLogoutConfirm(false)} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className={`bg-gradient-to-r ${ACCENT_BAR[accent]} text-white`}>
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8">
          <div className={`flex items-center justify-between gap-4 ${isArabic ? 'flex-row-reverse' : ''}`}>
            <div className={`flex items-center gap-3 ${isArabic ? 'flex-row-reverse' : ''}`}>
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white/90 transition hover:bg-white/20"
                aria-label={t('pageHeader.goBack', { defaultValue: 'Go back' })}
              >
                <ArrowLeft className={`h-4 w-4 ${isArabic ? 'rotate-180' : ''}`} />
              </button>
              <div>
                {eyebrow ? (
                  <p className="text-[10px] font-semibold uppercase tracking-[0.3em] text-white/70">
                    {eyebrow}
                  </p>
                ) : null}
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
                {subtitle ? <p className="mt-1 text-sm text-white/80">{subtitle}</p> : null}
              </div>
            </div>
            <div className={`flex items-center gap-3 ${isArabic ? 'flex-row-reverse' : ''}`}>
              <div className="hidden sm:block text-right">
                <p className="text-sm font-semibold">{displayName}</p>
                <p className="text-xs text-white/70">{profile?.role ?? '—'}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t('portalShell.signOut', { defaultValue: 'Sign out' })}</span>
              </button>
              {actions}
            </div>
          </div>
          <nav className={`-mx-1 flex gap-1 overflow-x-auto ${isArabic ? 'flex-row-reverse' : ''}`}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.href;
              return (
                <NavLink
                  key={item.href}
                  to={item.href}
                  className={() =>
                    `inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-slate-900 shadow'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      <OpsSignOutDialog open={showLogoutConfirm} onClose={() => setShowLogoutConfirm(false)} />
    </div>
  );
};
