import type { DhaLicenceStatus } from '../types/database';
import { calendarDayKeyInTimeZone, CLINIC_TIME_ZONE } from './i18n-ui';

export const DHA_LICENCE_STATUSES: readonly DhaLicenceStatus[] = ['pending', 'active', 'expired', 'suspended', 'rejected'];

export const isDhaLicenceStatus = (value: unknown): value is DhaLicenceStatus =>
  typeof value === 'string' && (DHA_LICENCE_STATUSES as readonly string[]).includes(value);

/** QA-238: the licence badge shows only when the status is active and the expiry (Dubai date) has not passed. */
export const isDhaLicenceBadgeVisible = (
  status: string | null | undefined,
  expiry: string | null | undefined,
  now: Date = new Date()
) => {
  if (status !== 'active' || !expiry) return false;
  return expiry.slice(0, 10) >= calendarDayKeyInTimeZone(now, CLINIC_TIME_ZONE);
};
