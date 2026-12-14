import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { INSURANCE_DECISION_NOTE_MAX_LENGTH, adjudicateInsuranceClaim, type InsuranceClaim } from '../../hooks';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
import { insuranceActionErrorMessage } from './insurance-errors';

export type ClaimDecisionKind = 'approve' | 'review' | 'deny';

const TITLE_KEYS: Record<ClaimDecisionKind, string> = {
  approve: 'insurance.claimDecision.titleApprove',
  review: 'insurance.claimDecision.titleReview',
  deny: 'insurance.claimDecision.titleDeny',
};

const CONFIRM_KEYS: Record<ClaimDecisionKind, string> = {
  approve: 'insurance.claimDecision.confirmApprove',
  review: 'insurance.claimDecision.confirmReview',
  deny: 'insurance.claimDecision.confirmDeny',
};

/**
 * QA-341: claim Approve / Review / Deny acted on one click with a fixed English note
 * ("Deny decision from insurance claims worklist"). The officer now confirms and writes
 * the reason for a denial (or what needs reviewing); same rules as the database (QA-340).
 */
export const ClaimDecisionDialog = ({
  claim,
  decision,
  onClose,
  onDone,
}: {
  claim: InsuranceClaim;
  decision: ClaimDecisionKind;
  onClose: () => void;
  onDone: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const noteId = useId();
  const [note, setNote] = useState('');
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

  const noteRequired = decision !== 'approve';
  const canConfirm = !busy && (!noteRequired || note.trim().length > 0);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await adjudicateInsuranceClaim(claim.id, decision, note.trim() || null);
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
          {t(TITLE_KEYS[decision])}
        </h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.claimDecision.labelRef')}</dt>
            <dd className="font-mono font-bold text-slate-800" dir="ltr">
              {claim.externalRef}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.claimDecision.labelPatient')}</dt>
            <dd className="font-semibold text-slate-800">{claim.patientName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.claimDecision.labelProvider')}</dt>
            <dd className="text-end text-slate-800">{claim.providerName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('insurance.claimDecision.labelAmount')}</dt>
            <dd className="font-mono font-bold text-slate-800">{formatLocaleCurrency(claim.amountAed, i18n.language)}</dd>
          </div>
        </dl>

        <div className="mt-4">
          <label htmlFor={noteId} className="text-sm font-semibold text-slate-700">
            {decision === 'deny'
              ? t('insurance.claimDecision.noteDeny')
              : decision === 'review'
                ? t('insurance.claimDecision.noteReview')
                : t('insurance.claimDecision.noteApprove')}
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
          {noteRequired ? <p className="mt-1 text-xs text-slate-400">{t('insurance.decision.required')}</p> : null}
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
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
              decision === 'deny' ? 'bg-rose-600 hover:bg-rose-700' : decision === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#1E3A5F] hover:bg-[#27537f]'
            }`}
          >
            {busy ? t('insurance.decision.saving') : t(CONFIRM_KEYS[decision])}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
