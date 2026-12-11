import i18n, { type TFunction } from 'i18next';
import type { PatientVisitBucket } from './patient-visit-state';

export const CLINIC_TIME_ZONE = 'Asia/Dubai';

export const calendarDayKeyInTimeZone = (value: Date | string, timeZone: string) => {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((part) => part.type === 'year')?.value ?? '0000';
  const month = parts.find((part) => part.type === 'month')?.value ?? '00';
  const day = parts.find((part) => part.type === 'day')?.value ?? '00';

  return `${year}-${month}-${day}`;
};

export const isSameCalendarDayInTimeZone = (value: Date | string, reference: Date, timeZone = CLINIC_TIME_ZONE) =>
  calendarDayKeyInTimeZone(value, timeZone) === calendarDayKeyInTimeZone(reference, timeZone);

/** Inclusive UTC instants for the clinic calendar day (UAE is fixed UTC+4). */
export const clinicDayUtcBounds = (reference: Date = new Date(), timeZone = CLINIC_TIME_ZONE) => {
  const dayKey = calendarDayKeyInTimeZone(reference, timeZone);
  return {
    startIso: new Date(`${dayKey}T00:00:00+04:00`).toISOString(),
    endIso: new Date(`${dayKey}T23:59:59.999+04:00`).toISOString(),
  };
};

export const formatRelativeTime = (t: TFunction, value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const diffMs = Date.now() - date.getTime();
  // For future timestamps (notifications scheduled ahead, etc.) clamp to "1m ago"
  // rather than reporting nonsense like "-5h ago"
  const diffMinutes = Math.max(1, Math.round(Math.abs(diffMs) / 60000));

  if (diffMinutes < 60) {
    return t('shared.time.minutesAgo', { count: diffMinutes, value: formatLocaleDigits(diffMinutes, i18n.language) });
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return t('shared.time.hoursAgo', { count: diffHours, value: formatLocaleDigits(diffHours, i18n.language) });
  }

  const diffDays = Math.floor(diffHours / 24);
  return t('shared.time.daysAgo', { count: diffDays, value: formatLocaleDigits(diffDays, i18n.language) });
};

export const appointmentTypeLabel = (t: TFunction, value: 'in_person' | 'virtual') =>
  value === 'in_person' ? t('shared.appointmentType.inPerson') : t('shared.appointmentType.virtual');

export const appointmentStatusLabel = (t: TFunction, status: string) => {
  const key = `shared.appointmentStatus.${status}`;
  const label = t(key);
  return label === key ? status.replace(/_/g, ' ') : label;
};

/**
 * Patient pages: a visit that is happening now reads "جارٍ الآن" in Arabic.
 * Every other status, and all English, is the same as `appointmentStatusLabel`.
 */
export const patientAppointmentStatusLabel = (t: TFunction, status: string) =>
  status === 'in_progress' ? t('patient.appointments.statusInProgress') : appointmentStatusLabel(t, status);

/** The status word a patient sees for a visit: a past visit nobody checked in reads "Missed", not "Scheduled". */
export const patientVisitStatusLabel = (t: TFunction, bucket: PatientVisitBucket, status: string) =>
  bucket === 'missed'
    ? t('patient.appointments.statusMissed')
    : bucket === 'completed'
      ? appointmentStatusLabel(t, 'completed')
      : patientAppointmentStatusLabel(t, status);

export const preVisitStatusLabel = (t: TFunction, status: string) => {
  const key = `shared.preVisitStatus.${status}`;
  const label = t(key);
  return label === key ? status : label;
};

/**
 * Patient pages call the form "استمارة ما قبل الزيارة" (a feminine word) in
 * Arabic, so its status words have their own keys. English is the same as
 * `preVisitStatusLabel`.
 */
export const patientPreVisitStatusLabel = (t: TFunction, status: string) => {
  const key = `patient.preVisit.status.${status}`;
  const label = t(key);
  return label === key ? preVisitStatusLabel(t, status) : label;
};

export const prescriptionStatusLabel = (t: TFunction, status: string) => {
  const key = `shared.prescriptionStatus.${status}`;
  const label = t(key);
  return label === key ? status.replace(/_/g, ' ') : label;
};

export const labOrderStatusLabel = (t: TFunction, status: string) => {
  const key = `shared.labOrderStatus.${status}`;
  const label = t(key);
  return label === key ? status.replace(/_/g, ' ') : label;
};

/** Plan words saved as lowercase codes ("comprehensive", "premium") shown as real words in the UI language. */
export const planWordLabel = (t: TFunction, value: string) => {
  const code = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const key = `patientUi.insurance.planWords.${code}`;
  const label = t(key);
  if (label !== key) return label;
  return /^[a-z]/.test(value) ? value.charAt(0).toUpperCase() + value.slice(1) : value;
};

