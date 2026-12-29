import { describe, expect, it } from 'vitest';
import { pharmacyLicenceState } from './pharmacy-licence-state';

describe('pharmacyLicenceState (QA-638)', () => {
  const today = '2026-12-25';
  const confirmedAt = '2026-12-01T08:00:00Z';

  it.each([
    ['2027-06-01', 'valid'],
    ['2027-01-25', 'valid'],
    ['2027-01-24', 'expiring'],
    ['2026-12-25', 'expiring'],
    ['2026-12-24', 'expired'],
  ])('a confirmed licence valid until %s is %s', (validUntil, state) => {
    expect(pharmacyLicenceState({ confirmedAt, validUntil }, today)).toBe(state);
  });

  it('is never valid when nobody confirmed it or the date is missing', () => {
    expect(pharmacyLicenceState({ confirmedAt: null, validUntil: '2027-06-01' }, today)).toBe('unconfirmed');
    expect(pharmacyLicenceState({ confirmedAt, validUntil: null }, today)).toBe('unconfirmed');
    expect(pharmacyLicenceState({ confirmedAt: undefined, validUntil: undefined }, today)).toBe('unconfirmed');
  });
});
