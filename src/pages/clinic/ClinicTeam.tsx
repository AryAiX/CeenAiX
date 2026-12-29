import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Copy, UserPlus } from 'lucide-react';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import {
  CLINIC_STAFF_ROLES,
  cancelClinicInvite,
  clinicInviteLink,
  clinicStaffErrorKey,
  createClinicInvite,
  loadClinicInvites,
  loadClinicStaff,
  setClinicStaffActive,
  setClinicStaffRole,
  type ClinicStaffInvite,
  type ClinicStaffMember,
  type ClinicStaffRole,
  type CreatedClinicInvite,
} from '../../lib/clinic-staff';

const K = 'clinicTeam';

/**
 * QA-620 (B-C04): the clinic admin's team page. Invite a manager, receptionist or admin with a
 * single-use link (72 hours), change roles, deactivate (signs the person out at once) and cancel
 * or renew invites. The database enforces every rule; a non-admin gets "only a clinic admin".
 */
export default function ClinicTeam() {
  const { t, i18n } = useTranslation();
  const [staff, setStaff] = useState<ClinicStaffMember[] | null>(null);
  const [invites, setInvites] = useState<ClinicStaffInvite[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState<{ email: string; fullName: string; role: ClinicStaffRole } | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState<ClinicStaffMember | null>(null);

  const when = useCallback(
    (iso: string) => ({ date: formatClinicDate(iso, i18n.language), time: formatClinicTime(iso, i18n.language) }),
    [i18n.language]
  );

  const reload = useCallback(async () => {
    try {
      const [members, invitations] = await Promise.all([loadClinicStaff(), loadClinicInvites()]);
      setStaff(members);
      setInvites(invitations);
      setLoadError(null);
    } catch (caught) {
      console.error('[clinic] team load failed:', caught);
      setLoadError(t(clinicStaffErrorKey(caught)));
    }
  }, [t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async (id: string, action: () => Promise<void>, done: string) => {
    setBusyId(id);
    setActionError(null);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      await reload();
    } catch (caught) {
      console.error('[clinic] team change failed:', caught);
      setActionError(t(clinicStaffErrorKey(caught)));
    } finally {
      setBusyId(null);
    }
  };

  const roleLabel = (role: ClinicStaffRole) => t(`${K}.roles.${role}`);
  const memberName = (member: ClinicStaffMember) => member.fullName || member.email || t(`${K}.noName`);

  if (loadError && !staff) {
    return (
      <div className="p-4 md:p-6">
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 md:p-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t(`${K}.title`)}</h2>
            <p className="mt-1 text-sm text-slate-500">{t(`${K}.intro`)}</p>
          </div>
          <button
            type="button"
            onClick={() => setInviteOpen({ email: '', fullName: '', role: 'clinic_receptionist' })}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
          >
            <UserPlus size={16} aria-hidden="true" />
            {t(`${K}.invite`)}
          </button>
        </div>
        {notice ? <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p> : null}
        {actionError ? <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</p> : null}

        {!staff ? (
          <p className="mt-4 text-sm text-slate-500">{t(`${K}.loading`)}</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">{t(`${K}.membersCaption`)}</caption>
              <thead>
                <tr className="border-b border-slate-200 text-start text-xs font-semibold uppercase text-slate-500 rtl:normal-case">
                  <th scope="col" className="py-2 text-start">{t(`${K}.colName`)}</th>
                  <th scope="col" className="py-2 text-start">{t(`${K}.colRole`)}</th>
                  <th scope="col" className="py-2 text-start">{t(`${K}.colStatus`)}</th>
                  <th scope="col" className="py-2 text-end">{t(`${K}.colActions`)}</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((member) => (
                  <tr key={member.memberId} data-testid={`team-member-${member.memberId}`} className="border-b border-slate-100 last:border-0">
                    <td className="py-3">
                      <span className="block font-semibold text-slate-900">
                        {memberName(member)}
                        {member.isMe ? <span className="text-xs font-normal text-slate-500"> {t(`${K}.you`)}</span> : null}
                      </span>
                      {member.email ? <span className="block text-xs text-slate-500" dir="ltr">{member.email}</span> : null}
                    </td>
                    <td className="py-3">
                      {member.isMe || !member.isActive ? (
                        <span>{roleLabel(member.role)}</span>
                      ) : (
                        <select
                          aria-label={t(`${K}.roleFor`, { name: memberName(member) })}
                          value={member.role}
                          disabled={busyId === member.memberId}
                          onChange={(event) =>
                            void run(
                              member.memberId,
                              () => setClinicStaffRole(member.memberId, event.target.value as ClinicStaffRole),
                              t(`${K}.roleChanged`, { name: memberName(member), role: roleLabel(event.target.value as ClinicStaffRole) })
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm"
                        >
                          {CLINIC_STAFF_ROLES.map((role) => (
                            <option key={role} value={role}>{roleLabel(role)}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${member.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                        {member.isActive ? t(`${K}.active`) : t(`${K}.inactive`)}
                      </span>
                    </td>
                    <td className="py-3 text-end">
                      {member.isMe ? null : member.isActive ? (
                        <button
                          type="button"
                          disabled={busyId === member.memberId}
                          onClick={() => setConfirmDeactivate(member)}
                          className="rounded-lg border border-red-200 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                        >
                          {t(`${K}.deactivate`)}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === member.memberId}
                          onClick={() =>
                            void run(member.memberId, () => setClinicStaffActive(member.memberId, true), t(`${K}.reactivated`, { name: memberName(member) }))
                          }
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        >
                          {t(`${K}.reactivate`)}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-base font-bold text-slate-900">{t(`${K}.invitesTitle`)}</h3>
        <p className="mt-1 text-sm text-slate-500">{t(`${K}.invitesIntro`)}</p>
        {invites.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">{t(`${K}.noInvites`)}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {invites.map((invite) => (
              <li key={invite.id} data-testid={`team-invite-${invite.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <span className="block font-semibold text-slate-900" dir="ltr">{invite.email}</span>
                  <span className="block text-xs text-slate-500">
                    {roleLabel(invite.role)}
                    {' · '}
                    {invite.status === 'pending'
                      ? t(`${K}.status.pending`, when(invite.expiresAt))
                      : invite.status === 'accepted' && invite.acceptedAt
                        ? t(`${K}.status.accepted`, when(invite.acceptedAt))
                        : t(`${K}.status.${invite.status}`)}
                  </span>
                </div>
                <div className="flex gap-2">
                  {invite.status === 'pending' || invite.status === 'expired' ? (
                    <button
                      type="button"
                      onClick={() => setInviteOpen({ email: invite.email, fullName: invite.fullName ?? '', role: invite.role })}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {t(`${K}.newLink`)}
                    </button>
                  ) : null}
                  {invite.status === 'pending' ? (
                    <button
                      type="button"
                      disabled={busyId === invite.id}
                      onClick={() => void run(invite.id, () => cancelClinicInvite(invite.id), t(`${K}.cancelled`, { email: invite.email }))}
                      className="rounded-lg border border-red-200 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                    >
                      {t(`${K}.cancelInvite`)}
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {inviteOpen ? (
        <InviteDialog
          initial={inviteOpen}
          onClose={() => setInviteOpen(null)}
          onCreated={() => void reload()}
        />
      ) : null}
      {confirmDeactivate ? (
        <ConfirmDialog
          title={t(`${K}.deactivateTitle`, { name: memberName(confirmDeactivate) })}
          body={t(`${K}.deactivateBody`)}
          confirmLabel={t(`${K}.deactivate`)}
          onCancel={() => setConfirmDeactivate(null)}
          onConfirm={() => {
            const member = confirmDeactivate;
            setConfirmDeactivate(null);
            void run(member.memberId, () => setClinicStaffActive(member.memberId, false), t(`${K}.deactivated`, { name: memberName(member) }));
          }}
        />
      ) : null}
    </div>
  );
}

const useEscape = (onClose: () => void) => {
  const ref = useRef(onClose);
  useEffect(() => {
    ref.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') ref.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
};

const ConfirmDialog = ({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  useEscape(onCancel);
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="w-full max-w-sm rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{title}</h3>
        <p className="mt-2 text-sm text-slate-600">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${K}.keep`)}
          </button>
          <button type="button" onClick={onConfirm} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

const InviteDialog = ({
  initial,
  onClose,
  onCreated,
}: {
  initial: { email: string; fullName: string; role: ClinicStaffRole };
  onClose: () => void;
  onCreated: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const emailId = useId();
  const nameId = useId();
  const roleId = useId();
  const linkId = useId();
  const [email, setEmail] = useState(initial.email);
  const [fullName, setFullName] = useState(initial.fullName);
  const [role, setRole] = useState<ClinicStaffRole>(initial.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedClinicInvite | null>(null);
  const [copied, setCopied] = useState(false);
  useEscape(onClose);

  const link = created ? clinicInviteLink(created.token) : '';
  const field = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-teal-400 focus:outline-none';

  const submit = async () => {
    if (busy || email.trim() === '') return;
    setBusy(true);
    setError(null);
    try {
      setCreated(await createClinicInvite({ email, fullName, role }));
      onCreated();
    } catch (caught) {
      console.error('[clinic] invite failed:', caught);
      setError(t(clinicStaffErrorKey(caught)));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${K}.inviteTitle`)}</h3>
        {created ? (
          <>
            <p className="mt-2 text-sm text-slate-600">
              {t(`${K}.linkReady`, {
                email: email.trim().toLowerCase(),
                date: formatClinicDate(created.expiresAt, i18n.language),
                time: formatClinicTime(created.expiresAt, i18n.language),
              })}
            </p>
            <label htmlFor={linkId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.linkLabel`)}</label>
            <input id={linkId} readOnly value={link} dir="ltr" onFocus={(event) => event.target.select()} className={field} />
            <p className="mt-2 text-xs font-semibold text-amber-700">{t(`${K}.linkOnce`)}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <Copy size={14} aria-hidden="true" />
                {copied ? t(`${K}.copied`) : t(`${K}.copy`)}
              </button>
              <button type="button" onClick={onClose} className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700">
                {t(`${K}.done`)}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">{t(`${K}.inviteIntro`)}</p>
            <label htmlFor={emailId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.emailLabel`)}</label>
            <input id={emailId} type="email" value={email} maxLength={254} dir="ltr" onChange={(event) => setEmail(event.target.value)} className={field} />
            <label htmlFor={nameId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.nameLabel`)}</label>
            <input id={nameId} value={fullName} maxLength={120} onChange={(event) => setFullName(event.target.value)} className={field} />
            <label htmlFor={roleId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.roleLabel`)}</label>
            <select id={roleId} value={role} onChange={(event) => setRole(event.target.value as ClinicStaffRole)} className={field}>
              {CLINIC_STAFF_ROLES.map((option) => (
                <option key={option} value={option}>{t(`${K}.roles.${option}`)}</option>
              ))}
            </select>
            <p className="mt-2 text-xs text-slate-500">{t(`${K}.workEmailHint`)}</p>
            {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                {t(`${K}.cancel`)}
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || email.trim() === ''}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
              >
                {busy ? t(`${K}.creating`) : t(`${K}.createLink`)}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
};
