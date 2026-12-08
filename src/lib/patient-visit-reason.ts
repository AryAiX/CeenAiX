import type { TFunction } from 'i18next';

/**
 * The four reason boxes on the booking screen save an English value (the price check reads it).
 * Patient pages show those values in Arabic with the booking screen's own words; English pages and
 * anything the patient typed stay exactly as saved.
 */
const REASON_LABEL_KEYS: Record<string, string> = {
  'Check-up': 'patientUi.book.reasons.checkup',
  'Follow-up Visit': 'patientUi.book.reasons.followUp',
  'New symptom': 'patientUi.book.reasons.newSymptom',
  'Prescription refill': 'patientUi.book.reasons.refill',
};

export function patientVisitReasonLabel(t: TFunction, language: string | undefined, part: string): string {
  const key = REASON_LABEL_KEYS[part.trim()];
  if (!key || !(language ?? '').startsWith('ar')) return part;
  return t(key, { defaultValue: part });
}

/** A whole saved reason line ("Check-up, sore knee"), each known part shown in the page language. */
export function patientVisitReasonLine(t: TFunction, language: string | undefined, reason: string): string {
  if (!(language ?? '').startsWith('ar')) return reason;
  return reason
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => patientVisitReasonLabel(t, language, part))
    .join('، ');
}
