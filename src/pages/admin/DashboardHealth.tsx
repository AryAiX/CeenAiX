import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import type { AdminSystemHealthPayload, ServiceHealthSnapshot } from '../../types';
import { PORTALS, allServices, isNotSetUp, monitorIsSilent, portalStatus, type PortalState } from './service-health';

const STATUS_KEYS = ['down', 'degraded', 'unknown', 'healthy', 'notSetUp'] as const;
type StatusKey = (typeof STATUS_KEYS)[number];
const STATUS_TONES: Record<StatusKey, string> = {
  down: 'bg-rose-50 text-rose-700 ring-rose-200',
  degraded: 'bg-amber-50 text-amber-700 ring-amber-200',
  unknown: 'bg-slate-100 text-slate-700 ring-slate-200',
  healthy: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  notSetUp: 'bg-white text-slate-500 ring-slate-200',
};
const PORTAL_TONES: Record<PortalState, string> = {
  working: STATUS_TONES.healthy,
  partly: STATUS_TONES.degraded,
  slow: STATUS_TONES.degraded,
  down: STATUS_TONES.down,
  unknown: STATUS_TONES.unknown,
};
const PILL = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1';

const statusKey = (row: ServiceHealthSnapshot): StatusKey => (isNotSetUp(row) ? 'notSetUp' : row.status);

/**
 * QA-629 (backlog B-A06, B-A08): platform health and portal status on the dashboard, from the
 * platform monitor's checks (QA-628). QA-530 removed a "System Health" card that said "All Healthy"
 * with no recent checks and a "Portal Status" card with seeded users and response times.
 */
export const DashboardHealth = ({
  health,
  failed,
  onRetry,
}: {
  health: AdminSystemHealthPayload | null;
  failed: boolean;
  onRetry: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const S = 'admin.portal.services';
  const H = 'admin.portal.dashboard.health';
  const P = 'admin.portal.dashboard.portals';
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const name = (row: ServiceHealthSnapshot) => t(`${S}.names.${row.service_key}`, { defaultValue: row.service_name });

  const services = allServices(health);
  const counts = STATUS_KEYS.map((key) => ({ key, count: services.filter((row) => statusKey(row) === key).length })).filter(
    ({ count }) => count > 0
  );
  const silent = monitorIsSilent(services);
  const attention = services.filter((row) => row.status !== 'healthy' && !isNotSetUp(row));
  const lastCheck = services.reduce<string | null>(
    (latest, row) => (row.observed_at && (!latest || Date.parse(row.observed_at) > Date.parse(latest)) ? row.observed_at : latest),
    null
  );

  const placeholder =
    failed && !health ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
        {t(`${S}.loadFailed`)}
        <button type="button" onClick={onRetry} className="font-semibold underline">
          {t('admin.portal.doctors.list.retry')}
        </button>
      </div>
    ) : !health ? (
      <p className="text-sm text-slate-500">{t('admin.portal.dashboard.activity.loading')}</p>
    ) : services.length === 0 ? (
      <p className="text-sm text-slate-500">{t(`${S}.noLiveChecks`)}</p>
    ) : null;

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <section aria-label={t(`${H}.title`)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t(`${H}.title`)}</h2>
          <button
            type="button"
            onClick={() => navigate('/admin/system-health')}
            className="text-sm font-semibold text-teal-700 hover:underline"
          >
            {t(`${H}.open`)}
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-500">{t(`${S}.subtitle`)}</p>
        {placeholder ?? (
          <>
            <ul className="flex flex-wrap gap-2">
              {counts.map(({ key, count }) => (
                <li key={key} className={`${PILL} ${STATUS_TONES[key]}`}>
                  {t(`${S}.status.${key}`)} {digits(count)}
                </li>
              ))}
            </ul>
            {silent ? (
              <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                {t(`${S}.monitorSilent`)}
              </p>
            ) : attention.length > 0 ? (
              <ul className="mt-3 divide-y divide-slate-100">
                {attention.map((row) => (
                  <li key={row.service_key} className="py-2 text-sm">
                    <span className="font-semibold text-slate-900">{name(row)}</span>{' '}
                    <span className="text-slate-600">
                      {row.reason_code
                        ? t(`${S}.reasons.${row.reason_code}`, { defaultValue: t(`${S}.status.${row.status}`) })
                        : t(`${S}.status.${row.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {lastCheck ? (
              <p className="mt-3 text-xs text-slate-400">
                {t(`${H}.lastCheck`, {
                  when: `${formatClinicDate(lastCheck, i18n.language)} · ${formatClinicTime(lastCheck, i18n.language)}`,
                })}
              </p>
            ) : null}
          </>
        )}
      </section>

      <section aria-label={t(`${P}.title`)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-1 font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t(`${P}.title`)}</h2>
        <p className="mb-3 text-xs text-slate-500">{t(`${P}.note`)}</p>
        {placeholder ? (
          // The message and its Try again are on the card beside this one.
          <p className="text-sm text-slate-500">{t(`${P}.waiting`)}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {PORTALS.map((portal) => {
              const { state, affected } = portalStatus(portal, services);
              return (
                <li key={portal} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-semibold text-slate-900">{t(`${P}.names.${portal}`)}</span>
                    {affected.length > 0 ? (
                      <span className="block text-xs text-slate-500">
                        {t(`${P}.affected.${state}`, {
                          services: affected.map(name).join(i18n.language.startsWith('ar') ? '، ' : ', '),
                        })}
                      </span>
                    ) : null}
                  </span>
                  <span className={`${PILL} ${PORTAL_TONES[state]}`}>{t(`${P}.state.${state}`)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
