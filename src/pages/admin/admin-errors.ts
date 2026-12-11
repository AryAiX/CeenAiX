import type { TFunction } from 'i18next';
import { AdminChangeNotSavedError } from '../../hooks';

/**
 * Plain, translated messages for admin saves. The raw error goes to the console only.
 * QA-472: reasons from admin_update_user_role / admin_update_user_account_status.
 * QA-484: reasons from admin_update_organization_status.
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
