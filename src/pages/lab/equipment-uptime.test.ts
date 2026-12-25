import { describe, expect, it } from 'vitest';
import { formatUptimePercent, isPartialPeriod } from './equipment-uptime';

describe('equipment uptime helpers (QA-627, B-L05)', () => {
  it('formats the percent with one decimal, in Arabic digits in Arabic', () => {
    expect(formatUptimePercent(97.5, 'en')).toBe('97.5');
    expect(formatUptimePercent(100, 'en')).toBe('100.0');
    expect(formatUptimePercent(97.5, 'ar')).toBe('٩٧٫٥');
  });

  it('knows when the log covers less than the whole 30 days', () => {
    expect(isPartialPeriod({ equipmentId: 'a', uptimePercent: 90, trackedSince: '', trackedHours: 720 })).toBe(false);
    expect(isPartialPeriod({ equipmentId: 'a', uptimePercent: 90, trackedSince: '', trackedHours: 48 })).toBe(true);
  });
});
