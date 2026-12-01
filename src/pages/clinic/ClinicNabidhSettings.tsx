import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, KeyRound, RotateCcw, Save, Send } from 'lucide-react';
import {
  nabidhSetupState,
  retryClinicNabidhSubmission,
  saveClinicNabidhCredentials,
  saveClinicNabidhSettings,
  useClinicNabidh,
  DEFAULT_UNSENT_AFTER_HOURS,
  NABIDH_STATUSES,
} from '../../hooks/use-clinic-nabidh';
import {
  nabidhSubmissionLabel,
  parseUnsentHours,
  validateNabidhCredentials,
  validateNabidhSetup,
  type NabidhCredentialsErrors,
  type NabidhFieldError,
} from '../../lib/clinic-nabidh';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import type { ClinicNabidhSettings, NabidhSetupState, NabidhSubmissionStatus } from '../../types/nabidh';

type Feedback = { type: 'success' | 'error'; message: string } | null;

const STATE_STYLES: Record<NabidhSetupState, string> = {
  not_set_up: 'border-slate-200 bg-slate-50 text-slate-700',
  off: 'border-slate-200 bg-slate-50 text-slate-700',
  credentials_missing: 'border-amber-200 bg-amber-50 text-amber-800',
  enabled: 'border-teal-200 bg-teal-50 text-teal-800',
};

const STATUS_STYLES: Record<NabidhSubmissionStatus, string> = {
  queued: 'bg-slate-100 text-slate-700',
  blocked: 'bg-amber-100 text-amber-800',
  sent: 'bg-blue-100 text-blue-800',
  accepted: 'bg-emerald-100 text-emerald-800',
  failed: 'bg-red-100 text-red-700',
};

function NabidhFeedback({ feedback, testId }: { feedback: Feedback; testId: string }) {
  if (!feedback) return null;
  return (
    <p
      role={feedback.type === 'error' ? 'alert' : 'status'}
      data-testid={testId}
      className={`text-sm ${feedback.type === 'success' ? 'text-emerald-700' : 'text-red-700'}`}
    >
      {feedback.message}
    </p>
  );
}

const DEFAULT_SETTINGS: ClinicNabidhSettings = {
  enabled: false,
  facilityCode: null,
  alertFailed: true,
  alertBlocked: true,
  alertUnsent: true,
  unsentAfterHours: DEFAULT_UNSENT_AFTER_HOURS,
  alertExpiry: true,
};

