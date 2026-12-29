-- Insurance portal schema that production never got.
--
-- 20260510000000_extend_insurance_portal_seed_data mixes schema with demo rows. It is listed in
-- scripts/prod-demo-migrations.txt, so production marked it as applied without running it and has none of
-- its columns and tables: the insurance portal queries fail there, and 20261225000012 (bulk approve) can't
-- be created. This file is sections 1 to 3 of that migration, word for word, without any demo rows.
-- Every statement is safe to run again; on databases that already have the schema it changes nothing.

-- ============================================================================
-- 1. Schema additions on existing tables
-- ============================================================================

ALTER TABLE public.insurance_pre_authorizations
  ADD COLUMN IF NOT EXISTS patient_age integer,
  ADD COLUMN IF NOT EXISTS patient_gender text,
  ADD COLUMN IF NOT EXISTS plan_tier text,
  ADD COLUMN IF NOT EXISTS plan_label text,
  ADD COLUMN IF NOT EXISTS procedure_icd_code text,
  ADD COLUMN IF NOT EXISTS coverage_label text,
  ADD COLUMN IF NOT EXISTS coverage_percent integer,
  ADD COLUMN IF NOT EXISTS is_ceenaix_eprescribed boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS ai_recommendation text,
  ADD COLUMN IF NOT EXISTS ai_confidence_percent integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'insurance_pre_authorizations_ai_rec_chk'
  ) THEN
    ALTER TABLE public.insurance_pre_authorizations
      ADD CONSTRAINT insurance_pre_authorizations_ai_rec_chk
      CHECK (ai_recommendation IS NULL OR ai_recommendation IN ('approve', 'review', 'deny', 'not_covered'));
  END IF;
END $$;

ALTER TABLE public.insurance_claims
  ADD COLUMN IF NOT EXISTS plan_tier text,
  ADD COLUMN IF NOT EXISTS claim_type text;

-- Allow appealed status (existing constraint only allows submitted/under_review/approved/denied)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'insurance_claims_status_chk'
  ) THEN
    ALTER TABLE public.insurance_claims DROP CONSTRAINT insurance_claims_status_chk;
  END IF;
  ALTER TABLE public.insurance_claims
    ADD CONSTRAINT insurance_claims_status_chk
    CHECK (status IN ('submitted', 'under_review', 'approved', 'denied', 'appealed'));
END $$;

ALTER TABLE public.insurance_network_providers
  ADD COLUMN IF NOT EXISTS denial_rate_percent numeric(5,2),
  ADD COLUMN IF NOT EXISTS fraud_score text DEFAULT 'low' NOT NULL,
  ADD COLUMN IF NOT EXISTS network_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'insurance_network_providers_fraud_chk'
  ) THEN
    ALTER TABLE public.insurance_network_providers
      ADD CONSTRAINT insurance_network_providers_fraud_chk
      CHECK (fraud_score IN ('low', 'medium', 'high'));
  END IF;
END $$;

ALTER TABLE public.insurance_payer_profiles
  ADD COLUMN IF NOT EXISTS arabic_name text,
  ADD COLUMN IF NOT EXISTS members_gold integer,
  ADD COLUMN IF NOT EXISTS members_silver integer,
  ADD COLUMN IF NOT EXISTS members_basic integer,
  ADD COLUMN IF NOT EXISTS ai_auto_approval_percent numeric(5,2),
  ADD COLUMN IF NOT EXISTS ai_auto_approval_change_percent numeric(5,2),
  ADD COLUMN IF NOT EXISTS avg_processing_hours numeric(5,2),
  ADD COLUMN IF NOT EXISTS sla_target_standard_hours integer,
  ADD COLUMN IF NOT EXISTS sla_target_urgent_hours integer,
  ADD COLUMN IF NOT EXISTS claims_today_total_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_today_count integer,
  ADD COLUMN IF NOT EXISTS claims_today_approved_count integer,
  ADD COLUMN IF NOT EXISTS claims_today_approved_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_today_pending_count integer,
  ADD COLUMN IF NOT EXISTS claims_today_pending_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_today_denied_count integer,
  ADD COLUMN IF NOT EXISTS claims_today_denied_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_today_appealed_count integer,
  ADD COLUMN IF NOT EXISTS claims_today_appealed_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS daman_exposure_today_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_mtd_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_budget_aed numeric(14,2),
  ADD COLUMN IF NOT EXISTS claims_budget_pct numeric(5,2),
  ADD COLUMN IF NOT EXISTS prior_month_growth_percent numeric(5,2);

-- ============================================================================
-- 2. New table: insurance_ai_insights
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.insurance_ai_insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  insight_type text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  savings_aed_min numeric(12,2),
  savings_aed_max numeric(12,2),
  savings_label text,
  subject_ref text,
  primary_action_label text,
  primary_action_url text,
  secondary_action_label text,
  secondary_action_url text,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_ai_insights_type_chk
    CHECK (insight_type IN ('preventive', 'cluster_risk', 'high_quality_provider', 'cost_alert'))
);

CREATE INDEX IF NOT EXISTS insurance_ai_insights_organization_id_idx
  ON public.insurance_ai_insights (organization_id, display_order);

ALTER TABLE public.insurance_ai_insights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "insurance_ai_insights member read" ON public.insurance_ai_insights;
CREATE POLICY "insurance_ai_insights member read" ON public.insurance_ai_insights
  FOR SELECT
  TO authenticated
  USING (public.is_current_user_super_admin() OR public.is_current_user_ops_org(organization_id, 'insurance'));

-- ============================================================================
-- 3. New table: insurance_monthly_claims_volume
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.insurance_monthly_claims_volume (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  year integer NOT NULL,
  month integer NOT NULL,
  month_label text NOT NULL,
  claims_count integer NOT NULL DEFAULT 0,
  claims_value_aed numeric(14,2) NOT NULL DEFAULT 0,
  growth_pct numeric(6,2),
  is_current_month boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_monthly_claims_volume_unique UNIQUE (organization_id, year, month)
);

ALTER TABLE public.insurance_monthly_claims_volume ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "insurance_monthly_claims_volume member read" ON public.insurance_monthly_claims_volume;
CREATE POLICY "insurance_monthly_claims_volume member read" ON public.insurance_monthly_claims_volume
  FOR SELECT
  TO authenticated
  USING (public.is_current_user_super_admin() OR public.is_current_user_ops_org(organization_id, 'insurance'));
