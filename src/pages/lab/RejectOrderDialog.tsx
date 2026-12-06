import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { LAB_REJECT_REASON_MAX_LENGTH, type LabPortalSample } from '../../hooks';
import { labActionErrorMessage } from './lab-errors';

/**
 * QA-406: "Reject" asked for a reason in a browser prompt, saved "No reason provided"
 * when it was empty, and worked at any stage. Now a dialog: what is rejected, a
 * required reason, and a plain message when the database refuses.
 */
export const RejectOrderDialog = ({
  sample,
  onConfirm,
  onClose,
}: {
  sample: LabPortalSample;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const reasonId = useId();
  const hintId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    reasonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canConfirm = !busy && reason.trim().length > 0;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason);
      onClose();
    } catch (caught) {
      setError(labActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t('lab.reject.title')}
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t('lab.reject.body')}</p>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.reject.labelOrder')}</dt>
            <dd className="font-mono text-xs font-semibold text-slate-800" dir="ltr">{sample.orderCode}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.reject.labelPatient')}</dt>
            <dd className="font-semibold text-slate-800">{sample.patientName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.reject.labelTests')}</dt>
            <dd className="text-end text-slate-800">{sample.testNames.join(', ')}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-700">
            {t('lab.reject.reason')}
          </label>
          <textarea
            id={reasonId}
            ref={reasonRef}
            rows={3}
            aria-describedby={hintId}
            maxLength={LAB_REJECT_REASON_MAX_LENGTH}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-rose-400 focus:outline-none"
          />
          <p id={hintId} className="mt-1 text-xs text-slate-400">
            {t('lab.reject.reasonHint')}
          </p>
        </div>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {t('lab.reject.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('lab.reject.saving') : t('lab.reject.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