/** QA-231: per-clinic NABIDH setup, credentials, alerts and real queue status. */
export function ClinicNabidhSettings() {
  const { t, i18n } = useTranslation();
  const { data, loading, error, refetch } = useClinicNabidh();
  const [enabled, setEnabled] = useState(false);
  const [facilityCode, setFacilityCode] = useState('');
  const [setupError, setSetupError] = useState<NabidhFieldError | null>(null);
  const [setupFeedback, setSetupFeedback] = useState<Feedback>(null);
  const [savingSetup, setSavingSetup] = useState(false);
  const [alertFailed, setAlertFailed] = useState(true);
  const [alertBlocked, setAlertBlocked] = useState(true);
  const [alertUnsent, setAlertUnsent] = useState(true);
  const [alertExpiry, setAlertExpiry] = useState(true);
  const [unsentHours, setUnsentHours] = useState(String(DEFAULT_UNSENT_AFTER_HOURS));
  const [hoursError, setHoursError] = useState<NabidhFieldError | null>(null);
  const [alertsFeedback, setAlertsFeedback] = useState<Feedback>(null);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [credentialsExpiry, setCredentialsExpiry] = useState('');
  const [credentialsErrors, setCredentialsErrors] = useState<NabidhCredentialsErrors>({});
  const [credentialsFeedback, setCredentialsFeedback] = useState<Feedback>(null);
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [queueFeedback, setQueueFeedback] = useState<Feedback>(null);

  const saved = data?.settings ?? DEFAULT_SETTINGS;

  useEffect(() => {
    if (!data) return;
    const settings = data.settings ?? DEFAULT_SETTINGS;
    setEnabled(settings.enabled);
    setFacilityCode(settings.facilityCode ?? '');
    setAlertFailed(settings.alertFailed);
    setAlertBlocked(settings.alertBlocked);
    setAlertUnsent(settings.alertUnsent);
    setAlertExpiry(settings.alertExpiry);
    setUnsentHours(String(settings.unsentAfterHours));
  }, [data]);

  if (loading && !data) {
    return (
      <div data-testid="nabidh-loading" className="xl:col-span-2 bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4 animate-pulse">
        <div className="h-6 bg-slate-100 rounded w-48" />
        <div className="h-12 bg-slate-100 rounded-xl" />
        <div className="h-32 bg-slate-100 rounded-xl" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div role="alert" data-testid="nabidh-error" className="xl:col-span-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        {t('clinic.settingsPage.nabidh.errors.loadFailed')}
        <button type="button" onClick={() => refetch()} className="ms-2 font-semibold underline">{t('clinic.actions.retry')}</button>
      </div>
    );
  }

  const state = nabidhSetupState(data);
  const canEdit = data.isAdmin;
  const formatDate = (value: string) => formatClinicDate(value, i18n.language);

  const saveSettings = async (next: ClinicNabidhSettings): Promise<string | null> => {
    try {
      await saveClinicNabidhSettings(next);
      return null;
    } catch (err) {
      console.warn('[ClinicNabidhSettings] save failed', err);
      return (err as { code?: string } | null)?.code === '42501'
        ? t('clinic.settingsPage.nabidh.readOnly')
        : t('clinic.settingsPage.nabidh.errors.saveFailed');
    }
  };

  const handleSaveSetup = async () => {
    if (savingSetup) return;
    setSetupFeedback(null);
    const problem = validateNabidhSetup(enabled, facilityCode);
    setSetupError(problem);
    if (problem) return;
    setSavingSetup(true);
    const failure = await saveSettings({ ...saved, enabled, facilityCode: facilityCode.trim() || null });
    setSavingSetup(false);
    setSetupFeedback(failure ? { type: 'error', message: failure } : { type: 'success', message: t('clinic.settingsPage.nabidh.savedSetup') });
    if (!failure) refetch();
  };

  const handleSaveAlerts = async () => {
    if (savingAlerts) return;
    setAlertsFeedback(null);
    const hours = parseUnsentHours(unsentHours);
    setHoursError(hours.ok ? null : hours.error);
    if (!hours.ok) return;
    setSavingAlerts(true);
    const failure = await saveSettings({ ...saved, alertFailed, alertBlocked, alertUnsent, alertExpiry, unsentAfterHours: hours.value });
    setSavingAlerts(false);
    setAlertsFeedback(failure ? { type: 'error', message: failure } : { type: 'success', message: t('clinic.settingsPage.nabidh.savedAlerts') });
    if (!failure) refetch();
  };

  const handleSaveCredentials = async () => {
    if (savingCredentials) return;
    setCredentialsFeedback(null);
    const input = { clientId, clientSecret, expiry: credentialsExpiry };
    const problems = validateNabidhCredentials(input, clinicTodayKey());
    setCredentialsErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setSavingCredentials(true);
    try {
      await saveClinicNabidhCredentials(input);
      setClientId('');
      setClientSecret('');
      setCredentialsExpiry('');
      setCredentialsFeedback({ type: 'success', message: t('clinic.settingsPage.nabidh.savedCredentials') });
      refetch();
    } catch (err) {
      console.warn('[ClinicNabidhSettings] credentials failed', err);
      setCredentialsFeedback({ type: 'error', message: t('clinic.settingsPage.nabidh.errors.credentialsFailed') });
    } finally {
      setSavingCredentials(false);
    }
  };

  const handleRetry = async (id: string) => {
    if (retryingId) return;
    setQueueFeedback(null);
    setRetryingId(id);
    try {
      await retryClinicNabidhSubmission(id);
      setQueueFeedback({ type: 'success', message: t('clinic.settingsPage.nabidh.retryQueued') });
      refetch();
    } catch (err) {
      console.warn('[ClinicNabidhSettings] retry failed', err);
      setQueueFeedback({ type: 'error', message: t('clinic.settingsPage.nabidh.errors.retryFailed') });
    } finally {
      setRetryingId(null);
    }
  };

  const fieldError = (problem: NabidhFieldError | null | undefined, id: string) =>
    problem ? <p id={id} className="mt-1 text-xs text-red-600">{t(`clinic.settingsPage.nabidh.errors.${problem}`)}</p> : null;

  const inputClass =
    'w-full h-10 px-3 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:bg-slate-50 disabled:text-slate-500';
  const buttonClass =
    'flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-60';
  const alertToggles = [
    { id: 'nabidh-alert-failed', label: t('clinic.settingsPage.nabidh.alertFailed'), checked: alertFailed, set: setAlertFailed },
    { id: 'nabidh-alert-blocked', label: t('clinic.settingsPage.nabidh.alertBlocked'), checked: alertBlocked, set: setAlertBlocked },
    { id: 'nabidh-alert-unsent', label: t('clinic.settingsPage.nabidh.alertUnsent'), checked: alertUnsent, set: setAlertUnsent },
    { id: 'nabidh-alert-expiry', label: t('clinic.settingsPage.nabidh.alertExpiry'), checked: alertExpiry, set: setAlertExpiry },
  ];
  const statusLabels: Record<NabidhSubmissionStatus, string> = {
    queued: t('clinic.settingsPage.nabidh.status.queued'),
    blocked: t('clinic.settingsPage.nabidh.status.blocked'),
    sent: t('clinic.settingsPage.nabidh.status.sent'),
    accepted: t('clinic.settingsPage.nabidh.status.accepted'),
    failed: t('clinic.settingsPage.nabidh.status.failed'),
  };

  return (
    <section
      data-testid="settings-nabidh"
      aria-labelledby="nabidh-title"
      className="xl:col-span-2 bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-6"
    >
      <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
        <div aria-hidden="true" className="w-9 h-9 bg-teal-50 rounded-xl flex items-center justify-center"><Send size={18} className="text-teal-600" aria-hidden="true" /></div>
        <div>
          <h3 id="nabidh-title" className="font-bold text-slate-800">{t('clinic.settingsPage.nabidh.title')}</h3>
          <p className="text-xs text-slate-500">{t('clinic.settingsPage.nabidh.intro')}</p>
        </div>
      </div>

      <p data-testid="nabidh-status" data-state={state} className={`rounded-xl border px-4 py-3 text-sm ${STATE_STYLES[state]}`}>
        {t(`clinic.settingsPage.nabidh.state.${state}`)}
      </p>

      {!canEdit ? (
        <p data-testid="nabidh-read-only" className="text-sm text-slate-500">{t('clinic.settingsPage.nabidh.readOnly')}</p>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Setup */}
        <div className="space-y-4">
          <h4 className="text-sm font-semibold text-slate-700">{t('clinic.settingsPage.nabidh.setupTitle')}</h4>
          <label htmlFor="nabidh-enabled" className="flex items-center gap-3 text-sm text-slate-700">
            <input
              id="nabidh-enabled"
              type="checkbox"
              checked={enabled}
              disabled={!canEdit}
              onChange={e => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            {t('clinic.settingsPage.nabidh.enable')}
          </label>
          <div>
            <label htmlFor="nabidh-facility-code" className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.settingsPage.nabidh.facilityCode')}</label>
            <input
              id="nabidh-facility-code"
              type="text"
              dir="ltr"
              value={facilityCode}
              disabled={!canEdit}
              onChange={e => setFacilityCode(e.target.value)}
              aria-invalid={setupError ? true : undefined}
              aria-describedby={setupError ? 'nabidh-facility-code-error' : undefined}
              className={inputClass}
            />
            {fieldError(setupError, 'nabidh-facility-code-error')}
          </div>
          <div>
            <div className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.settingsPage.nabidh.facilityLicence')}</div>
            <p data-testid="nabidh-facility-licence" className="text-sm text-slate-700">
              {data.facilityLicenseNumber ? (
                <>
                  <span dir="ltr">{data.facilityLicenseNumber}</span>
                  {data.facilityLicenseExpiry ? (
                    <span className="ms-2 text-xs text-slate-500">{t('clinic.settingsPage.nabidh.licenceExpires', { date: formatDate(data.facilityLicenseExpiry) })}</span>
                  ) : null}
                </>
              ) : (
                t('clinic.settingsPage.nabidh.noLicence')
              )}
            </p>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void handleSaveSetup()} disabled={savingSetup} className={buttonClass}>
                <Save size={15} aria-hidden="true" /> {savingSetup ? t('clinic.settingsPage.saving') : t('clinic.settingsPage.nabidh.saveSetup')}
              </button>
              <NabidhFeedback feedback={setupFeedback} testId="nabidh-setup-feedback" />
            </div>
          ) : null}
        </div>

        {/* Credentials */}
        <div className="space-y-4">
          <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-700"><KeyRound size={15} aria-hidden="true" /> {t('clinic.settingsPage.nabidh.credentialsTitle')}</h4>
          <p data-testid="nabidh-credentials-status" className="text-sm text-slate-700">
            {data.hasCredentials && data.credentialsExpiry
              ? t('clinic.settingsPage.nabidh.credentialsSaved', { date: formatDate(data.credentialsExpiry) })
              : t('clinic.settingsPage.nabidh.credentialsNone')}
          </p>
          {canEdit ? (
            <>
              <p className="text-xs text-slate-500">{t('clinic.settingsPage.nabidh.credentialsHint')}</p>
              {[
                { id: 'nabidh-client-id', field: 'clientId' as const, label: t('clinic.settingsPage.nabidh.clientId'), value: clientId, set: setClientId, type: 'text' },
                { id: 'nabidh-client-secret', field: 'clientSecret' as const, label: t('clinic.settingsPage.nabidh.clientSecret'), value: clientSecret, set: setClientSecret, type: 'password' },
                { id: 'nabidh-credentials-expiry', field: 'expiry' as const, label: t('clinic.settingsPage.nabidh.credentialsExpiry'), value: credentialsExpiry, set: setCredentialsExpiry, type: 'date' },
              ].map(f => (
                <div key={f.id}>
                  <label htmlFor={f.id} className="block text-xs font-semibold text-slate-600 mb-1">{f.label}</label>
                  <input
                    id={f.id}
                    type={f.type}
                    dir="ltr"
                    autoComplete="off"
                    value={f.value}
                    onChange={e => f.set(e.target.value)}
                    aria-invalid={credentialsErrors[f.field] ? true : undefined}
                    aria-describedby={credentialsErrors[f.field] ? `${f.id}-error` : undefined}
                    className={inputClass}
                  />
                  {fieldError(credentialsErrors[f.field], `${f.id}-error`)}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => void handleSaveCredentials()} disabled={savingCredentials} className={buttonClass}>
                  <Save size={15} aria-hidden="true" /> {savingCredentials ? t('clinic.settingsPage.saving') : t('clinic.settingsPage.nabidh.saveCredentials')}
                </button>
                <NabidhFeedback feedback={credentialsFeedback} testId="nabidh-credentials-feedback" />
              </div>
            </>
          ) : null}
        </div>

        {/* Alerts */}
        <div className="space-y-4">
          <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-700"><Bell size={15} aria-hidden="true" /> {t('clinic.settingsPage.nabidh.alertsTitle')}</h4>
          <p className="text-xs text-slate-500">{t('clinic.settingsPage.nabidh.alertsHint')}</p>
          {alertToggles.map(toggle => (
            <label key={toggle.id} htmlFor={toggle.id} className="flex items-center gap-3 text-sm text-slate-700">
              <input
                id={toggle.id}
                type="checkbox"
                checked={toggle.checked}
                disabled={!canEdit}
                onChange={e => toggle.set(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              {toggle.label}
            </label>
          ))}
          <div>
            <label htmlFor="nabidh-unsent-hours" className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.settingsPage.nabidh.unsentHours')}</label>
            <input
              id="nabidh-unsent-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={720}
              dir="ltr"
              value={unsentHours}
              disabled={!canEdit}
              onChange={e => setUnsentHours(e.target.value)}
              aria-invalid={hoursError ? true : undefined}
              aria-describedby={hoursError ? 'nabidh-unsent-hours-error' : undefined}
              className={inputClass}
            />
            {fieldError(hoursError, 'nabidh-unsent-hours-error')}
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void handleSaveAlerts()} disabled={savingAlerts} className={buttonClass}>
                <Save size={15} aria-hidden="true" /> {savingAlerts ? t('clinic.settingsPage.saving') : t('clinic.settingsPage.nabidh.saveAlerts')}
              </button>
              <NabidhFeedback feedback={alertsFeedback} testId="nabidh-alerts-feedback" />
            </div>
          ) : null}
        </div>
      </div>

      {/* Queue */}
      <div className="space-y-4 border-t border-slate-100 pt-4">
        <h4 className="text-sm font-semibold text-slate-700">{t('clinic.settingsPage.nabidh.queueTitle')}</h4>
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {NABIDH_STATUSES.map(status => (
            <div key={status} data-testid={`nabidh-count-${status}`} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
              <dt className="text-xs text-slate-500">{statusLabels[status]}</dt>
              <dd className="text-lg font-bold text-slate-800">{data.counts[status].toLocaleString(i18n.language)}</dd>
            </div>
          ))}
        </dl>
        <NabidhFeedback feedback={queueFeedback} testId="nabidh-queue-feedback" />
        <h5 className="text-xs font-semibold text-slate-600">{t('clinic.settingsPage.nabidh.recentTitle')}</h5>
        {data.recent.length === 0 ? (
          <p data-testid="nabidh-empty" className="text-sm text-slate-500">{t('clinic.settingsPage.nabidh.noSubmissions')}</p>
        ) : (
          <ul data-testid="nabidh-recent" className="divide-y divide-slate-100">
            {data.recent.map(row => {
              const label = nabidhSubmissionLabel(row);
              return (
                <li key={row.id} data-testid="nabidh-row" className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800">{row.patientName || '—'}</p>
                    <p className="text-xs text-slate-500">{t('clinic.settingsPage.nabidh.closedOn', { date: formatDate(row.encounterClosedAt) })}</p>
                    {row.lastError && row.status !== 'accepted' ? (
                      <p className="mt-1 text-xs text-slate-500">
                        {t('clinic.settingsPage.nabidh.lastError')} <span dir="ltr">{row.lastError}</span>
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[row.status]}`}>
                      {t(`clinic.settingsPage.nabidh.row.${label.key}`, label.values)}
                    </span>
                    {row.status === 'failed' && data.canManage ? (
                      <button
                        type="button"
                        onClick={() => void handleRetry(row.id)}
                        disabled={retryingId !== null}
                        aria-label={t('clinic.settingsPage.nabidh.retryFor', { name: row.patientName })}
                        className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        {retryingId === row.id ? t('clinic.settingsPage.nabidh.retrying') : t('clinic.settingsPage.nabidh.retry')}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
