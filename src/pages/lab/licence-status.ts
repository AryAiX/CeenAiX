import { clinicTodayKey } from '../../lib/clinic-booking-time';

export type LicenceStatus = 'missing' | 'unknown' | 'expired' | 'expiring' | 'valid';

/** Days before the expiry date when a licence counts as "expires soon". */
export const LICENCE_WARNING_DAYS = 30;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * The last valid day ("YYYY-MM-DD") of a recorded expiry: "2027-03-31", or a month such as
 * "Dec 2026" / "December 2026" (valid to the end of that month). Null when it can't be read.
 */
export const licenceLastValidDay = (expiry: string): string | null => {
  const text = expiry.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const monthYear = /^([a-z]+)\.?\s+(\d{4})$/i.exec(text);
  if (monthYear) {
    const month = MONTHS.indexOf(monthYear[1].slice(0, 3).toLowerCase());
    if (month < 0) return null;
    const year = Number(monthYear[2]);
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return `${year}-${pad(month + 1)}-${pad(lastDay)}`;
  }
  return null;
};

const addDays = (dayKey: string, days: number) => {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/**
 * QA-455: the DHA licences always showed "✅ Valid". The status now comes from the recorded
 * expiry, in Dubai time.
 */
export const licenceStatus = (expiry: string | null | undefined, todayKey: string = clinicTodayKey()): LicenceStatus => {
  if (!expiry?.trim()) return 'missing';
  const lastValidDay = licenceLastValidDay(expiry);
  if (!lastValidDay) return 'unknown';
  if (lastValidDay < todayKey) return 'expired';
  if (lastValidDay <= addDays(todayKey, LICENCE_WARNING_DAYS)) return 'expiring';
  return 'valid';
};
