import type { TFunction } from 'i18next';

/** QA-639: the plan tiers a super admin can set (same list as insurance_plans_tier_chk), highest first. */
export const INSURANCE_PLAN_TIERS = ['platinum', 'gold', 'silver', 'bronze', 'basic'] as const;
export type InsurancePlanTier = (typeof INSURANCE_PLAN_TIERS)[number];

export const isInsurancePlanTier = (value: unknown): value is InsurancePlanTier =>
  INSURANCE_PLAN_TIERS.includes(value as InsurancePlanTier);

/** The tier's name in the page language; "Not set" when the plan has none. */
export const planTierLabel = (tier: string | null | undefined, t: TFunction): string =>
  t(`shared.planTiers.${isInsurancePlanTier(tier) ? tier : 'none'}`);