export const calendarWeekdayShort = (t: TFunction) =>
  [
    t('shared.weekdays.sun'),
    t('shared.weekdays.mon'),
    t('shared.weekdays.tue'),
    t('shared.weekdays.wed'),
    t('shared.weekdays.thu'),
    t('shared.weekdays.fri'),
    t('shared.weekdays.sat'),
  ] as const;

export const resolveLocale = (language: string) => (language.startsWith('ar') ? 'ar-AE' : 'en-US');

/** Eastern Arabic-Indic digits (٠١٢…) when the UI language is Arabic */
export const usesArabicEasternNumerals = (language: string): boolean => language.startsWith('ar');

/** Merge Intl date/time options so numeric parts use Eastern Arabic-Indic digits in Arabic UI */
export const dateTimeFormatWithNumerals = (
  language: string,
  options?: Intl.DateTimeFormatOptions
): Intl.DateTimeFormatOptions => ({
  ...(options ?? {}),
  ...(usesArabicEasternNumerals(language) ? { numberingSystem: 'arab' as const } : {}),
});

export const appointmentPickerLabel = (language: string, scheduledAt: string): string => {
  const date = new Date(scheduledAt);

  try {
    return new Intl.DateTimeFormat(
      resolveLocale(language),
      dateTimeFormatWithNumerals(language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    ).format(date);
  } catch {
    return date.toLocaleString(resolveLocale(language));
  }
};

/** Percent sign in the UI language: "٪" after Arabic digits (٣٣٪), "%" in English. */
export const localePercentSign = (language: string): string => (usesArabicEasternNumerals(language) ? '٪' : '%');

/** A lab or measurement unit in the UI language: only "%" changes (to "٪" in Arabic). */
export const localeUnit = (unit: string, language: string): string =>
  unit.trim() === '%' ? localePercentSign(language) : unit;

/** Format integers for display (calendar day numbers, counts in JSX, etc.) */
export const formatLocaleDigits = (value: number, language: string): string => {
  if (!usesArabicEasternNumerals(language)) {
    return String(value);
  }
  try {
    return new Intl.NumberFormat('ar-AE', { numberingSystem: 'arab' }).format(value);
  } catch {
    return String(value);
  }
};

/** Whole numbers with thousands separators: "12,500" in English, "١٢٬٥٠٠" in Arabic. */
export const formatLocaleGrouped = (value: number, language: string): string =>
  usesArabicEasternNumerals(language)
    ? formatLocaleDigits(Math.round(value), language)
    : Math.round(value).toLocaleString('en-US');

/**
 * QA-159: money in the UI language, e.g. "AED 300" in English and "٣٠٠ د.إ.‏" in Arabic.
 * Whole amounts have no decimals; anything else shows two.
 */
export const formatLocaleCurrency = (value: number, language: string, currency = 'AED'): string => {
  const fractionDigits = Number.isInteger(value) ? 0 : 2;
  try {
    return new Intl.NumberFormat(resolveLocale(language), {
      style: 'currency',
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
      ...(usesArabicEasternNumerals(language) ? { numberingSystem: 'arab' } : {}),
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(fractionDigits)}`;
  }
};

/** Format decimals (e.g. star ratings) with locale-appropriate digits and separator */
export const formatLocaleDecimal = (
  value: number,
  language: string,
  fractionDigits = 1
): string => {
  if (!usesArabicEasternNumerals(language)) {
    return value.toFixed(fractionDigits);
  }
  try {
    return new Intl.NumberFormat('ar-AE', {
      numberingSystem: 'arab',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(value);
  } catch {
    return value.toFixed(fractionDigits);
  }
};

const WESTERN_TO_ARABIC_INDIC: Record<string, string> = {
  '0': '٠',
  '1': '١',
  '2': '٢',
  '3': '٣',
  '4': '٤',
  '5': '٥',
  '6': '٦',
  '7': '٧',
  '8': '٨',
  '9': '٩',
};

/**
 * Any text with numbers in it ("6.8", "8:00", "4.0 - 5.6"): Eastern Arabic-Indic digits in Arabic,
 * unchanged in English. "%" becomes "٪"; other letters, units and symbols are left as they are.
 */
export const formatLocaleNumberText = (text: string, language: string): string => {
  if (!usesArabicEasternNumerals(language)) return text;
  return text
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1٬')
    .replace(/(\d)\.(?=\d)/g, '$1٫')
    .replace(/[0-9]/g, (d) => WESTERN_TO_ARABIC_INDIC[d] ?? d)
    .replace(/%/g, '٪');
};

/** Phone strings: keep + and spacing; map ASCII digits to Eastern Arabic-Indic in Arabic UI */
export const formatLocalePhoneDisplay = (phone: string, language: string): string => {
  if (!usesArabicEasternNumerals(language)) return phone;
  return phone.replace(/[0-9]/g, (d) => WESTERN_TO_ARABIC_INDIC[d] ?? d);
};
