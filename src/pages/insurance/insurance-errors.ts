import type { TFunction } from 'i18next';
import { INSURANCE_NO_MEMBERSHIP_MESSAGE } from '../../hooks';

/**
 * QA-330: the insurance pages showed raw database / API errors ("permission denied
 * for table …", "JWT expired", constraint names). People now see a plain message
 * with "Try again"; the raw error goes to the console only.
 * QA-331: the messages are translated (insurance.errors.*).
 */

/** Reasons we expect (our own checks and the database rules from QA-318 / QA-328 / QA-340 / QA-354). */
const KNOWN_REASONS: Array<{ match: string; key: string }> = [
  // Claims first (QA-340 / QA-341): "This claim has already been decided." also contains the pre-auth phrase.
  { match: 'claim has already been decided', key: 'insurance.errors.claimAlreadyDecided' },
  { match: 'can appeal a claim', key: 'insurance.errors.claimAppealNotAllowed' },
  { match: 'already been decided', key: 'insurance.errors.alreadyDecided' },
  { match: 'A reason is required to deny', key: 'insurance.errors.reasonRequired' },
  // QA-640: insurance_save_contact_details.
  { match: 'contact phone is not valid', key: 'insurance.contactDetails.invalid.phone' },
  { match: 'contact email is not valid', key: 'insurance.contactDetails.invalid.email' },
  { match: 'contact website is not valid', key: 'insurance.contactDetails.invalid.website' },
  { match: 'contact hours are too long', key: 'insurance.contactDetails.invalid.hours' },
  { match: 'approved amount must be above 0', key: 'insurance.errors.amountRange' },
  { match: 'too long', key: 'insurance.errors.noteTooLong' },
  { match: 'Say what needs reviewing', key: 'insurance.errors.reviewNoteRequired' },
  { match: 'A note is required to resolve', key: 'insurance.errors.resolveNoteRequired' },
  // QA-354: a resolved alert is final; an alert under investigation can't go back to open.
  { match: 'fraud alert has already been resolved', key: 'insurance.errors.fraudAlreadyResolved' },
  { match: 'fraud alert cannot move from', key: 'insurance.errors.fraudMoveNotAllowed' },
  // QA-604: the amount saved when resolving a fraud alert.
  { match: 'amount saved must be between', key: 'insurance.errors.savingsRange' },
  { match: 'Only insurance members', key: 'insurance.errors.noPermission' },
  { match: 'not found', key: 'insurance.errors.notFound' },
];

const rawText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '');

/** Plain message for a failed page load; logs the raw error. */
export const insuranceLoadErrorMessage = (error: unknown, t: TFunction): string => {
  const raw = rawText(error);
  console.error('[insurance] load failed:', raw);
  if (raw.includes(INSURANCE_NO_MEMBERSHIP_MESSAGE)) return t('insurance.errors.noMembership');
  return t('insurance.errors.loadFailed');
};

/** Plain message for a failed save (decision, status change); logs the raw error. */
export const insuranceActionErrorMessage = (error: unknown, t: TFunction): string => {
  const raw = rawText(error);
  console.error('[insurance] save failed:', raw);
  const known = KNOWN_REASONS.find((reason) => raw.includes(reason.match));
  return t(known ? known.key : 'insurance.errors.saveFailed');
};
