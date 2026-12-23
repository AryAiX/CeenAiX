import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { AdminAuditEventRow, Organization } from '../../types';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { ORG_KINDS, RECENT_ACTIVITY_ROWS, organizationsByCity } from './dashboard-activity';

/**
 * QA-611 (backlog B-A08): two dashboard cards from real data. QA-530 removed a "Live Activity ·
 * REAL-TIME" list of seeded events and a "Connected Organizations — UAE" map with organizations
 * at made-up spots.
 * - Recent activity: the newest events of the audit log (who, what, which area, Dubai time),
 *   as loaded with the page, with a link to the full audit log.
 * - Organizations by city: the organizations (not archived) counted by their recorded city, by kind.
 * Portal status needs a monitor and waits for the managers' decision (Part 3, question 10).
 */
export const DashboardActivity = ({
  events,
  eventsLoaded,
  eventsError,
  onRetryEvents,
  organizations,
  organizationsLoaded,
}: {
  events: readonly AdminAuditEventRow[];
  eventsLoaded: boolean;
  eventsError: boolean;
  onRetryEvents: () => void;
  organizations: readonly Organization[];
  organizationsLoaded: boolean;
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const D = 'admin.portal.dashboard.activity';
  const M = 'admin.portal.dashboard.cities';
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const area = (value: string) => t(`admin.portal.audit.areas.${value}`, { defaultValue: value });
  const recent = [...events].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, RECENT_ACTIVITY_ROWS);
  const cities = organizationsByCity(organizations);
  const largest = Math.max(1, ...cities.map((city) => city.total));

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <section aria-label={t(`${D}.title`)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t(`${D}.title`)}</h2>
          <button type="button" onClick={() => navigate('/admin/audit')} className="text-sm font-semibold text-teal-700 hover:underline">
            {t(`${D}.openAudit`)}
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-500">{t(`${D}.note`)}</p>
        {eventsError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
            {t(`${D}.loadFailed`)}
            <button type="button" onClick={onRetryEvents} className="font-semibold underline">
              {t('admin.portal.doctors.list.retry')}
            </button>
          </div>
        ) : !eventsLoaded ? (
          <p className="text-sm text-slate-500">{t(`${D}.loading`)}</p>
        ) : recent.length === 0 ? (
          <p className="text-sm text-slate-500">{t(`${D}.empty`)}</p>
        ) : (
          <ul className="divide-y divide-slate-100" data-testid="admin-recent-activity">
            {recent.map((event) => (
              <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-slate-900">{event.actor_name ?? t('admin.portal.audit.system')}</span>{' '}
                  <span className="text-slate-600">
                    {t(`${D}.line`, { action: t(`admin.portal.audit.actions.${event.action}`), area: area(event.table_name) })}
                  </span>
                </span>
                <span className="text-xs text-slate-500">
                  {formatClinicDate(event.created_at, i18n.language)} · {formatClinicTime(event.created_at, i18n.language)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label={t(`${M}.title`)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t(`${M}.title`)}</h2>
          <button type="button" onClick={() => navigate('/admin/organizations')} className="text-sm font-semibold text-teal-700 hover:underline">
            {t(`${M}.openOrganizations`)}
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-500">{t(`${M}.note`)}</p>
        {!organizationsLoaded ? (
          <p className="text-sm text-slate-500">{t(`${D}.loading`)}</p>
        ) : cities.length === 0 ? (
          <p className="text-sm text-slate-500">{t(`${M}.empty`)}</p>
        ) : (
          <ul className="space-y-2" data-testid="admin-org-cities">
            {cities.map((group) => (
              <li key={group.city ?? '—'} aria-label={t(`${M}.cityLabel`, { city: group.city ?? t(`${M}.noCity`), count: group.total })}>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-semibold text-slate-800">{group.city ?? t(`${M}.noCity`)}</span>
                  <span className="font-['DM_Mono'] font-bold text-slate-900">{digits(group.total)}</span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-100" aria-hidden="true">
                  <div className="h-2 rounded-full bg-teal-500" style={{ width: `${Math.round((group.total / largest) * 100)}%` }} />
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {ORG_KINDS.filter((kind) => group.byKind[kind])
                    .map((kind) => `${t(`admin.portal.orgs.kind.${kind}`)} ${digits(group.byKind[kind] ?? 0)}`)
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
