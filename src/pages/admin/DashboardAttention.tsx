import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, FileWarning, Send, Stethoscope } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAdminNabidhTotals } from '../../hooks';
import type { useAdminDoctorSummary } from '../../hooks';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import type { useAdminComplianceFacts } from '../../hooks/use-admin-compliance-facts';
import type { AdminIncident, Organization } from '../../types';

/**
 * QA-527: what needs an admin's attention, from real records. The dashboard showed seeded
 * "issues" with action buttons, and "N active sessions · N issues detected".
 */
export const DashboardAttention = ({
  incidents,
  incidentsLoaded,
  organizations,
  doctors,
  compliance,
}: {
  incidents: AdminIncident[];
  incidentsLoaded: boolean;
  organizations: Organization[];
  /** QA-531: loaded once by the dashboard (the tiles use it too). */
  doctors: ReturnType<typeof useAdminDoctorSummary>;
  /** QA-638: loaded once by the dashboard (the licences and NABIDH card uses it too). */
  compliance: ReturnType<typeof useAdminComplianceFacts>;
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const nabidh = useAdminNabidhTotals();

  useEffect(() => {
    if (doctors.error) console.error('[admin] dashboard doctor counts failed to load:', doctors.error);
    if (nabidh.error) console.error('[admin] dashboard NABIDH totals failed to load:', nabidh.error);
  }, [doctors.error, nabidh.error]);

  const openSerious = incidents.filter(
    (i) => (i.severity === 'high' || i.severity === 'critical') && (i.status === 'open' || i.status === 'investigating')
  ).length;
  const pendingOrgs = organizations.filter((org) => org.status === 'pending').length;

  const places = compliance.facts ? [compliance.facts.licences.clinic, compliance.facts.licences.pharmacy] : [];
  const placeLicences = places.reduce((sum, fact) => sum + fact.expired + fact.unconfirmed + fact.blocked, 0);

  const items: Array<{ key: string; count: number; icon: LucideIcon; href: string; tone: string }> = [
    { key: 'incidents', count: openSerious, icon: AlertTriangle, href: '/admin/compliance', tone: 'rose' },
    {
      key: 'nabidh',
      count: (nabidh.data?.failed ?? 0) + (nabidh.data?.blocked ?? 0),
      icon: Send,
      href: '/admin/nabidh',
      tone: 'rose',
    },
    { key: 'licenceExpired', count: doctors.data?.expired ?? 0, icon: FileWarning, href: '/admin/doctors', tone: 'rose' },
    { key: 'licenceExpiring', count: doctors.data?.expiring ?? 0, icon: FileWarning, href: '/admin/doctors', tone: 'amber' },
    { key: 'licencePending', count: doctors.data?.pending ?? 0, icon: Stethoscope, href: '/admin/doctors', tone: 'amber' },
    { key: 'placeLicences', count: placeLicences, icon: FileWarning, href: '/admin/compliance', tone: 'amber' },
    { key: 'orgsPending', count: pendingOrgs, icon: Building2, href: '/admin/organizations', tone: 'amber' },
  ].filter((item) => item.count > 0);

  const loading = doctors.loading || nabidh.loading || (compliance.loading && !compliance.facts) || !incidentsLoaded;
  const someFailed = Boolean(doctors.error || nabidh.error || (!compliance.loading && !compliance.facts));

  return (
    <section
      aria-label={t('admin.portal.dashboard.attention.title')}
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <h2 className="mb-3 font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
        {t('admin.portal.dashboard.attention.title')}
      </h2>
      {items.length ? (
        <ul className="grid gap-3 md:grid-cols-3">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => navigate(item.href)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-3 text-start transition hover:shadow-sm ${
                    item.tone === 'rose' ? 'border-rose-200 bg-rose-50' : 'border-amber-200 bg-amber-50'
                  }`}
                >
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${item.tone === 'rose' ? 'text-rose-600' : 'text-amber-600'}`} />
                  <span className="text-sm font-semibold text-slate-900">
                    {t(`admin.portal.dashboard.attention.${item.key}`, {
                      count: item.count,
                      formatted: formatLocaleDigits(item.count, i18n.language),
                    })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : loading ? (
        <p className="text-sm text-slate-500">{t('admin.portal.dashboard.attention.loading')}</p>
      ) : someFailed ? null : (
        <p className="flex items-center gap-2 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> {t('admin.portal.dashboard.attention.none')}
        </p>
      )}
      {someFailed ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-rose-700">
          {t('admin.portal.dashboard.attention.someFailed')}
          <button
            type="button"
            onClick={() => {
              void doctors.refetch();
              void nabidh.refetch();
              compliance.refetch();
            }}
            className="font-semibold underline"
          >
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : null}
    </section>
  );
};
