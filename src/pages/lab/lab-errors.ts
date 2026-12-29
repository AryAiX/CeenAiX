import type { TFunction } from 'i18next';

/**
 * Plain, translated messages for lab saves. The raw error goes to the console only.
 * QA-383: reasons from lab_mark_critical_value_notified.
 * QA-396: reasons from lab_release_order.
 * QA-424: reasons from lab_log_qc_run; QA-425: from lab_review_qc_failure.
 * QA-415: reasons from lab_record_item_result; QA-416: the released-results lock.
 * QA-608: the result instrument check (lab_order_items_check_equipment).
 * QA-406: reasons from lab_reject_order (before the general "too long" / "not found").
 */
const KNOWN_REASONS: Array<{ match: string; key: string }> = [
  { match: 'Run a passing QC on this instrument', key: 'lab.errors.onlineNeedsPassedQc' },
  { match: 'Maintenance reason is required', key: 'lab.errors.maintenanceReasonRequired' },
  { match: 'The name of who does the maintenance is too long', key: 'lab.errors.performedByTooLong' },
  { match: 'The expected return must be in the future', key: 'lab.errors.returnInPast' },
  { match: 'This report is released and can no longer be changed', key: 'lab.errors.reportReleased' },
  { match: 'Enter the impression before signing', key: 'lab.errors.impressionRequired' },
  { match: 'This imaging step is not allowed', key: 'lab.errors.imagingStepNotAllowed' },
  { match: 'The report text is too long', key: 'lab.errors.reportTooLong' },
  { match: 'A report can only be written once', key: 'lab.errors.reportNotReady' },
  { match: 'This QC failure was already reviewed', key: 'lab.errors.qcAlreadyReviewed' },
  { match: 'Describe the corrective action', key: 'lab.errors.qcNotesRequired' },
  { match: 'The notes are too long', key: 'lab.errors.qcNotesTooLong' },
  { match: "Choose one of your lab's instruments", key: 'lab.errors.qcUnknownInstrument' },
  { match: 'This instrument is not online', key: 'lab.errors.instrumentNotOnline' },
  { match: 'Only staff of the lab doing this test', key: 'lab.errors.noPermission' },
  { match: 'Enter the QC lot, level and result', key: 'lab.errors.qcFieldsRequired' },
  { match: 'A QC field is too long', key: 'lab.errors.qcFieldTooLong' },
  { match: 'Results of a released order', key: 'lab.errors.resultsLocked' },
  { match: 'Enter a result value', key: 'lab.errors.resultValueRequired' },
  { match: 'Lab item not found or not assigned to your lab', key: 'lab.errors.resultNotOwned' },
  { match: 'Only orders without results can be rejected', key: 'lab.errors.rejectHasResults' },
  { match: 'Give a reason for rejecting', key: 'lab.errors.rejectReasonRequired' },
  { match: 'Only new imaging orders can be rejected', key: 'lab.errors.imagingRejectNotNew' },
  { match: 'The reason is too long', key: 'lab.errors.reasonTooLong' },
  { match: 'Tell the doctor about the critical value', key: 'lab.errors.criticalBeforeRelease' },
  { match: 'already been reviewed by the doctor', key: 'lab.errors.orderReviewed' },
  { match: 'do not have results yet', key: 'lab.errors.testsNotResulted' },
  { match: 'already been marked as notified', key: 'lab.errors.criticalAlreadyNotified' },
  // QA-641: lab_set_imaging_viewer_link.
  { match: 'viewer link is not valid', key: 'lab.viewerLink.errorInvalid' },
  { match: 'must start with an allowed address', key: 'lab.viewerLink.errorAddress' },
  { match: 'viewer link has a login token', key: 'lab.viewerLink.errorToken' },
  { match: 'viewer link has patient details', key: 'lab.viewerLink.errorPatient' },
  { match: 'Say who was told', key: 'lab.errors.notifiedToRequired' },
  { match: 'too long', key: 'lab.errors.notifiedToTooLong' },
  { match: 'Only lab members', key: 'lab.errors.noPermission' },
  { match: 'not found', key: 'lab.errors.notFound' },
];

const rawText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '');

/** Plain message for a failed save; logs the raw error. */
export const labActionErrorMessage = (error: unknown, t: TFunction): string => {
  const raw = rawText(error);
  console.error('[lab] save failed:', raw);
  const known = KNOWN_REASONS.find((reason) => raw.includes(reason.match));
  return t(known ? known.key : 'lab.errors.saveFailed');
};
