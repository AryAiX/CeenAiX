import { supabase } from '../lib/supabase';
import { isInsurancePlanTier, type InsurancePlanTier } from '../lib/insurance-plan-tiers';
import { useQuery } from './use-query';

export type InsuranceMemberTiers = Record<string, InsurancePlanTier>;

/**
 * QA-639 (B-I02): the plan tier of each member, by member id. A member is missing here when their
 * plan has no tier, or when they are not linked to a plan in the catalog.
 */
export function useInsuranceMemberTiers(organizationId: string | null | undefined) {
  return useQuery<InsuranceMemberTiers>(async () => {
    if (!organizationId) return {};
    const { data, error } = await supabase.rpc('insurance_member_plan_tiers', { p_organization_id: organizationId });
    if (error) throw error;
    // An empty answer is a failure, never "no member has a tier" (the function returns {} for that).
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('No plan tiers were returned.');
    return Object.fromEntries(
      Object.entries(data as Record<string, unknown>).filter(([, tier]) => isInsurancePlanTier(tier))
    ) as InsuranceMemberTiers;
  }, [organizationId]);
}
