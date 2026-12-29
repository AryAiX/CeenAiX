import type { TFunction } from 'i18next';
import type { InsurancePayerProfile, InsurancePreAuthRequestType } from '../../hooks';
import { supabase } from '../../lib/supabase';
import { resolveLocale, usesArabicEasternNumerals } from '../../lib/i18n-ui';

/**
 * QA-616 (Q5, B-I07 / B-I08): pre-authorization response targets by request type.
 *
 * Manager decision (Parnia, 24 Dec 2026), from Dubai's claims rules (PD-05-2025): elective outpatient
 * 6 hours, elective inpatient 24 hours, emergency immediately. An insurer may set a stricter target,
 * never a looser one. The database works out each deadline from the type; the page only shows it.
 * The values are shown as targets, never as "DHA requires", until checked against the directive.
 */
export const PRE_AUTH_REQUEST_TYPES: readonly InsurancePreAuthRequestType[] = ['outpatient', 'inpatient', 'emergency'];

/** The standard targets in minutes (emergency is immediate). */
export const STANDARD_PRE_AUTH_TARGET_MINUTES = { outpatient: 360, inpatient: 1440, emergency: 0 } as const;

export type PreAuthTargets = Record<InsurancePreAuthRequestType, number>;

/** The targets in force for this insurer: its own where set and stricter, else the standard. */
export const effectivePreAuthTargets = (
  profile: Pick<InsurancePayerProfile, 'preauthTargetOutpatientMinutes' | 'preauthTargetInpatientMinutes'> | null | undefined
): PreAuthTargets => {
  const pick = (own: number | null | undefined, standard: number) =>
    own != null && Number.isFinite(own) && own >= 1 ? Math.min(own, standard) : standard;
  return {
    outpatient: pick(profile?.preauthTargetOutpatientMinutes, STANDARD_PRE_AUTH_TARGET_MINUTES.outpatient),
    inpatient: pick(profile?.preauthTargetInpatientMinutes, STANDARD_PRE_AUTH_TARGET_MINUTES.inpatient),
    emergency: 0,
  };
};

/** Minutes as hours and minutes, so the page can word it in the UI language. */
export const targetParts = (minutes: number): { hours: number; minutes: number } => ({
  hours: Math.floor(minutes / 60),
  minutes: minutes % 60,
});

export async function setPreAuthRequestType(preAuthId: string, requestType: InsurancePreAuthRequestType): Promise<string | null> {
  const { data, error } = await supabase.rpc('insurance_set_pre_auth_request_type', {
    p_pre_auth_id: preAuthId,
    p_request_type: requestType,
  });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

export async function setPreAuthTargets(
  organizationId: string,
  outpatientMinutes: number | null,
  inpatientMinutes: number | null
): Promise<void> {
  const { error } = await supabase.rpc('insurance_set_pre_auth_targets', {
    p_organization_id: organizationId,
    p_outpatient_minutes: outpatientMinutes,
    p_inpatient_minutes: inpatientMinutes,
  });
  if (error) throw error;
}

/**
 * A target typed as hours and minutes, checked like the database: empty = the standard; otherwise
 * 1 minute up to the standard. Returns the minutes, null for "standard", or an error key.
 */
export const parseTarget = (
  hoursText: string,
  minutesText: string,
  standardMinutes: number
): { minutes: number | null } | { problem: 'invalid' | 'tooLoose' | 'tooShort' } => {
  const hoursTrim = hoursText.trim();
  const minutesTrim = minutesText.trim();
  if (hoursTrim === '' && minutesTrim === '') return { minutes: null };
  const whole = /^\d{1,4}$/;
  if ((hoursTrim !== '' && !whole.test(hoursTrim)) || (minutesTrim !== '' && !whole.test(minutesTrim))) return { problem: 'invalid' };
  const hours = hoursTrim === '' ? 0 : Number(hoursTrim);
  const minutes = minutesTrim === '' ? 0 : Number(minutesTrim);
  if (minutes > 59) return { problem: 'invalid' };
  const total = hours * 60 + minutes;
  if (total < 1) return { problem: 'tooShort' };
  if (total > standardMinutes) return { problem: 'tooLoose' };
  return { minutes: total };
};

export const preAuthTargetErrorKey = (error: unknown): string => {
  const raw = error as { code?: string } | null;
  if (raw?.code === '42501') return 'insurance.preAuthTargets.noPermission';
  if (raw?.code === '22023') return 'insurance.preAuthTargets.tooLoose';
  if (raw?.code === 'P0002') return 'insurance.preAuthTargets.noProfile';
  if (raw?.code === 'P0001') return 'insurance.preAuthTargets.alreadyDecided';
  return 'insurance.preAuthTargets.failed';
};

/** "6h", "1h 30m", "45m" in the UI language (Arabic digits in Arabic); emergency targets are worded by the caller. */
export const targetDurationLabel = (t: TFunction, minutes: number, language: string): string => {
  const format = (value: number) =>
    new Intl.NumberFormat(resolveLocale(language), usesArabicEasternNumerals(language) ? { numberingSystem: 'arab' } : {}).format(value);
  const parts = targetParts(minutes);
  if (parts.hours === 0) return t('insurance.preAuthTargets.durationMinutes', { minutes: format(parts.minutes) });
  if (parts.minutes === 0) return t('insurance.preAuthTargets.durationHours', { hours: format(parts.hours) });
  return t('insurance.preAuthTargets.durationHoursMinutes', { hours: format(parts.hours), minutes: format(parts.minutes) });
};
