import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { LAB_CRITICAL_NOTIFIED_TO_MAX_LENGTH, type LabPortalCriticalValue } from '../../hooks';
import { labActionErrorMessage } from './lab-errors';

/**
 * QA-383: "Mark Doctor Notified" saved on one click (and in fact saved nothing).
 * The lab user now confirms and writes who was told (required, same rule as the
 * database). The database records who recorded it and when.
 */
export const CriticalNotifyDialog = ({
  critical,
  onConfirm,
  onClose,
}: {
  critical: LabPortalCriticalValue;
  onConfirm: (notifiedTo: string) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const whoId = useId();
  const hintId = useId();
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whoRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    whoRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canConfirm = !busy && who.trim().length > 0;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(who);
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
          {t('lab.critical.notifyTitle')}
        </h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.critical.labelPatient')}</dt>
            <dd className="font-semibold text-slate-800">{critical.patientName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.critical.labelTest')}</dt>
            <dd className="font-semibold text-slate-800">{critical.testName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.critical.labelValue')}</dt>
            <dd className="font-bold text-red-700" dir="ltr">{critical.valueLabel}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <label htmlFor={whoId} className="text-sm font-semibold text-slate-700">
            {t('lab.critical.whoWasTold')}
          </label>
          <input
            id={whoId}
            ref={whoRef}
            type="text"
            aria-describedby={hintId}
            maxLength={LAB_CRITICAL_NOTIFIED_TO_MAX_LENGTH}
            value={who}
            onChange={(event) => setWho(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleConfirm();
            }}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
          />
          <p id={hintId} className="mt-1 text-xs text-slate-400">
            {t('lab.critical.whoHint')} {t('lab.critical.required')}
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
            {t('lab.critical.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('lab.critical.saving') : t('lab.critical.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
