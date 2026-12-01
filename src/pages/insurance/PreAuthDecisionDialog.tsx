import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  INSURANCE_DECISION_NOTE_MAX_LENGTH,
  approvePreAuthorization,
  denyPreAuthorization,
  markPreAuthorizationForReview,
  type InsurancePreAuthorization,
} from '../../hooks';
import { insuranceActionErrorMessage } from './insurance-errors';

export type PreAuthDecisionKind = 'approve' | 'review' | 'deny';

const formatAed = (value: number | null | undefined) =>
  value == null ? '—' : `AED ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const TITLES: Record<PreAuthDecisionKind, string> = {
  approve: 'Approve pre-authorization',
  review: 'Mark for review',
  deny: 'Deny pre-authorization',
};

const CONFIRM_LABELS: Record<PreAuthDecisionKind, string> = {
  approve: 'Approve',
  review: 'Mark for review',
  deny: 'Deny',
};

/**
 * QA-326: Approve / Review / Deny acted on one click, with fixed English notes
 * ("Denied after insurance officer review") and always the full requested amount.
 * The officer now confirms, can approve less than requested, and must give a
 * reason to deny (or say what needs reviewing). Same limits as the database (QA-318).
 */
export const PreAuthDecisionDialog = ({
  row,
  decision,
  onClose,
  onDone,
}: {
  row: InsurancePreAuthorization;
  decision: PreAuthDecisionKind;
  onClose: () => void;
  onDone: () => void;
}) => {
  const titleId = useId();
  const amountId = useId();
  const noteId = useId();
  const [amount, setAmount] = useState(String(row.requestedAmountAed));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const trimmedNote = note.trim();
  const parsedAmount = amount.trim() === '' ? NaN : Number(amount);
  const amountProblem =
    decision !== 'approve'
      ? null
      : !Number.isFinite(parsedAmount) || parsedAmount <= 0
        ? 'Enter an amount above 0.'
        : parsedAmount > row.requestedAmountAed
          ? `The amount can't be more than the ${formatAed(row.requestedAmountAed)} requested.`
          : null;
  const noteRequired = decision !== 'approve';
  const noteProblem =
    noteRequired && !trimmedNote
      ? decision === 'deny'
        ? 'A reason is required to deny.'
        : 'Say what needs reviewing.'
      : null;
  const canConfirm = !busy && !amountProblem && !noteProblem;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      if (decision === 'approve') {
        await approvePreAuthorization(row.id, parsedAmount, trimmedNote || null);
      } else if (decision === 'deny') {
        await denyPreAuthorization(row.id, trimmedNote);
      } else {
        await markPreAuthorizationForReview(row.id, trimmedNote);
      }
      onDone();
    } catch (caught) {
      setError(insuranceActionErrorMessage(caught));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {TITLES[decision]}
        </h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Pre-auth</dt>
            <dd className="font-mono font-bold text-slate-800">{row.externalRef}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Patient</dt>
            <dd className="font-semibold text-slate-800">{row.patientName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Procedure</dt>
            <dd className="text-end text-slate-800">{row.procedureName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Requested</dt>
            <dd className="font-mono font-bold text-slate-800">{formatAed(row.requestedAmountAed)}</dd>
          </div>
        </dl>

        {decision === 'approve' ? (
          <div className="mt-4">
            <label htmlFor={amountId} className="text-sm font-semibold text-slate-700">
              Approved amount (AED)
            </label>
            <input
              id={amountId}
              ref={(node) => {
                firstFieldRef.current = node;
              }}
              type="number"
              inputMode="decimal"
              min={0.01}
              max={row.requestedAmountAed}
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-invalid={amountProblem ? true : undefined}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#1E3A5F] focus:outline-none"
            />
            {amountProblem ? <p className="mt-1 text-xs font-semibold text-rose-600">{amountProblem}</p> : null}
          </div>
        ) : null}

        <div className="mt-4">
          <label htmlFor={noteId} className="text-sm font-semibold text-slate-700">
            {decision === 'deny' ? 'Reason for denial' : decision === 'review' ? 'What needs reviewing' : 'Note (optional)'}
          </label>
          <textarea
            id={noteId}
            ref={
              decision === 'approve'
                ? undefined
                : (node) => {
                    firstFieldRef.current = node;
                  }
            }
            rows={3}
            maxLength={INSURANCE_DECISION_NOTE_MAX_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            aria-invalid={noteProblem && note !== '' ? true : undefined}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
          />
          {noteRequired ? <p className="mt-1 text-xs text-slate-400">Required.</p> : null}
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
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
              decision === 'deny' ? 'bg-rose-600 hover:bg-rose-700' : decision === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#1E3A5F] hover:bg-[#27537f]'
            }`}
          >
            {busy ? 'Saving…' : CONFIRM_LABELS[decision]}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
