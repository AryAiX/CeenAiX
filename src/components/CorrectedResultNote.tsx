import { useTranslation } from 'react-i18next';
import { formatClinicDate, formatClinicTime } from '../lib/clinic-booking-time';

/**
 * QA-619 (Q9, B-L03): a released result the lab corrected shows that it was corrected, when, and
 * why (the lab keeps the original and every version).
 */
export const CorrectedResultNote = ({
  correctedAt,
  reason,
  className = '',
}: {
  correctedAt: string | null | undefined;
  reason: string | null | undefined;
  className?: string;
}) => {
  const { t, i18n } = useTranslation('common');
  if (!correctedAt || !Number.isFinite(Date.parse(correctedAt))) return null;
  return (
    <span data-testid="corrected-result" className={`block text-[13px] text-amber-800 ${className}`}>
      <span className="me-1 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
        {t('labCorrection.badge')}
      </span>
      {t('labCorrection.on', {
        date: formatClinicDate(correctedAt, i18n.language),
        time: formatClinicTime(correctedAt, i18n.language),
      })}
      {reason ? <span className="block break-words">{t('labCorrection.reason', { reason })}</span> : null}
    </span>
  );
};
