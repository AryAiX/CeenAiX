import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ADMIN_CHANGE_REASON_MAX_LENGTH, updateOrganizationStatus } from '../../hooks';
import type { Organization, OrganizationStatus } from '../../types';
import { adminActionErrorMessage } from './admin-errors';

const ORGANIZATION_STATUSES: OrganizationStatus[] = ['active', 'pending', 'suspended', 'archived'];

/**
 * QA-484: change an organization's status, with a required reason that the database saves
 * in the audit log. A new organization stayed "pending" because nothing could activate it.
 */
export const OrgStatusDialog = ({
  org,
  onClose,
  onSaved,
}: {
  org: Organization;
  onClose: () => void;
  onSaved: (updated: Organization) => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const statusId = useId();
  const reasonId = useId();
  const choices = ORGANIZATION_STATUSES.filter((value) => value !== org.status);
  const [status, setStatus] = useState<OrganizationStatus>(org.status === 'active' ? 'suspended' : 'active');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canSave = !busy && reason.trim().length > 0 && status !== org.status;

  const save = async () => {
    if (!canSave) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateOrganizationStatus(org.id, status, reason);
      busyRef.current = false;
      onSaved(updated);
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
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t('admin.portal.orgs.statusChange.title')}
        </h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('admin.portal.orgs.statusChange.organization')}</dt>
            <dd className="text-end font-semibold text-slate-800">{org.name}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('admin.portal.orgs.statusChange.current')}</dt>
            <dd className="text-end font-semibold text-slate-800">{t(`admin.portal.orgs.status.${org.status}`)}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <label htmlFor={statusId} className="text-sm font-semibold text-slate-700">
            {t('admin.portal.orgs.statusChange.newStatus')}
          </label>
          <select
            id={statusId}
            value={status}
            onChange={(event) => setStatus(event.target.value as OrganizationStatus)}
            className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"
          >
            {choices.map((value) => (
              <option key={value} value={value}>
                {t(`admin.portal.orgs.status.${value}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-4">
          <label htmlFor={reasonId} className="text-sm font-semibold text-slate-700">
            {t('admin.portal.users.change.reason')}
          </label>
          <textarea
            id={reasonId}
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
            onClick={() => void save()}
            disabled={!canSave}
            className="flex-1 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('admin.portal.users.change.saving') : t('admin.portal.orgs.statusChange.save')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
