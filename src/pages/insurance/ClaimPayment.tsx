import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { InsuranceClaim } from '../../hooks';
import { clinicDateKey, clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import { canMarkClaimPaid, claimPaymentErrorKey, claimPaymentState, markClaimPaid } from './claim-payments';

const C = 'insurance.claimPayment';

/** QA-617 (Q5): the claim's payment against its target ("Pay by", "Payment overdue", "Paid"). */
export const ClaimPaymentStatus = ({ claim }: { claim: InsuranceClaim }) => {
  const { t, i18n } = useTranslation();
  const state = claimPaymentState(claim);
  if (state === 'none') return <span className="text-xs text-slate-400">—</span>;
  const date = (value: string | null | undefined) => (value ? formatClinicDate(value, i18n.language) : '—');
  const target = claim.resubmittedAt ? t(`${C}.targetResubmission`) : t(`${C}.targetFirst`);
  const tone =
    state === 'overdue' || state === 'paidLate' ? 'text-red-700' : state === 'paid' ? 'text-emerald-700' : 'text-slate-600';
  const text =
    state === 'paid'
      ? t(`${C}.paidOn`, { date: date(claim.paidAt) })
      : state === 'paidLate'
        ? t(`${C}.paidLate`, { date: date(claim.paidAt) })
        : state === 'overdue'
          ? t(`${C}.overdue`, { date: date(claim.paymentDueAt) })
          : state === 'due'
            ? t(`${C}.payBy`, { date: date(claim.paymentDueAt) })
            : t(`${C}.noDueDate`);
  return (
    <div data-testid="claim-payment" className="text-start">
      <div className={`text-xs font-bold ${tone}`}>{text}</div>
      {state === 'unknown' ? null : <div className="text-[10px] text-slate-400">{target}</div>}
    </div>
  );
};

/** QA-617 (Q5): record the payment of an approved claim (insurer staff; the database checks and audits it). */
export const MarkClaimPaidDialog = ({
  claim,
  onClose,
  onSaved,
}: {
  claim: InsuranceClaim;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const dateId = useId();
  const today = clinicTodayKey();
  const start = clinicDateKey(claim.resubmittedAt ?? claim.submittedAt);
  const [paidOn, setPaidOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    dateRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn <= today && paidOn >= start;
  const canSave = !busy && validDate && canMarkClaimPaid(claim);
  const handleSave = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      await markClaimPaid(claim.id, paidOn === today ? null : paidOn);
      onSaved();
    } catch (caught) {
      console.error('[insurance] mark claim paid failed:', caught);
      setError(t(claimPaymentErrorKey(caught)));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t(`${C}.dialogTitle`)}{' '}
          <span className="font-mono text-sm text-slate-500" dir="ltr">
            {claim.externalRef}
          </span>
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${C}.dialogIntro`)}</p>
        <label htmlFor={dateId} className="mt-4 block text-sm font-semibold text-slate-700">
          {t(`${C}.dateLabel`)}
        </label>
        <input
          id={dateId}
          ref={dateRef}
          type="date"
          value={paidOn}
          min={start}
          max={today}
          onChange={(event) => setPaidOn(event.target.value)}
          aria-invalid={validDate ? undefined : true}
          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
        />
        {!validDate ? (
          <p className="mt-1 text-xs font-semibold text-red-700">
            {t(`${C}.badDateHint`, { start: formatClinicDate(start, i18n.language), today: formatClinicDate(today, i18n.language) })}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${C}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy ? t(`${C}.saving`) : t(`${C}.confirm`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
