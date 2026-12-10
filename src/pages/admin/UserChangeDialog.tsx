import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ADMIN_CHANGE_REASON_MAX_LENGTH } from '../../hooks';
import type { AdminUserRow, UserRole } from '../../types';
import { adminActionErrorMessage } from './admin-errors';
import { useRoleLabel } from './admin-roles';

export type UserChange =
  | { kind: 'role'; to: UserRole }
  | { kind: 'status'; to: 'active' | 'suspended' };

const changeTexts = (change: UserChange) => {
  if (change.kind === 'role') return { title: 'titleRole', body: 'bodyRole', confirm: 'confirmRole' } as const;
  if (change.to === 'suspended') {
    return { title: 'titleSuspend', body: 'bodySuspend', confirm: 'confirmSuspend' } as const;
  }
  return { title: 'titleReactivate', body: 'bodyReactivate', confirm: 'confirmReactivate' } as const;
};

/**
 * QA-472: a role change (including making someone super admin) happened on a dropdown
 * change, and suspending on one click, with no confirmation and no reason. Now this
 * dialog shows who and what changes, warns when super admin access is given or taken,
 * and needs a reason, which the database saves in the audit log.
 */
export const UserChangeDialog = ({
  user,
  change,
  onConfirm,
  onClose,
}: {
  user: AdminUserRow;
  change: UserChange;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const roleLabel = useRoleLabel();
  const titleId = useId();
  const bodyId = useId();
  const reasonId = useId();
  const hintId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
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

  const texts = changeTexts(change);
  const grantsAdmin = change.kind === 'role' && change.to === 'super_admin';
  const removesAdmin = change.kind === 'role' && user.role === 'super_admin' && change.to !== 'super_admin';
  const destructive = (change.kind === 'status' && change.to === 'suspended') || grantsAdmin || removesAdmin;
  const canConfirm = !busy && reason.trim().length > 0;

  const handleConfirm = async () => {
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

  const details: Array<{ label: string; value: string; ltr?: boolean }> = [
    { label: t('admin.portal.users.change.labelUser'), value: user.full_name || '—' },
    { label: t('admin.portal.users.change.labelEmail'), value: user.email ?? '—', ltr: true },
  ];
  if (change.kind === 'role') {
    details.push(
      { label: t('admin.portal.users.change.labelFrom'), value: roleLabel(user.role) },
      { label: t('admin.portal.users.change.labelTo'), value: roleLabel(change.to) }
    );
  } else {
    details.push({ label: t('admin.portal.users.change.labelRole'), value: roleLabel(user.role) });
  }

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
          {t(`admin.portal.users.change.${texts.title}`)}
        </h3>
        <p id={bodyId} className="mt-2 text-sm text-slate-600">
          {t(`admin.portal.users.change.${texts.body}`)}
        </p>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          {details.map((detail) => (
            <div key={detail.label} className="flex justify-between gap-3">
              <dt className="text-slate-500">{detail.label}</dt>
              <dd className="text-end font-semibold text-slate-800" dir={detail.ltr ? 'ltr' : undefined}>
                {detail.value}
              </dd>
            </div>
          ))}
        </dl>
        {grantsAdmin || removesAdmin ? (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
            {t(grantsAdmin ? 'admin.portal.users.change.warnGrantAdmin' : 'admin.portal.users.change.warnRemoveAdmin')}
          </p>
        ) : null}
        <div className="mt-4">
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-700">
            {t('admin.portal.users.change.reason')}
          </label>
          <textarea
            id={reasonId}
            ref={reasonRef}
            rows={3}
            aria-describedby={hintId}
            maxLength={ADMIN_CHANGE_REASON_MAX_LENGTH}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-400 focus:outline-none"
          />
          <p id={hintId} className="mt-1 text-xs text-slate-400">
            {t('admin.portal.users.change.reasonHint')}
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
            {t('admin.portal.users.change.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
              destructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-600 hover:bg-teal-700'
            }`}
          >
            {busy ? t('admin.portal.users.change.saving') : t(`admin.portal.users.change.${texts.confirm}`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
