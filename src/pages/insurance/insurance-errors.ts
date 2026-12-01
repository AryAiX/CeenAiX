import { INSURANCE_NO_MEMBERSHIP_MESSAGE } from '../../hooks';

/**
 * QA-330: the insurance pages showed raw database / API errors ("permission denied
 * for table …", "JWT expired", constraint names). People now see a plain message
 * with "Try again"; the raw error goes to the console only.
 */

export const INSURANCE_LOAD_FAILED_MESSAGE = 'Could not load the insurance portal. Try again.';
export const INSURANCE_NO_MEMBERSHIP_PLAIN_MESSAGE =
  "Your account isn't linked to an active insurance organisation. Ask your administrator to add you.";
export const INSURANCE_SAVE_FAILED_MESSAGE = 'Could not save the change. Try again.';

/** Reasons we expect (our own checks and the database rules from QA-318 / QA-328), in plain words. */
const KNOWN_REASONS: Array<{ match: string; message: string }> = [
  {
    match: 'already been decided',
    message: 'This pre-authorization has already been decided. Refresh the page to see the latest.',
  },
  { match: 'A reason is required to deny', message: 'A reason is required to deny.' },
  {
    match: 'approved amount must be above 0',
    message: 'The approved amount must be above 0 and at most the requested amount.',
  },
  { match: 'too long', message: 'The note is too long (1,000 characters at most).' },
  { match: 'Say what needs reviewing', message: 'Say what needs reviewing.' },
  { match: 'A note is required to resolve', message: 'A note is required to resolve a fraud alert.' },
  { match: 'Only insurance members', message: "You don't have permission to make this change." },
  { match: 'not found', message: 'This item no longer exists. Refresh the page.' },
];

const rawText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '');

/** Plain message for a failed page load; logs the raw error. */
export const insuranceLoadErrorMessage = (error: unknown): string => {
  const raw = rawText(error);
  console.error('[insurance] load failed:', raw);
  if (raw.includes(INSURANCE_NO_MEMBERSHIP_MESSAGE)) return INSURANCE_NO_MEMBERSHIP_PLAIN_MESSAGE;
  return INSURANCE_LOAD_FAILED_MESSAGE;
};

/** Plain message for a failed save (decision, status change); logs the raw error. */
export const insuranceActionErrorMessage = (error: unknown, fallback: string = INSURANCE_SAVE_FAILED_MESSAGE): string => {
  const raw = rawText(error);
  console.error('[insurance] save failed:', raw);
  const known = KNOWN_REASONS.find((reason) => raw.includes(reason.match));
  return known ? known.message : fallback;
};
