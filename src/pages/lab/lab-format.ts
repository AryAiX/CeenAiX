import type { TFunction } from 'i18next';
import { formatClinicTime } from '../../lib/clinic-booking-time';
import { CLINIC_TIME_ZONE, dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';

/**
 * QA-404: lab dates and times in Dubai time and the page language (they used the
 * browser's locale and time zone).
 */
export const formatLabDayMonth = (value: string | null | undefined, language: string): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(resolveLocale(language), {
    ...dateTimeFormatWithNumerals(language, { day: 'numeric', month: 'short' }),
    timeZone: CLINIC_TIME_ZONE,
  }).format(date);
};

export const formatLabTime = (value: string | null | undefined, language: string): string => {
  if (!value) return '—';
  if (Number.isNaN(new Date(value).getTime())) return '—';
  return formatClinicTime(value, language);
};

/** Turnaround time: minutes under an hour, otherwise hours with one decimal. */
export const formatLabTat = (minutes: number | null | undefined, t: TFunction): string => {
  if (typeof minutes !== 'number') return '—';
  if (minutes < 60) return t('lab.format.minutes', { value: minutes });
  return t('lab.format.hours', { value: Math.round((minutes / 60) * 10) / 10 });
};

/** "40F" / "٤٠ · أنثى". */
export const formatLabAgeGender = (age: number | null, gender: string | null, t: TFunction): string => {
  const genderKey = gender?.toLowerCase().startsWith('f') ? 'female' : gender?.toLowerCase().startsWith('m') ? 'male' : null;
  const genderText = genderKey ? t(`lab.format.gender.${genderKey}`) : '';
  if (age && genderText) return t('lab.format.ageGender', { age, gender: genderText });
  if (age) return t('lab.format.age', { age });
  if (genderText) return genderText;
  return '—';
};
