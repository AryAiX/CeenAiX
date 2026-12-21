import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { patientVisitReasonLabel, patientVisitReasonLine } from './patient-visit-reason';

const ar: Record<string, string> = {
  'patientUi.book.reasons.checkup': 'فحص دوري',
  'patientUi.book.reasons.followUp': 'زيارة متابعة',
};
const t = ((key: string, opts?: { defaultValue?: string }) => ar[key] ?? opts?.defaultValue ?? key) as unknown as TFunction;

describe('patient visit reason', () => {
  it('shows the booking box names in Arabic only', () => {
    expect(patientVisitReasonLabel(t, 'ar', 'Check-up')).toBe('فحص دوري');
    expect(patientVisitReasonLabel(t, 'en', 'Follow-up Visit')).toBe('Follow-up Visit');
    expect(patientVisitReasonLabel(t, 'ar', 'sore knee')).toBe('sore knee');
  });

  it('keeps typed text and English lines as saved', () => {
    expect(patientVisitReasonLine(t, 'ar', 'Check-up, Follow-up Visit, sore knee')).toBe('فحص دوري، زيارة متابعة، sore knee');
    expect(patientVisitReasonLine(t, 'en', 'Check-up, sore knee')).toBe('Check-up, sore knee');
  });
});
