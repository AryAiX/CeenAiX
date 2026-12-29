import type { TFunction } from 'i18next';
import { AdminChangeNotSavedError } from '../../hooks';

/**
 * Plain, translated messages for admin saves. The raw error goes to the console only.
 * QA-472: reasons from admin_update_user_role / admin_update_user_account_status.
 * QA-484: reasons from admin_update_organization_status.
 * QA-485: reasons from admin_add_organization_member / admin_end_organization_member.
 * QA-488: reasons from admin_update_organization_details.
 * QA-493: reasons from admin_onboard_clinic.
 * QA-494: reasons from admin_set_clinic_status / admin_link_doctor_to_clinic.
 * QA-502: reasons from admin_record_incident / admin_update_incident.
 * QA-509: reasons from admin_set_insurance_plan_active / admin_upsert_insurance_plan.
 * QA-510: reasons from admin_upsert_insurance_plan (plan form).
 * QA-639: reasons from admin_save_insurance_plan (plan form with the tier).
 */
const KNOWN_REASONS: Array<{ match: string; key: string }> = [
  { match: 'A reason is required', key: 'admin.portal.errors.reasonRequired' },
  { match: 'The reason is too long', key: 'admin.portal.errors.reasonTooLong' },
  { match: 'You cannot change your own admin role', key: 'admin.portal.errors.ownRole' },
  { match: 'You cannot suspend your own admin account', key: 'admin.portal.errors.ownSuspend' },
  { match: 'The user already has this role', key: 'admin.portal.errors.sameRole' },
  { match: 'The account already has this status', key: 'admin.portal.errors.sameStatus' },
  { match: 'User profile not found', key: 'admin.portal.errors.userNotFound' },
  { match: 'Organization not found', key: 'admin.portal.errors.orgNotFound' },
  { match: 'The organization already has this status', key: 'admin.portal.errors.sameOrgStatus' },
  { match: 'A job title is required', key: 'admin.portal.errors.titleRequired' },
  { match: 'The job title is too long', key: 'admin.portal.errors.titleTooLong' },
  { match: 'Members can be added to pharmacy and insurance', key: 'admin.portal.errors.membersKind' },
  { match: 'No user has this email', key: 'admin.portal.errors.noUserWithEmail' },
  { match: "This user's account is not active", key: 'admin.portal.errors.memberNotActive' },
  { match: 'role does not match the organization type', key: 'admin.portal.errors.memberRoleMismatch' },
  { match: 'This user is already a member', key: 'admin.portal.errors.alreadyMember' },
  { match: 'This user is not a member', key: 'admin.portal.errors.notMember' },
  { match: 'This membership has already ended', key: 'admin.portal.errors.membershipEnded' },
  { match: 'Organization name is required', key: 'admin.portal.errors.orgNameRequired' },
  { match: 'A field is too long', key: 'admin.portal.errors.fieldTooLong' },
  { match: 'The contact email is not valid', key: 'admin.portal.errors.contactEmailInvalid' },
  { match: 'Nothing was changed', key: 'admin.portal.errors.nothingChanged' },
  { match: 'not a clinic account', key: 'admin.portal.errors.clinicAdminNotClinic' },
  { match: 'The clinic admin account is not active', key: 'admin.portal.errors.clinicAdminInactive' },
  { match: 'The clinic already has this status', key: 'admin.portal.errors.sameClinicStatus' },
  { match: 'already linked to this clinic', key: 'admin.portal.errors.alreadyLinked' },
  { match: "The doctor's account is not active", key: 'admin.portal.errors.doctorInactive' },
  { match: 'Clinic facility not found', key: 'admin.portal.errors.clinicNotFound' },
  { match: 'Doctor profile not found', key: 'admin.portal.errors.doctorNotFound' },
  { match: 'An incident title is required', key: 'admin.portal.errors.incidentTitleRequired' },
  { match: 'The incident title is too long', key: 'admin.portal.errors.incidentTitleTooLong' },
  { match: 'An incident summary is required', key: 'admin.portal.errors.incidentSummaryRequired' },
  { match: 'The incident summary is too long', key: 'admin.portal.errors.incidentSummaryTooLong' },
  { match: 'Unknown incident severity', key: 'admin.portal.errors.incidentSeverity' },
  { match: 'Unknown incident status', key: 'admin.portal.errors.incidentStatus' },
  { match: 'The detection time is in the future', key: 'admin.portal.errors.incidentFuture' },
  { match: 'Affected records cannot be negative', key: 'admin.portal.errors.incidentAffected' },
  // QA-641: admin_set_lab_viewer_address.
  { match: 'viewer address is not valid', key: 'admin.portal.viewerAddresses.invalid' },
  { match: 'Laboratory not found', key: 'admin.portal.viewerAddresses.errorNoLab' },
  { match: 'Incident not found', key: 'admin.portal.errors.incidentNotFound' },
  { match: 'The plan already has this status', key: 'admin.portal.errors.samePlanStatus' },
  { match: 'Use Activate or Deactivate', key: 'admin.portal.errors.planStatusByButton' },
  { match: 'Insurance plan not found', key: 'admin.portal.errors.planNotFound' },
  // QA-640: admin_set_insurer_company_link.
  { match: 'Choose an active insurer', key: 'admin.portal.insurerLinks.errorNotActive' },
  { match: 'No plan has this insurer name', key: 'admin.portal.insurerLinks.errorNoPlan' },
  { match: 'Plan name is required', key: 'admin.portal.errors.planNameRequired' },
  { match: 'Provider company is required', key: 'admin.portal.errors.planProviderRequired' },
  { match: 'Co-pay percentage must be between 0 and 100', key: 'admin.portal.plans.form.coPayInvalid' },
  { match: 'Unknown plan tier', key: 'admin.portal.errors.planTierUnknown' },
  { match: 'Only super_admin users', key: 'admin.portal.errors.noPermission' },
];

const rawText = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message ?? '');
  }
  return String(error ?? '');
};

/** Plain message for a failed admin save; logs the raw error. */
export const adminActionErrorMessage = (error: unknown, t: TFunction): string => {
  const raw = rawText(error);
  console.error('[admin] save failed:', raw);
  if (error instanceof AdminChangeNotSavedError) return t('admin.portal.errors.notSaved');
  const known = KNOWN_REASONS.find((reason) => raw.includes(reason.match));
  return t(known ? known.key : 'admin.portal.errors.saveFailed');
};
