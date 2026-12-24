import { useTranslation } from 'react-i18next';
import type { DoctorCriticalAlert } from '../../hooks/use-doctor-lab-orders';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';

const K = 'doctor.labOrders.criticalAck';

/**
 * QA-618 (Q5, B-D06): acknowledging a critical result is its own recorded step (opening the result
 * is not acknowledging it). The minutes are the doctor's target, not a rule.
 */
export const CriticalAcknowledge = ({
  alert,
  busy,
  onAcknowledge,
}: {
  alert: DoctorCriticalAlert | undefined;
  busy: boolean;
  onAcknowledge: () => void;
}) => {
  const { t, i18n } = useTranslation('common');
  if (!alert) return null;
  if (alert.acknowledgedAt) {
    return (
      <p data-testid="critical-acknowledged" className="mt-2 text-xs font-semibold text-emerald-700">
        {t(`${K}.acknowledgedAt`, {
          date: formatClinicDate(alert.acknowledgedAt, i18n.language),
          time: formatClinicTime(alert.acknowledgedAt, i18n.language),
        })}
      </p>
    );
  }
  return (
    <div data-testid="critical-ack-pending" className="mt-2 space-y-1">
      <p className="text-xs text-red-800">{t(`${K}.target`)}</p>
      {alert.escalatedAt ? (
        <p data-testid="critical-escalated" className="text-xs font-semibold text-red-700">
          {t(`${K}.escalated`)}
        </p>
      ) : null}
      <button
        type="button"
        data-testid="critical-acknowledge"
        onClick={onAcknowledge}
        disabled={busy}
        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? t(`${K}.saving`) : t(`${K}.button`)}
      </button>
    </div>
  );
};
