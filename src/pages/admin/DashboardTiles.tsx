import { useTranslation } from 'react-i18next';
import { useAdminAiUsage, useAdminUserAccountCounts } from '../../hooks';
import type { useAdminDoctorSummary } from '../../hooks';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import type { Organization } from '../../types';

const ORG_KINDS = ['clinic', 'hospital', 'pharmacy', 'lab', 'insurance'] as const;

/**
 * QA-528: dashboard tiles from real records (patients, doctors by licence status, organizations
 * by type, AI chats). The tiles were seeded figures with made-up growth ("+23.1%"), a revenue
 * tile (no payment records exist) and "Platform Uptime · All systems operational" (no monitor).
 */
export const DashboardTiles = ({
  doctors,
  organizations,
  organizationsLoaded,
}: {
  /** QA-531: loaded once by the dashboard ("Needs attention" uses it too). */
  doctors: ReturnType<typeof useAdminDoctorSummary>;
  organizations: Organization[];
  organizationsLoaded: boolean;
}) => {
  const { t, i18n } = useTranslation();
  const patients = useAdminUserAccountCounts('patient');
  const ai = useAdminAiUsage();
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);

  const orgKinds = ORG_KINDS.map((kind) => ({ kind, count: organizations.filter((org) => org.kind === kind).length })).filter(
    (entry) => entry.count > 0
  );

  const tiles: Array<{ key: string; value: string; caption?: string; failed: boolean; waiting: boolean }> = [
    {
      key: 'patients',
      value: digits(patients.data?.all ?? 0),
      caption: patients.data
        ? t('admin.portal.dashboard.tiles.patientsCaption', {
            joined: digits(patients.data.new_this_month),
            signedIn: digits(patients.data.signed_in_30d),
          })
        : undefined,
      failed: Boolean(patients.error && !patients.data),
      waiting: patients.loading && !patients.data,
    },
    {
      key: 'doctors',
      value: digits(doctors.data?.all ?? 0),
      caption: doctors.data
        ? t('admin.portal.dashboard.tiles.doctorsCaption', {
            valid: digits(doctors.data.active + doctors.data.expiring),
            pending: digits(doctors.data.pending),
          })
        : undefined,
      failed: Boolean(doctors.error && !doctors.data),
      waiting: doctors.loading && !doctors.data,
    },
    {
      key: 'organizations',
      value: digits(organizations.length),
      caption: orgKinds.length
        ? orgKinds.map((entry) => t(`admin.portal.dashboard.tiles.orgKind.${entry.kind}`, { count: entry.count, formatted: digits(entry.count) })).join(' · ')
        : undefined,
      failed: false,
      waiting: !organizationsLoaded,
    },
    {
      key: 'ai',
      value: digits(ai.data?.sessions_today ?? 0),
      caption: ai.data ? t('admin.portal.dashboard.tiles.aiCaption', { month: digits(ai.data.sessions_30d) }) : undefined,
      failed: Boolean(ai.error && !ai.data),
      waiting: ai.loading && !ai.data,
    },
  ];

  return (
    <section aria-label={t('admin.portal.dashboard.tiles.label')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
            {t(`admin.portal.dashboard.tiles.${tile.key}`)}
          </p>
          <p className="mt-2 font-['DM_Mono'] text-3xl font-bold text-slate-900">
            {tile.failed ? '—' : tile.waiting ? '…' : tile.value}
          </p>
          {tile.failed ? (
            <p className="mt-1 text-xs text-rose-700">{t('admin.portal.dashboard.tiles.failed')}</p>
          ) : tile.caption && !tile.waiting ? (
            <p className="mt-1 text-xs text-slate-500">{tile.caption}</p>
          ) : null}
        </div>
      ))}
    </section>
  );
};
