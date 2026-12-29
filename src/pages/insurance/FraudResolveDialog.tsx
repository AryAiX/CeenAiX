import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  INSURANCE_DECISION_NOTE_MAX_LENGTH,
  INSURANCE_FRAUD_SAVINGS_MAX_AED,
  updateInsuranceFraudAlertStatus,
  type InsuranceFraudAlert,
} from '../../hooks';
import { insuranceActionErrorMessage } from './insurance-errors';

/**
 * QA-328: "Resolve" closed a fraud alert on one click with a fixed English note
 * ("Resolved by insurance fraud review"). The officer now confirms and writes
 * what was found (required, same rule as the database).
 * QA-604 (B-I03): and, if any, the amount recovered or prevented (optional), which the
 * "Savings found" card on Risk Analytics adds up.
 */
export const FraudResolveDialog = ({
  alert,
  onClose,
  onDone,
}: {
  alert: InsuranceFraudAlert;
  onClose: () => void;
  onDone: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const noteId = useId();
  const savingsId = useId();
  const savingsHintId = useId();
  const [note, setNote] = useState('');
  const [savings, setSavings] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    noteRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const savingsText = savings.trim();
  const parsedSavings = savingsText === '' ? null : Number(savingsText);
  const savingsProblem =
    parsedSavings === null
      ? null
      : !Number.isFinite(parsedSavings) || parsedSavings < 0
        ? t('insurance.fraud.savingsNotNegative')
        : parsedSavings > INSURANCE_FRAUD_SAVINGS_MAX_AED
          ? t('insurance.errors.savingsRange')
          : null;
  const canConfirm = !busy && note.trim().length > 0 && !savingsProblem;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await updateInsuranceFraudAlertStatus(alert.id, 'resolved', note, parsedSavings);
      onDone();
    } catch (caught) {
      setError(insuranceActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t('insurance.fraud.resolveTitle')}
        </h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.fraud.labelAlert')}</dt>
            <dd className="font-mono font-bold text-slate-800">{alert.externalRef}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.fraud.labelSubject')}</dt>
            <dd className="font-semibold text-slate-800">{alert.subjectName}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <label htmlFor={noteId} className="text-sm font-semibold text-slate-700">
            {t('insurance.fraud.whatWasFound')}
          </label>
          <textarea
            id={noteId}
            ref={noteRef}
            rows={3}
            maxLength={INSURANCE_DECISION_NOTE_MAX_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-400">{t('insurance.decision.required')}</p>
        </div>
        <div className="mt-4">
          <label htmlFor={savingsId} className="text-sm font-semibold text-slate-700">
            {t('insurance.fraud.savingsLabel')}
          </label>
          <input
            id={savingsId}
            type="number"
            inputMode="decimal"
            min={0}
            max={INSURANCE_FRAUD_SAVINGS_MAX_AED}
            step="0.01"
            value={savings}
            onChange={(event) => setSavings(event.target.value)}
            aria-describedby={savingsHintId}
            aria-invalid={savingsProblem ? true : undefined}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#1E3A5F] focus:outline-none"
          />
          {savingsProblem ? (
            <p id={savingsHintId} className="mt-1 text-xs font-semibold text-rose-600">{savingsProblem}</p>
          ) : (
            <p id={savingsHintId} className="mt-1 text-xs text-slate-400">{t('insurance.fraud.savingsHint')}</p>
          )}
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
            {t('insurance.decision.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('insurance.decision.saving') : t('insurance.fraud.resolve')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
