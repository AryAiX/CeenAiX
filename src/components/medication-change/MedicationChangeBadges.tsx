import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MedicationChangeSource, MedicationChangeStatus } from '../../types';

const STATUS_CLASSES: Record<MedicationChangeStatus, string> = {
  pending: 'border-amber-200 bg-amber-50 text-amber-800',
  approved: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  rejected: 'border-rose-200 bg-rose-50 text-rose-700',
};

export function MedicationChangeStatusBadge({
  status,
  label,
}: {
  status: MedicationChangeStatus;
  label?: string;
}) {
  const { t } = useTranslation('common');
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_CLASSES[status]}`}
    >
      {label ?? t(`medicationChanges.status.${status}`)}
    </span>
  );
}

export function MedicationChangeSourceBadge({ source }: { source: MedicationChangeSource }) {
  const { t } = useTranslation('common');
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
        {t(`medicationChanges.source.${source}`)}
      </span>
      {source === 'ai_scribe' ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
          <Sparkles className="h-3 w-3" />
          {t('medicationChanges.aiGenerated')}
        </span>
      ) : null}
    </span>
  );
}
