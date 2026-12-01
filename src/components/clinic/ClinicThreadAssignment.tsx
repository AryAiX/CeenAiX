import { useTranslation } from 'react-i18next';
import { UserCheck } from 'lucide-react';
import type { ClinicInboxStaffMember } from '../../hooks/use-clinic-inbox-staff';
import type { ConversationClinicThread } from '../../lib/messaging';

interface ClinicThreadAssignmentProps {
  thread: ConversationClinicThread;
  currentUserId: string;
  staff: ClinicInboxStaffMember[];
  disabled: boolean;
  onAssign: (staffUserId: string | null) => void;
}

/**
 * CLN-06: who on the clinic side handles a shared inbox thread. Admins and managers assign anyone in
 * the clinic; receptionists can take a thread or hand back their own (the database enforces this).
 */
export function ClinicThreadAssignment({ thread, currentUserId, staff, disabled, onAssign }: ClinicThreadAssignmentProps) {
  const { t } = useTranslation();
  const me = staff.find((member) => member.userId === currentUserId);
  const canAssignOthers = me?.portalRole === 'clinic_admin' || me?.portalRole === 'clinic_manager';
  const assignedName =
    thread.assignedStaffName ??
    staff.find((member) => member.userId === thread.assignedStaffId)?.fullName ??
    (thread.assignedStaffId ? t('messaging.clinicInbox.formerStaff') : null);

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-600" data-testid="clinic-thread-assignment">
      <UserCheck className="h-4 w-4 text-teal-600" aria-hidden="true" />
      <span className="font-semibold text-gray-700">{t('messaging.clinicInbox.sharedWith', { clinic: thread.facilityName })}</span>
      {canAssignOthers ? (
        <label className="flex items-center gap-1">
          <span>{t('messaging.clinicInbox.assignedTo')}</span>
          <select
            value={thread.assignedStaffId ?? ''}
            disabled={disabled}
            onChange={(event) => onAssign(event.target.value || null)}
            className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500"
          >
            <option value="">{t('messaging.clinicInbox.unassigned')}</option>
            {thread.assignedStaffId && !staff.some((member) => member.userId === thread.assignedStaffId) ? (
              <option value={thread.assignedStaffId}>{assignedName}</option>
            ) : null}
            {staff.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.userId === currentUserId
                  ? t('messaging.clinicInbox.me', { name: member.fullName ?? '' })
                  : member.fullName ?? t('messaging.clinicInbox.formerStaff')}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <span>
            {assignedName
              ? t('messaging.clinicInbox.assignedToName', { name: assignedName })
              : t('messaging.clinicInbox.unassigned')}
          </span>
          {thread.assignedStaffId === currentUserId ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAssign(null)}
              className="rounded-lg border border-gray-200 px-2 py-1 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              {t('messaging.clinicInbox.release')}
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onAssign(currentUserId)}
              className="rounded-lg bg-teal-600 px-2 py-1 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {t('messaging.clinicInbox.takeThread')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
