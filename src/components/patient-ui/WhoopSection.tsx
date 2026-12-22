import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Info, Link2, Unlink } from 'lucide-react';
import { Skeleton } from '../Skeleton';
import { BottomSheet } from './BottomSheet';
import { BOX } from './SectionParts';
import { ui } from './ui';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { formatLocaleDecimal, formatLocaleDigits } from '../../lib/i18n-ui';
import {
  disconnectWhoop,
  getWhoopStatus,
  loadWhoopDays,
  startWhoopConnect,
  whoopConsentLanguage,
  whoopErrorCode,
  type WhoopDay,
  type WhoopErrorCode,
  type WhoopStatus,
} from '../../lib/whoop';

/**
 * QA-592 (B-M09): WHOOP on My Health, for patients only and only while the `whoop_integration` flag is on
 * (a patient who is already connected can still disconnect when it is off). Numbers are read live from
 * WHOOP each time and shown as WHOOP reports them, with no "good / bad" reading (WHOOP API terms 3.1:
 * no medical advice). Nothing from WHOOP is stored, shown to doctors or given to Ask CeenAI.
 */

type DaysState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; days: WhoopDay[] }
  | { kind: 'error'; code: WhoopErrorCode };

const RETURN_PATH = '/patient/records';

export const WhoopSection = ({ assign }: { assign?: (url: string) => void }) => {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const [status, setStatus] = useState<WhoopStatus | null>(null);
  const [daysState, setDaysState] = useState<DaysState>({ kind: 'idle' });
  const [consentOpen, setConsentOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<WhoopErrorCode | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await getWhoopStatus();
      if (mounted.current) setStatus(next);
    } catch (error) {
      // Status unknown: keep WHOOP hidden rather than show a box that may not apply.
      console.error('WHOOP status could not be loaded', error);
    }
  }, []);

  const loadDays = useCallback(async () => {
    setDaysState({ kind: 'loading' });
    try {
      const days = await loadWhoopDays();
      if (mounted.current) setDaysState({ kind: 'ready', days });
    } catch (error) {
      console.error('WHOOP data could not be loaded', error);
      const code = whoopErrorCode(error);
      if (!mounted.current) return;
      setDaysState({ kind: 'error', code });
      if (code === 'not_connected' || code === 'not_available') void refreshStatus();
    }
  }, [refreshStatus]);

  useEffect(() => {
    void refreshStatus();
    // In the phone app WHOOP opens in the in-app browser; when the patient comes back, check again.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refreshStatus]);

  const showData = status?.enabled === true && status.connected;
  useEffect(() => {
    if (showData) void loadDays();
    else setDaysState({ kind: 'idle' });
  }, [showData, loadDays]);

  if (!status || (!status.enabled && !status.connected)) return null;

  const openConsent = () => {
    setAgreed(false);
    setStartError(null);
    setConsentOpen(true);
  };

  const handleStart = async () => {
    if (!agreed) return;
    setStarting(true);
    setStartError(null);
    try {
      await startWhoopConnect(RETURN_PATH, whoopConsentLanguage(language), assign);
    } catch (error) {
      console.error('WHOOP connect could not start', error);
      setStartError(whoopErrorCode(error));
      setStarting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setDisconnectError(false);
    try {
      await disconnectWhoop();
      setConfirmDisconnect(false);
      await refreshStatus();
    } catch (error) {
      console.error('WHOOP disconnect failed', error);
      setDisconnectError(true);
    } finally {
      if (mounted.current) setDisconnecting(false);
    }
  };

  const percent = (value: number | null) =>
    value === null ? null : t('patient.whoop.percent', { value: formatLocaleDigits(Math.round(value), language) });

  const duration = (ms: number | null) => {
    if (ms === null) return null;
    const totalMinutes = Math.round(ms / 60000);
    return t('patient.whoop.duration', {
      hours: formatLocaleDigits(Math.floor(totalMinutes / 60), language),
      minutes: formatLocaleDigits(totalMinutes % 60, language),
    });
  };

  const dayLabel = (day: WhoopDay) => formatClinicDate(day.sleep?.end ?? day.start, language);

  const notScored = (state: WhoopDay['scoreState'] | undefined) =>
    state === 'PENDING_SCORE' ? t('patient.whoop.pending') : t('patient.whoop.noScore');

  const latest = daysState.kind === 'ready' ? daysState.days[0] : undefined;

  const tiles = latest
    ? [
        {
          key: 'recovery',
          label: t('patient.whoop.recovery'),
          value: percent(latest.recovery?.recoveryScore ?? null),
          empty: notScored(latest.recovery?.scoreState),
          note: latest.recovery?.calibrating ? t('patient.whoop.calibrating') : null,
        },
        {
          key: 'sleep',
          label: t('patient.whoop.sleep'),
          value: duration(latest.sleep?.asleepMs ?? null),
          empty: notScored(latest.sleep?.scoreState),
          note:
            latest.sleep?.performancePercent != null
              ? t('patient.whoop.sleepPerformance', { value: percent(latest.sleep.performancePercent) })
              : null,
        },
        {
          key: 'strain',
          label: t('patient.whoop.strain'),
          value: latest.strain === null ? null : formatLocaleDecimal(latest.strain, language, 1),
          empty: notScored(latest.scoreState),
          note: null,
        },
        {
          key: 'rhr',
          label: t('patient.whoop.restingHeartRate'),
          value:
            latest.recovery?.restingHeartRate == null
              ? null
              : t('patient.whoop.bpm', { value: formatLocaleDigits(Math.round(latest.recovery.restingHeartRate), language) }),
          empty: notScored(latest.recovery?.scoreState),
          note: null,
        },
        {
          key: 'hrv',
          label: t('patient.whoop.hrv'),
          value:
            latest.recovery?.hrvMs == null
              ? null
              : t('patient.whoop.ms', { value: formatLocaleDigits(Math.round(latest.recovery.hrvMs), language) }),
          empty: notScored(latest.recovery?.scoreState),
          note: null,
        },
      ]
    : [];

  return (
    <section data-testid="whoop-section" aria-labelledby="whoop-title" className={`${BOX} p-4 md:p-5`}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-[#EAF5FB] text-[#0A6A96]">
          <Activity className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="whoop-title" className={ui.sectionTitle}>
            {t('patient.whoop.title')}
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">{t('patient.whoop.subtitle')}</p>
        </div>
      </div>

      {!status.connected ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-700">{t('patient.whoop.connectIntro')}</p>
          <button type="button" onClick={openConsent} className={ui.btnPrimary}>
            <Link2 aria-hidden="true" className="h-4 w-4" />
            {t('patient.whoop.connect')}
          </button>
        </div>
      ) : !status.enabled ? (
        <p className="mt-4 text-sm text-slate-700">{t('patient.whoop.switchedOff')}</p>
      ) : daysState.kind === 'loading' || daysState.kind === 'idle' ? (
        <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-5" aria-label={t('patient.whoop.loading')}>
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-[76px] rounded-[14px]" />
          ))}
        </div>
      ) : daysState.kind === 'error' ? (
        <div role="alert" className="mt-4 space-y-3 rounded-[14px] bg-slate-50 p-3.5">
          <p className="text-sm text-slate-700">
            {daysState.code === 'reconnect_needed' ? t('patient.whoop.errors.reconnect_needed') : t('patient.whoop.loadError')}
          </p>
          {daysState.code === 'reconnect_needed' ? (
            <button type="button" onClick={openConsent} className={ui.btnSmallPrimary}>
              {t('patient.whoop.connectAgain')}
            </button>
          ) : (
            <button type="button" onClick={() => void loadDays()} className={ui.btnSmallSecondary}>
              {t('patient.whoop.tryAgain')}
            </button>
          )}
        </div>
      ) : daysState.days.length === 0 ? (
        <p className="mt-4 text-sm text-slate-700">{t('patient.whoop.noData')}</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div>
            <p className="text-[13px] font-bold text-slate-500">
              {t('patient.whoop.latestFor', { date: latest ? dayLabel(latest) : '' })}
            </p>
            <dl className="mt-2 grid grid-cols-2 gap-2.5 md:grid-cols-5">
              {tiles.map((tile) => (
                <div key={tile.key} data-testid={`whoop-tile-${tile.key}`} className="rounded-[14px] bg-slate-50 p-3">
                  <dt className="text-[13px] font-semibold text-slate-500">{tile.label}</dt>
                  <dd className="mt-1 text-lg font-bold text-slate-900">
                    {tile.value ?? <span className="text-sm font-semibold text-slate-500">{tile.empty}</span>}
                  </dd>
                  {tile.note ? <dd className="mt-0.5 text-[13px] text-slate-500">{tile.note}</dd> : null}
                </div>
              ))}
            </dl>
          </div>

          <div>
            <h3 className="text-[13px] font-bold text-slate-500">{t('patient.whoop.lastDays')}</h3>
            <ul className="mt-2 divide-y divide-slate-100" data-testid="whoop-days">
              {daysState.days.map((day) => (
                <li key={day.cycleId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
                  <span className="font-semibold text-slate-900">{dayLabel(day)}</span>
                  <span className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600">
                    <span>
                      {t('patient.whoop.recovery')}: {percent(day.recovery?.recoveryScore ?? null) ?? '—'}
                    </span>
                    <span>
                      {t('patient.whoop.sleep')}: {duration(day.sleep?.asleepMs ?? null) ?? '—'}
                    </span>
                    <span>
                      {t('patient.whoop.strain')}: {day.strain === null ? '—' : formatLocaleDecimal(day.strain, language, 1)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {status.connected ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <p className="flex min-w-0 flex-1 items-start gap-1.5 text-[13px] leading-snug text-slate-500">
            <Info aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>{t('patient.whoop.footer')}</span>
          </p>
          <button type="button" onClick={() => setConfirmDisconnect(true)} className={ui.btnSmallDanger}>
            <Unlink aria-hidden="true" className="h-4 w-4" />
            {t('patient.whoop.disconnect')}
          </button>
        </div>
      ) : null}

      {consentOpen ? (
        <BottomSheet
          size="lg"
          title={t('patient.whoop.consent.title')}
          onClose={() => setConsentOpen(false)}
          closeLabel={t('patient.whoop.close')}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1">
              <button type="button" onClick={() => setConsentOpen(false)} className={ui.btnSecondary}>
                {t('patient.whoop.cancel')}
              </button>
              <button type="button" onClick={() => void handleStart()} disabled={!agreed || starting} className={ui.btnPrimary}>
                {starting ? t('patient.whoop.opening') : t('patient.whoop.consent.continue')}
              </button>
            </div>
          }
        >
          <div className="space-y-3 pb-3 text-sm text-slate-700">
            {/* Parnia's approved EN / AR text (22 Dec 2026). Changing it needs a new WHOOP_CONSENT_VERSION. */}
            <p>{t('patient.whoop.consent.intro')}</p>
            <ul className="list-disc space-y-1.5 ps-5">
              <li>{t('patient.whoop.consent.what')}</li>
              <li>{t('patient.whoop.consent.who')}</li>
              <li>{t('patient.whoop.consent.storage')}</li>
              <li>{t('patient.whoop.consent.stop')}</li>
            </ul>
            <label className="flex items-start gap-2.5 rounded-[14px] bg-slate-50 p-3">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(event) => setAgreed(event.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#0A6A96]"
              />
              <span className="font-semibold text-slate-900">{t('patient.whoop.consent.agree')}</span>
            </label>
            {startError ? (
              <p role="alert" className="text-sm font-semibold text-[#B42318]">
                {startError === 'not_available' || startError === 'not_configured'
                  ? t('patient.whoop.errors.not_available')
                  : t('patient.whoop.startError')}
              </p>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}

      {confirmDisconnect ? (
        <BottomSheet
          title={t('patient.whoop.disconnectTitle')}
          onClose={() => setConfirmDisconnect(false)}
          closeLabel={t('patient.whoop.close')}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1">
              <button type="button" onClick={() => setConfirmDisconnect(false)} className={ui.btnSecondary}>
                {t('patient.whoop.keepConnected')}
              </button>
              <button type="button" onClick={() => void handleDisconnect()} disabled={disconnecting} className={ui.btnDangerSolid}>
                {disconnecting ? t('patient.whoop.disconnecting') : t('patient.whoop.disconnect')}
              </button>
            </div>
          }
        >
          <div className="space-y-3 pb-3 text-sm text-slate-700">
            <p>{t('patient.whoop.disconnectBody')}</p>
            {disconnectError ? (
              <p role="alert" className="font-semibold text-[#B42318]">
                {t('patient.whoop.disconnectError')}
              </p>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </section>
  );
};
