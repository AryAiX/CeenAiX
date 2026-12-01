import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { Skeleton } from '../Skeleton';
import {
  decideMedicationChangeRequest,
  useDoctorPatientMedicationChanges,
} from '../../hooks/use-medication-change-requests';
import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';
import { formatMedicationDetailLine } from '../../lib/medication-display';
import type { MedicationChangeDecision, MedicationChangeRequestWithDecider } from '../../types';
import { MedicationChangeSourceBadge, MedicationChangeStatusBadge } from './MedicationChangeBadges';

interface MedicationChangeQueueProps {
  patientId: string;
  currentDoctorId: string | null | undefined;
  onDecided?: () => void;
}

export function MedicationChangeQueue({ patientId, currentDoctorId, onDecided }: MedicationChangeQueueProps) {
  const { t, i18n } = useTranslation('common');
  const navigate = useNavigate();
  const uiLang = i18n.language ?? 'en';
  const locale = resolveLocale(uiLang);
  const { data, loading, error, refetch } = useDoctorPatientMedicationChanges(patientId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(
      locale,
      dateTimeFormatWithNumerals(uiLang, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    );

  const requests = data ?? [];
  const pending = requests.filter((request) => request.status === 'pending');
  const decided = requests.filter((request) => request.status !== 'pending');

  const decide = async (request: MedicationChangeRequestWithDecider, decision: MedicationChangeDecision) => {
    const note = notes[request.id]?.trim() ?? '';
    if (decision === 'rejected' && !note) {
      setActionError(t('medicationChanges.queue.noteRequired'));
      return;
    }
    setActionError(null);
    setBusyId(request.id);
    try {
      await decideMedicationChangeRequest(request.id, decision, note || null);
      setRejectingId(null);
      setNotes((previous) => {
        const next = { ...previous };
        delete next[request.id];
        return next;
      });
      refetch();
      onDecided?.();
    } catch {
      setActionError(t('medicationChanges.queue.errDecide'));
    } finally {
      setBusyId(null);
    }
  };

  const detailLine = (request: MedicationChangeRequestWithDecider) =>
    formatMedicationDetailLine(t, uiLang, {
      dosage: request.dosage,
      frequency: request.frequency,
      duration: request.duration,
      detail: '',
      emptyFallback: t('medicationChanges.noDetails'),
    }) || t('medicationChanges.noDetails');

  const decisionLine = (request: MedicationChangeRequestWithDecider) => {
    const status = t(`medicationChanges.status.${request.status}`);
    const date = request.decided_at ? formatDate(request.decided_at) : '';
    if (request.decided_by && request.decided_by === currentDoctorId) {
      return t('medicationChanges.queue.decidedByYou', { status, date });
    }
    if (request.decided_by_name) {
      return t('medicationChanges.queue.decidedBy', { status, name: request.decided_by_name, date });
    }
    return t('medicationChanges.queue.decidedNoName', { status, date });
  };

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" data-testid="medication-change-queue">
      <div className="mb-1 flex items-center gap-2">
        <ClipboardCheck className="h-5 w-5 text-amber-600" />
        <h3 className="text-xl font-bold text-slate-900">{t('medicationChanges.queue.title')}</h3>
      </div>
      <p className="mb-4 text-sm text-slate-500">{t('medicationChanges.queue.subtitle')}</p>

      {actionError ? (
        <p role="alert" className="mb-3 rounded-xl border border-rose-100 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {actionError}
        </p>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-700">
          {t('medicationChanges.queue.errLoad')}
          <button type="button" onClick={refetch} className="ms-2 font-semibold underline">
            {t('shared.retry')}
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {pending.length === 0 ? (
              <p className="text-sm text-slate-600">{t('medicationChanges.queue.empty')}</p>
            ) : (
              pending.map((request) => {
                const isRejecting = rejectingId === request.id;
                const isBusy = busyId === request.id;
                return (
                  <div key={request.id} className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <MedicationChangeSourceBadge source={request.source} />
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {t(`medicationChanges.kind.${request.change_kind}`)}
                      </span>
                    </div>
                    <p dir="auto" className="mt-2 font-semibold text-slate-900">{request.medication_name}</p>
                    <p dir="auto" className="mt-1 text-sm text-slate-600">{detailLine(request)}</p>
                    {request.instructions ? (
                      <p dir="auto" className="mt-1 text-sm text-slate-500">{request.instructions}</p>
                    ) : null}
                    {request.reason ? (
                      <p dir="auto" className="mt-1 text-sm text-slate-600">
                        {t('medicationChanges.reason', { reason: request.reason })}
                      </p>
                    ) : null}
                    <p className="mt-1 text-xs text-slate-400">
                      {t('medicationChanges.proposedAt', { date: formatDate(request.created_at) })}
                    </p>

                    {isRejecting ? (
                      <label className="mt-3 block">
                        <span className="mb-1 block text-xs font-semibold text-slate-700">
                          {t('medicationChanges.queue.noteLabel', { name: request.medication_name })}
                        </span>
                        <textarea
                          rows={2}
                          value={notes[request.id] ?? ''}
                          maxLength={2000}
                          onChange={(event) =>
                            setNotes((previous) => ({ ...previous, [request.id]: event.target.value }))
                          }
                          placeholder={t('medicationChanges.queue.notePlaceholder')}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-rose-400"
                        />
                      </label>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {isRejecting ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void decide(request, 'rejected')}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {isBusy ? t('medicationChanges.queue.saving') : t('medicationChanges.queue.confirmReject')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(null);
                              setActionError(null);
                            }}
                            disabled={isBusy}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            {t('medicationChanges.queue.cancel')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void decide(request, 'approved')}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {isBusy ? t('medicationChanges.queue.saving') : t('medicationChanges.queue.approve')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(request.id);
                              setActionError(null);
                            }}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {t('medicationChanges.queue.reject')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <h4 className="mt-6 text-sm font-semibold text-slate-900">{t('medicationChanges.queue.historyTitle')}</h4>
          <div className="mt-2 space-y-2">
            {decided.length === 0 ? (
              <p className="text-sm text-slate-500">{t('medicationChanges.queue.historyEmpty')}</p>
            ) : (
              decided.map((request) => (
                <div key={request.id} className="rounded-2xl bg-slate-50 p-3" data-testid="medication-change-history-item">
                  <div className="flex flex-wrap items-center gap-2">
                    <MedicationChangeStatusBadge status={request.status} />
                    <MedicationChangeSourceBadge source={request.source} />
                    <span className="text-[11px] font-semibold text-slate-500">
                      {t(`medicationChanges.kind.${request.change_kind}`)}
                    </span>
                  </div>
                  <p dir="auto" className="mt-1.5 text-sm font-semibold text-slate-900">{request.medication_name}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{decisionLine(request)}</p>
                  {request.decision_note ? (
                    <p dir="auto" className="mt-0.5 text-xs text-slate-600">
                      {t('medicationChanges.queue.decisionNote', { note: request.decision_note })}
                    </p>
                  ) : null}
                  {request.status === 'approved' && request.source !== 'patient' ? (
                    <button
                      type="button"
                      onClick={() => navigate(`/doctor/prescriptions/new?patient=${patientId}`)}
                      className="mt-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-50"
                    >
                      {t('medicationChanges.queue.writePrescription')}
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
