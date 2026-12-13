import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ADMIN_CHANGE_REASON_MAX_LENGTH } from '../../hooks';
import { adminActionErrorMessage } from './admin-errors';

/**
 * A confirmation that needs a reason (saved by the database in the audit log), with a
 * plain message when the database refuses. Used for clinic status changes (QA-494) and
 * incident status changes (QA-502, with extra fields in children).
 */
export const ReasonDialog = ({
  title,
  body,
  confirmLabel,
  destructive = false,
  ready = true,
  children,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  /** False while the extra fields (children) are not filled in. */
  ready?: boolean;
  children?: ReactNode;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    reasonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canConfirm = !busy && ready && reason.trim().length > 0;

  const confirm = async () => {
    if (!canConfirm) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason);
      busyRef.current = false;
      onClose();
    } catch (caught) {
      busyRef.current = false;
      setError(adminActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {title}
        </h3>
        <p id={bodyId} className="mt-2 text-sm text-slate-600">
          {body}
        </p>
        {children ? <div className="mt-4 space-y-3">{children}</div> : null}
        <div className="mt-4">
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-700">
            {t('admin.portal.users.change.reason')}
          </label>
          <textarea
            id={reasonId}
            ref={reasonRef}
            rows={3}
            maxLength={ADMIN_CHANGE_REASON_MAX_LENGTH}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-400 focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-400">{t('admin.portal.users.change.reasonHint')}</p>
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
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {t('admin.portal.users.change.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={!canConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 ${
              destructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-600 hover:bg-teal-700'
            }`}
          >
            {busy ? t('admin.portal.users.change.saving') : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
