import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Send } from 'lucide-react';
import { fetchClinicNabidhStatusCard, NABIDH_STATUSES } from '../../hooks/use-clinic-nabidh';
import { useQuery } from '../../hooks/use-query';
import { nabidhExpiryNotice } from '../../lib/clinic-nabidh';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import type { ClinicNabidhStatusCard as StatusCard, NabidhSetupState, NabidhSubmissionStatus } from '../../types/nabidh';

const STATE_PILL: Record<NabidhSetupState, string> = {
  not_set_up: 'border-slate-200 bg-slate-50 text-slate-600',
  off: 'border-slate-200 bg-slate-50 text-slate-600',
  credentials_missing: 'border-amber-200 bg-amber-50 text-amber-800',
  enabled: 'border-teal-200 bg-teal-50 text-teal-800',
};

const COUNT_STYLE: Record<NabidhSubmissionStatus, string> = {
  queued: 'text-slate-700',
  blocked: 'text-amber-700',
  sent: 'text-blue-700',
  accepted: 'text-emerald-700',
  failed: 'text-red-600',
};

/** Order on the card: the journey of a visit, then the problems. */
const COUNT_ORDER: NabidhSubmissionStatus[] = ['queued', 'sent', 'accepted', 'failed', 'blocked'];

/**
 * QA-600 (B-C03): the real NABIDH status on the clinic dashboard (QA-236 removed the false
 * "NABIDH Sync Active"). It says "Not set up" when the clinic has not set NABIDH up, shows the
 * last 7 days of submissions by status, failed / blocked visits that need attention, and a DHA
 * licence or NABIDH credentials expiry within 30 days. Details and fixes are in Settings.
 */
export function ClinicNabidhStatusCard() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useQuery<StatusCard>(fetchClinicNabidhStatusCard, []);
  const N = 'clinic.dashboardPage.nabidh';

  const body = () => {
    if (loading && !data) {
      return (
        <div data-testid="dashboard-nabidh-loading" className="space-y-2 animate-pulse" aria-hidden="true">
          <div className="h-4 bg-slate-100 rounded w-3/4" />
          <div className="h-10 bg-slate-100 rounded-xl" />
        </div>
      );
    }
    if (error || !data) {
      return (
        <p role="alert" className="text-sm text-red-700">
          {t('clinic.settingsPage.nabidh.errors.loadFailed')}
          <button type="button" onClick={() => refetch()} className="ms-2 font-semibold underline">{t('clinic.actions.retry')}</button>
        </p>
      );
    }

    const today = clinicTodayKey();
    const setUp = data.state !== 'not_set_up';
    const sevenDayTotal = NABIDH_STATUSES.reduce((sum, status) => sum + data.last7Days[status], 0);
    const expiryLines = setUp
      ? [
          { kind: 'licence', notice: nabidhExpiryNotice(data.facilityLicenseExpiry, today), date: data.facilityLicenseExpiry },
          { kind: 'credentials', notice: nabidhExpiryNotice(data.credentialsExpiry, today), date: data.credentialsExpiry },
        ].filter((line) => line.notice !== null)
      : [];

    return (
      <div className="space-y-3">
        {data.state !== 'enabled' ? (
          <p data-testid="dashboard-nabidh-state-text" className="text-xs text-slate-500">{t(`clinic.settingsPage.nabidh.state.${data.state}`)}</p>
        ) : null}

        {setUp || sevenDayTotal > 0 ? (
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-2">{t(`${N}.last7Days`)}</p>
            <dl className="grid grid-cols-5 gap-1 text-center">
              {COUNT_ORDER.map((status) => (
                <div key={status} data-testid={`dashboard-nabidh-count-${status}`} className="flex flex-col-reverse rounded-lg bg-slate-50 px-1 py-2">
                  <dt className="text-[11px] text-slate-500">{t(`clinic.settingsPage.nabidh.status.${status}`)}</dt>
                  <dd className={`text-lg font-bold ${COUNT_STYLE[status]}`} style={{ fontFamily: 'DM Mono, monospace' }}>
                    {formatLocaleDigits(data.last7Days[status], lang)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        {data.needsAttention > 0 ? (
          <p data-testid="dashboard-nabidh-attention" className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
            {t(`${N}.needsAttention`, { count: data.needsAttention })}
          </p>
        ) : null}

        {expiryLines.map((line) => (
          <p
            key={line.kind}
            data-testid={`dashboard-nabidh-expiry-${line.kind}`}
            className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-medium ${
              line.notice === 'expired' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'
            }`}
          >
            <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
            {t(`${N}.${line.kind}${line.notice === 'expired' ? 'Expired' : 'ExpiresSoon'}`, {
              date: formatClinicDate(line.date as string, lang),
            })}
          </p>
        ))}

        <button
          type="button"
          onClick={() => navigate('/clinic/settings')}
          className="text-xs font-semibold text-teal-700 underline"
        >
          {setUp ? t(`${N}.open`) : t(`${N}.setUp`)}
        </button>
      </div>
    );
  };

  return (
    <section data-testid="dashboard-nabidh" aria-labelledby="dashboard-nabidh-title" className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 id="dashboard-nabidh-title" className="flex items-center gap-2 font-bold text-slate-800" style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
          <Send size={16} className="text-teal-600" aria-hidden="true" />
          {t(`${N}.title`)}
        </h3>
        {data && !error ? (
          <span data-testid="dashboard-nabidh-state" data-state={data.state} className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATE_PILL[data.state]}`}>
            {t(`${N}.state.${data.state}`)}
          </span>
        ) : null}
      </div>
      {body()}
    </section>
  );
}
