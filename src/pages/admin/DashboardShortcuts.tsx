import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Activity, Bot, Building2, FileText, ShieldCheck, Stethoscope } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const SHORTCUTS: Array<{ key: string; icon: LucideIcon; href: string }> = [
  { key: 'doctors', icon: Stethoscope, href: '/admin/doctors' },
  { key: 'organizations', icon: Building2, href: '/admin/organizations' },
  { key: 'ai', icon: Bot, href: '/admin/ai' },
  { key: 'compliance', icon: ShieldCheck, href: '/admin/compliance' },
  { key: 'audit', icon: FileText, href: '/admin/audit' },
  { key: 'systemHealth', icon: Activity, href: '/admin/system-health' },
];

/**
 * QA-530: shortcuts to the admin pages. "Quick Actions" showed seeded figures (pending doctors,
 * revenue today, AI sessions, a DHA score), a "Platform Revenue" and a "Fraud Review" link with
 * nothing real behind them, "Generate Report · April 2026" (opened the Revenue page), and "System
 * Logs", which opened the old diagnostics page outside the menu. Real counts are under "Needs
 * attention" and in the tiles.
 */
export const DashboardShortcuts = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <section
      aria-label={t('admin.portal.dashboard.shortcuts.title')}
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <h2 className="mb-3 font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
        {t('admin.portal.dashboard.shortcuts.title')}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {SHORTCUTS.map(({ key, icon: Icon, href }) => (
          <button
            type="button"
            key={key}
            onClick={() => navigate(href)}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-start transition hover:border-teal-300 hover:bg-teal-50/30"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
              <Icon className="h-4 w-4" aria-hidden />
            </span>
            <span className="text-sm font-bold text-slate-900">{t(`admin.portal.dashboard.shortcuts.${key}`)}</span>
          </button>
        ))}
      </div>
    </section>
  );
};
