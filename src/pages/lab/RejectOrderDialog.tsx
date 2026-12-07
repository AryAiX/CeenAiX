import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { LAB_REJECT_REASON_MAX_LENGTH, type LabPortalImagingStudy, type LabPortalSample } from '../../hooks';
import { labActionErrorMessage } from './lab-errors';

export type RejectDetail = { label: string; value: string; code?: boolean };

/**
 * QA-406: "Reject" asked for a reason in a browser prompt, saved "No reason provided"
 * when it was empty, and worked at any stage. Now a dialog: what is rejected, a
 * required reason, and a plain message when the database refuses.
 * QA-433: the same dialog rejects imaging orders (texts under lab.imagingReject).
 */
export const RejectDialog = ({
  texts,
  details,
  onConfirm,
  onClose,
}: {
  texts: 'lab.reject' | 'lab.imagingReject';
  details: RejectDetail[];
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
          {t(`${texts}.title`)}
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${texts}.body`)}</p>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          {details.map((detail) => (
            <div key={detail.label} className="flex justify-between gap-3">
              <dt className="text-slate-500">{detail.label}</dt>
              {detail.code ? (
                <dd className="font-mono text-xs font-semibold text-slate-800" dir="ltr">{detail.value}</dd>
              ) : (
                <dd className="text-end font-semibold text-slate-800">{detail.value}</dd>
              )}
            </div>
          ))}
        </dl>
        <div className="mt-4">
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-700">
            {t(`${texts}.reason`)}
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
            {t(`${texts}.reasonHint`)}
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
            {t(`${texts}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t(`${texts}.saving`) : t(`${texts}.confirm`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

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
  return (
    <RejectDialog
      texts="lab.reject"
      details={[
        { label: t('lab.reject.labelOrder'), value: sample.orderCode, code: true },
        { label: t('lab.reject.labelPatient'), value: sample.patientName },
        { label: t('lab.reject.labelTests'), value: sample.testNames.join(', ') },
      ]}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
};

export const RejectImagingDialog = ({
  study,
  onConfirm,
  onClose,
}: {
  study: LabPortalImagingStudy;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <RejectDialog
      texts="lab.imagingReject"
      details={[
        { label: t('lab.imagingReject.labelOrder'), value: study.accession, code: true },
        { label: t('lab.imagingReject.labelPatient'), value: study.patientName },
        { label: t('lab.imagingReject.labelTests'), value: study.studyName },
      ]}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
};
