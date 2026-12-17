import { describe, expect, it } from 'vitest';
import { patientVisitBucket } from './patient-visit-state';

const now = Date.parse('2026-12-10T10:00:00Z');
const at = (minutesFromNow: number) => new Date(now + minutesFromNow * 60_000).toISOString();

describe('patientVisitBucket', () => {
  it('keeps future and ongoing visits upcoming', () => {
    expect(patientVisitBucket({ status: 'scheduled', scheduled_at: at(60), duration_minutes: 30 }, now)).toBe('upcoming');
    expect(patientVisitBucket({ status: 'confirmed', scheduled_at: at(-10), duration_minutes: 30 }, now)).toBe('upcoming');
    expect(patientVisitBucket({ status: 'in_progress', scheduled_at: at(-20), duration_minutes: 30 }, now)).toBe('upcoming');
  });

  it('shows a past visit with no check-in as missed, never as scheduled', () => {
    expect(patientVisitBucket({ status: 'scheduled', scheduled_at: at(-60 * 24 * 10), duration_minutes: 30 }, now)).toBe('missed');
    expect(patientVisitBucket({ status: 'confirmed', scheduled_at: at(-31), duration_minutes: 30 }, now)).toBe('missed');
    expect(patientVisitBucket({ status: 'no_show', scheduled_at: at(60), duration_minutes: 30 }, now)).toBe('missed');
  });

  it('counts attended visits as completed', () => {
    expect(patientVisitBucket({ status: 'completed', scheduled_at: at(-60), duration_minutes: 30 }, now)).toBe('completed');
    expect(patientVisitBucket({ status: 'in_progress', scheduled_at: at(-90), duration_minutes: 30 }, now)).toBe('completed');
  });

  it('uses 30 minutes when the length is missing', () => {
    expect(patientVisitBucket({ status: 'scheduled', scheduled_at: at(-29), duration_minutes: 0 }, now)).toBe('upcoming');
    expect(patientVisitBucket({ status: 'scheduled', scheduled_at: at(-31), duration_minutes: null }, now)).toBe('missed');
  });

  it('keeps cancelled visits cancelled', () => {
    expect(patientVisitBucket({ status: 'cancelled', scheduled_at: at(60), duration_minutes: 30 }, now)).toBe('cancelled');
  });
});
