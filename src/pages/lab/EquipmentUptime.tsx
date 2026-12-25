import { useTranslation } from 'react-i18next';
import { formatLabDayMonth } from './lab-format';
import { formatUptimePercent, isPartialPeriod, UPTIME_DAYS, type LabEquipmentUptime } from './equipment-uptime';

// QA-627 / B-L05: the instrument's uptime, worked out from its logged status changes.

const tone = (percent: number) =>
  percent >= 95 ? 'bg-emerald-50 text-emerald-800' : percent >= 80 ? 'bg-amber-50 text-amber-800' : 'bg-rose-50 text-rose-800';

export const EquipmentUptimeLine = ({
  uptime,
  state,
}: {
  uptime: LabEquipmentUptime | undefined;
  state: 'loading' | 'failed' | 'ready';
}) => {
  const { t, i18n } = useTranslation();
  const percent = uptime?.uptimePercent ?? null;
  const caption =
    state === 'failed'
      ? t('labUptime.failed')
      : state === 'loading'
        ? t('labUptime.loading')
        : !uptime
          ? t('labUptime.noLog')
          : isPartialPeriod(uptime)
            ? t('labUptime.since', { date: formatLabDayMonth(uptime.trackedSince, i18n.language) })
            : t('labUptime.lastDays', { count: UPTIME_DAYS });

  return (
    <div
      className={`mt-2 flex items-center justify-between rounded-lg p-2 text-sm ${percent == null ? 'bg-slate-50 text-slate-500' : tone(percent)}`}
      data-testid="equipment-uptime"
    >
      <span>
        <span className="block text-[10px] font-bold uppercase">{t('labUptime.label')}</span>
        <span className="block text-[11px]">{caption}</span>
      </span>
      <span className="font-bold" dir="ltr">
        {percent == null ? '—' : t('labUptime.percent', { percent: formatUptimePercent(percent, i18n.language) })}
      </span>
    </div>
  );
};
