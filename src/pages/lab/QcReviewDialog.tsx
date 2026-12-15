import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { LAB_QC_REVIEW_NOTES_MAX_LENGTH, type LabPortalQcRun } from '../../hooks';
import { labActionErrorMessage } from './lab-errors';

/**
 * QA-425: a failed QC run could not be reviewed (no way to record the corrective action).
 * Notes and the action are required; the database records who and when, once.
 */
export const QcReviewDialog = ({
  run,
  onConfirm,
  onClose,
}: {
  run: LabPortalQcRun;
  onConfirm: (input: { failureNotes: string; action: 'maintenance' | 'replacement' }) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const notesId = useId();
  const [notes, setNotes] = useState('');
  const [action, setAction] = useState<'maintenance' | 'replacement'>('maintenance');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    notesRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canConfirm = !busy && notes.trim().length > 0;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ failureNotes: notes, action });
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
          {t('lab.qcReview.title')}
        </h3>
        <p className="mt-2 text-sm text-slate-600">
          {t('lab.qcReview.run', { instrument: run.instrumentName, lot: run.lotNumber, level: run.levelLabel })}
        </p>
        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-slate-700">{t('lab.qcReview.action')}</legend>
          <div className="mt-2 flex flex-wrap gap-4 text-sm">
            {(['maintenance', 'replacement'] as const).map((value) => (
              <label key={value} className="flex items-center gap-2">
                <input type="radio" name="qc-review-action" value={value} checked={action === value} onChange={() => setAction(value)} />
                {t(`lab.qcReview.actions.${value}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4">
          <label htmlFor={notesId} className="text-sm font-semibold text-slate-700">
            {t('lab.qcReview.notes')}
          </label>
          <textarea
            id={notesId}
            ref={notesRef}
            rows={3}
            maxLength={LAB_QC_REVIEW_NOTES_MAX_LENGTH}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-400">{t('lab.qcReview.notesHint')}</p>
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
            {t('lab.qcReview.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('lab.qcReview.saving') : t('lab.qcReview.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
