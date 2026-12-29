import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRing, RefreshCw } from 'lucide-react';
import type { PharmacyQueuePrescriptionItem } from '../../hooks';
import { usePharmacyLiveQueue } from '../../hooks/use-pharmacy-live-queue';

/** QA-602 (B-P04): "N new prescriptions - Refresh" when prescriptions arrive while the page is open. */
export function PharmacyNewPrescriptionsBanner({
  organizationId,
  queue,
  onRefresh,
  className = '',
}: {
  organizationId: string | null | undefined;
  queue: readonly PharmacyQueuePrescriptionItem[] | undefined;
  onRefresh: () => void;
  className?: string;
}) {
  const { t } = useTranslation('common');
  const shownIds = useMemo(() => [...new Set((queue ?? []).map((item) => item.prescriptionId))], [queue]);
  const { newCount } = usePharmacyLiveQueue(organizationId, shownIds);
  if (newCount === 0) return null;
  return (
    <div
      role="status"
      data-testid="pharmacy-new-prescriptions"
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 ${className}`}
    >
      <BellRing className="h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-[13px] font-semibold text-blue-800">
        {t('pharmacy.liveQueue.newPrescriptions', { count: newCount })}
      </span>
      <button
        type="button"
        onClick={onRefresh}
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        {t('pharmacy.liveQueue.refresh')}
      </button>
    </div>
  );
}
