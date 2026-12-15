import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ADMIN_CHANGE_REASON_MAX_LENGTH,
  addOrganizationMember,
  endOrganizationMember,
  useAdminOrganizationMembers,
  type AdminOrganizationMember,
} from '../../hooks';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import type { Organization } from '../../types';
import { adminActionErrorMessage } from './admin-errors';

const MEMBER_KINDS = new Set(['pharmacy', 'insurance']);

/**
 * QA-485: an organization's members. Nothing on the admin side could add a pharmacist to a
 * pharmacy or an insurer's staff to an insurance organization, or end a membership; the
 * portals open only for members. Every add and end needs a reason, saved in the audit log.
 */
export const OrgMembersDialog = ({ org, onClose }: { org: Organization; onClose: () => void }) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const emailId = useId();
  const jobId = useId();
  const reasonId = useId();
  const endReasonId = useId();
  const members = useAdminOrganizationMembers(org.id);
  const canAdd = MEMBER_KINDS.has(org.kind);
  const [email, setEmail] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ending, setEnding] = useState<AdminOrganizationMember | null>(null);
  const [endReason, setEndReason] = useState('');
  const [endError, setEndError] = useState<string | null>(null);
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

  const rows = members.data ?? [];
  const current = rows.filter((member) => member.is_current);
  const past = rows.filter((member) => !member.is_current);
  const date = (value: string | null) => (value ? formatClinicDate(value, i18n.language) : '—');
  const canSubmit = !busy && email.trim() !== '' && jobTitle.trim() !== '' && reason.trim() !== '';

  const run = async (action: () => Promise<void>, onError: (message: string) => void) => {
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      onError(adminActionErrorMessage(caught, t));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setAddError(null);
    setNotice(null);
    void run(async () => {
      await addOrganizationMember(org.id, email, jobTitle, reason);
      setNotice(t('admin.portal.orgs.members.added', { email: email.trim() }));
      setEmail('');
      setJobTitle('');
      setReason('');
      members.refetch();
    }, setAddError);
  };

  const end = () => {
    if (!ending || !endReason.trim() || busy) return;
    const member = ending;
    setEndError(null);
    setNotice(null);
    void run(async () => {
      await endOrganizationMember(org.id, member.user_id, endReason);
      setNotice(t('admin.portal.orgs.members.ended', { name: member.full_name || member.email || '—' }));
      setEnding(null);
      setEndReason('');
      members.refetch();
    }, setEndError);
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-xl rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id={titleId} className="text-lg font-bold text-slate-900">
            {t('admin.portal.orgs.members.title', { name: org.name })}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-200 px-3 py-1 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t('admin.portal.licence.close')}
          </button>
        </div>

        {notice ? (
          <p role="status" className="mt-3 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800">
            {notice}
          </p>
        ) : null}

        <h4 className="mt-4 text-sm font-bold text-slate-700">{t('admin.portal.orgs.members.current')}</h4>
        {members.loading && !members.data ? (
          <p className="mt-2 text-sm text-slate-500">{t('admin.portal.orgs.members.loading')}</p>
        ) : members.error ? (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-3 text-sm text-rose-700">
            {t('admin.portal.orgs.members.loadFailed')}
            <button type="button" onClick={() => members.refetch()} className="font-semibold underline">
              {t('admin.portal.doctors.list.retry')}
            </button>
          </div>
        ) : current.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('admin.portal.orgs.members.none')}</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {current.map((member) => (
              <li key={member.id} className="px-3 py-2 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{member.full_name || '—'}</p>
                    <p className="truncate text-xs text-slate-500" dir="ltr">
                      {member.email ?? '—'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {t('admin.portal.orgs.members.since', { title: member.role_title, date: date(member.starts_at) })}
                    </p>
                  </div>
                  {ending?.id === member.id ? null : (
                    <button
                      type="button"
                      onClick={() => {
                        setEnding(member);
                        setEndReason('');
                        setEndError(null);
                      }}
                      aria-label={t('admin.portal.orgs.members.endFor', { name: member.full_name || member.email || '—' })}
                      className="rounded-lg bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      {t('admin.portal.orgs.members.end')}
                    </button>
                  )}
                </div>
                {ending?.id === member.id ? (
                  <div className="mt-2 space-y-2 rounded-lg bg-slate-50 p-3">
                    <label htmlFor={endReasonId} className="text-xs font-semibold text-slate-700">
                      {t('admin.portal.users.change.reason')}
                    </label>
                    <textarea
                      id={endReasonId}
                      rows={2}
                      maxLength={ADMIN_CHANGE_REASON_MAX_LENGTH}
                      value={endReason}
                      onChange={(event) => setEndReason(event.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                    <p className="text-xs text-slate-500">{t('admin.portal.orgs.members.endNote')}</p>
                    {endError ? (
                      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                        {endError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEnding(null)}
                        disabled={busy}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700"
                      >
                        {t('admin.portal.users.change.cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={end}
                        disabled={busy || !endReason.trim()}
                        className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        {t('admin.portal.orgs.members.confirmEnd')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {past.length ? (
          <>
            <h4 className="mt-4 text-sm font-bold text-slate-700">{t('admin.portal.orgs.members.past')}</h4>
            <ul className="mt-2 space-y-1 text-xs text-slate-500">
              {past.map((member) => (
                <li key={member.id}>
                  {t('admin.portal.orgs.members.pastRow', {
                    name: member.full_name || member.email || '—',
                    date: date(member.ends_at),
                  })}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {canAdd ? (
          <form onSubmit={add} className="mt-5 space-y-3 rounded-xl border border-slate-200 p-4">
            <h4 className="text-sm font-bold text-slate-700">{t('admin.portal.orgs.members.addTitle')}</h4>
            <p className="text-xs text-slate-500">
              {t(org.kind === 'pharmacy' ? 'admin.portal.orgs.members.addHintPharmacy' : 'admin.portal.orgs.members.addHintInsurance')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={emailId} className="text-xs font-semibold text-slate-700">
                  {t('admin.portal.orgs.members.email')}
                </label>
                <input
                  id={emailId}
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor={jobId} className="text-xs font-semibold text-slate-700">
                  {t('admin.portal.orgs.members.jobTitle')}
                </label>
                <input
                  id={jobId}
                  value={jobTitle}
                  maxLength={120}
                  onChange={(event) => setJobTitle(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor={reasonId} className="text-xs font-semibold text-slate-700">
                {t('admin.portal.users.change.reason')}
              </label>
              <textarea
                id={reasonId}
                rows={2}
                maxLength={ADMIN_CHANGE_REASON_MAX_LENGTH}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-slate-400">{t('admin.portal.users.change.reasonHint')}</p>
            </div>
            {addError ? (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {addError}
              </p>
            ) : null}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!canSubmit}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
              >
                {busy ? t('admin.portal.users.change.saving') : t('admin.portal.orgs.members.add')}
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
            {t('admin.portal.orgs.members.otherKinds')}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
};
