import { createPortal } from 'react-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, AlertTriangle, X } from 'lucide-react';
import { appointmentUi as ui } from './ui';

// The value is what is saved, so it stays English. Only the label is translated.
const CANCEL_REASONS = [
  { value: 'Schedule conflict', labelKey: 'patient.appointments.cancelReasonScheduleConflict' },
  { value: 'Feeling better', labelKey: 'patient.appointments.cancelReasonFeelingBetter' },
  { value: 'Found another doctor', labelKey: 'patient.appointments.cancelReasonFoundAnotherDoctor' },
  { value: 'Personal reasons', labelKey: 'patient.appointments.cancelReasonPersonalReasons' },
  { value: 'Other', labelKey: 'patient.appointments.cancelReasonOther' },
] as const;

/**
 * The cancel window with a reason (QA-064), shared by the Appointments list and the visit page (QA-545), so a
 * visit cancelled from either place saves the patient's reason.
 */
export const CancelAppointmentSheet = ({
  doctorName,
  whenLabel,
  busy,
  onClose,
  onConfirm,
}: {
  doctorName: string;
  whenLabel: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) => {
  const { t } = useTranslation('common');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const isBusy = busy;
  const canConfirm = reason !== '' && (reason !== 'Other' || details.trim() !== '');
  const fullReason = () => {
    const extra = details.trim();
    return reason === 'Other' ? extra : extra !== '' ? `${reason}: ${extra}` : reason;
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sheet-backdrop"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto sheet-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 text-red-500" />
            <h2 className="text-[17px] font-bold text-gray-900">{t('patient.appointments.cancelModalTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('patient.appointments.cancelModalClose')}
            className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          <div className="rounded-[14px] border border-slate-200 bg-slate-50 px-3.5 py-3">
            <p className="font-semibold text-slate-900">{doctorName}</p>
            <p className="text-sm text-slate-600 mt-1">
            {whenLabel}
          </p>
          </div>

          <div>
            <p className="text-sm font-semibold text-gray-900 mb-3">
              {t('patient.appointments.cancelReasonLabel')}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CANCEL_REASONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={reason === option.value}
                  onClick={() => setReason(option.value)}
                  className={`min-h-[44px] rounded-[14px] border px-3 py-2 text-start text-sm font-semibold transition-colors ${
                    reason === option.value
                      ? 'border-teal-500 bg-teal-50 text-teal-700'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-teal-300 hover:bg-teal-50/40'
                  }`}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          {reason === 'Other' ? (
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={t('patient.appointments.cancelReasonOtherPlaceholder')}
              required
              rows={3}
              className={ui.textarea}
            />
          ) : reason !== '' ? (
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={t('patient.appointments.cancelReasonDetailsPlaceholder')}
              rows={3}
              className={ui.textarea}
            />
          ) : null}

          <div className="flex items-start gap-2 rounded-[14px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('patient.appointments.cancelFeeWarning')}</span>
          </div>
        </div>

        {/* Stacked because the labels were cramped side by side on a phone, and a full-width target makes a mis-tap onto the destructive Confirm button less likely. */}
        <div className="flex flex-col gap-3 px-5 pb-5 sm:flex-row">
          <button
            type="button"
            onClick={onClose}
            className={`${ui.btnSecondary} w-full sm:flex-1`}
          >
            {t('patient.appointments.cancelKeepAppointment')}
          </button>
          <button
            type="button"
            disabled={!canConfirm || isBusy}
            onClick={() => onConfirm(fullReason())}
            className={`${ui.btnDangerSolid} w-full sm:flex-1`}
          >
            {isBusy ? (
              <>
                <span className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                {t('patient.appointments.cancelling')}
              </>
            ) : (
              t('patient.appointments.cancelConfirm')
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
