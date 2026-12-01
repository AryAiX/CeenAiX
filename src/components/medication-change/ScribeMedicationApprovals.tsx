import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Send, Sparkles } from 'lucide-react';
import {
  latestMedicationChangeBy,
  submitMedicationChangeRequest,
  useAiNoteMedicationChanges,
} from '../../hooks/use-medication-change-requests';
import type { ClinicalNoteMedication } from '../../types';
import { MedicationChangeStatusBadge } from './MedicationChangeBadges';

interface ScribeMedicationApprovalsProps {
  noteId: string;
  medications: ClinicalNoteMedication[];
}

export function ScribeMedicationApprovals({ noteId, medications }: ScribeMedicationApprovalsProps) {
  const { t } = useTranslation('common');
  const { data, refetch } = useAiNoteMedicationChanges(noteId);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requestByName = latestMedicationChangeBy(data ?? [], 'medication_name');
  const keyFor = (medication: ClinicalNoteMedication) => medication.name.trim().toLowerCase();
  const unsent = medications.filter((medication) => medication.name.trim() && !requestByName.has(keyFor(medication)));

  const send = async (items: ClinicalNoteMedication[], key: string) => {
    setBusyKey(key);
    setError(null);
    try {
      for (const medication of items) {
        await submitMedicationChangeRequest({
          source: 'ai_scribe',
          changeKind: 'add',
          aiClinicalNoteId: noteId,
          medicationName: medication.name,
          dosage: medication.dosage,
          frequency: medication.frequency,
          instructions: medication.notes,
        });
      }
    } catch {
      setError(t('medicationChanges.scribe.errSend'));
    } finally {
      setBusyKey(null);
      refetch();
    }
  };

  return (
    <div>
      <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-900">
        {t('doctor.consultationScribe.scribe.medications')}
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
          <Sparkles className="h-3 w-3" />
          {t('doctor.consultationScribe.aiBadge')}
        </span>
      </p>
      <p className="mb-2 text-xs text-slate-500">{t('medicationChanges.scribe.hint')}</p>
      <ul className="space-y-1.5 text-sm text-slate-700">
        {medications.map((medication, index) => {
          const request = requestByName.get(keyFor(medication));
          const itemKey = `${keyFor(medication)}-${index}`;
          return (
            <li
              key={itemKey}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2"
            >
              <span>
                <span className="font-semibold text-slate-900">{medication.name}</span>
                {[medication.dosage, medication.frequency].filter(Boolean).length > 0 ? (
                  <span className="text-slate-500">
                    {' · '}
                    {[medication.dosage, medication.frequency].filter(Boolean).join(' · ')}
                  </span>
                ) : null}
              </span>
              {request ? (
                <MedicationChangeStatusBadge status={request.status} />
              ) : (
                <button
                  type="button"
                  onClick={() => void send([medication], itemKey)}
                  disabled={busyKey !== null || !medication.name.trim()}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 transition hover:bg-blue-50 disabled:opacity-60"
                >
                  <Send className="h-3 w-3" />
                  {busyKey === itemKey ? t('medicationChanges.scribe.sending') : t('medicationChanges.scribe.sendForApproval')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {unsent.length > 1 ? (
        <button
          type="button"
          onClick={() => void send(unsent, 'all')}
          disabled={busyKey !== null}
          className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
        >
          <Send className="h-3.5 w-3.5" />
          {busyKey === 'all' ? t('medicationChanges.scribe.sending') : t('medicationChanges.scribe.sendAll')}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-rose-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
