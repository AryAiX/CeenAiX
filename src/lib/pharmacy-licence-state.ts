/** Days before the expiry date when a licence counts as "expires soon": the same as the admin pages. */
export const LICENCE_EXPIRING_DAYS = 30;

export type PharmacyLicenceState = 'expired' | 'unconfirmed' | 'expiring' | 'valid';

/**
 * QA-638 (B-P09): the state of a pharmacy licence from the check a super admin recorded (QA-623).
 * A number nobody confirmed is "not confirmed", whatever its date says. Dates are Dubai days
 * (YYYY-MM-DD); the expiry day itself still counts as valid.
 */
export function pharmacyLicenceState(
  licence: { confirmedAt: string | null | undefined; validUntil: string | null | undefined },
  todayKey: string
): PharmacyLicenceState {
  if (!licence.confirmedAt || !licence.validUntil) return 'unconfirmed';
  const expiry = licence.validUntil.slice(0, 10);
  if (expiry < todayKey) return 'expired';
  const soon = new Date(`${todayKey}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + LICENCE_EXPIRING_DAYS);
  return expiry <= soon.toISOString().slice(0, 10) ? 'expiring' : 'valid';
}
