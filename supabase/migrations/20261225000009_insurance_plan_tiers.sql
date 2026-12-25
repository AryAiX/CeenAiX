-- QA-639 (backlog B-I02): insurance plan tiers.
--
-- QA-321 / QA-349 removed the Gold / Silver / Basic member cards: they were fixed numbers saved on
-- the payer profile, and no plan or member had a tier. The managers decided (24 Dec 2026) to add a
-- real tier to each plan. The auto-approval rate stays out: nothing is approved automatically.
--
-- insurance_plans.tier
--   * platinum, gold, silver, bronze, basic, or empty when nobody set one. It is never guessed
--     from the plan's name.
--
-- admin_save_insurance_plan(...)
--   * super admins only; same checks and audit entry as admin_upsert_insurance_plan, plus the tier.
--     It has its own name so that a call without a tier can't erase one: admin_upsert_insurance_plan
--     stays as it is for pages loaded before the update, and keeps the saved tier.
--
-- insurance_member_plan_tiers(p_organization_id)
--   * staff of that insurer or a super admin; anyone else gets 42501;
--   * returns { member id: tier } for members with a tier. A member gets a tier only through the
--     linked insurance record (patient_insurance_id), and only when that record's plan has the same
--     name as the member's plan. A plan name alone is not enough: two insurers can use the same one.
--
-- Safe to run twice: ADD COLUMN IF NOT EXISTS, a guarded constraint, CREATE OR REPLACE. No DROP.

ALTER TABLE public.insurance_plans ADD COLUMN IF NOT EXISTS tier text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_plans_tier_chk' AND conrelid = 'public.insurance_plans'::regclass
  ) THEN
    ALTER TABLE public.insurance_plans
      ADD CONSTRAINT insurance_plans_tier_chk
      CHECK (tier IS NULL OR tier IN ('platinum', 'gold', 'silver', 'bronze', 'basic'));
  END IF;
END
$$;

COMMENT ON COLUMN public.insurance_plans.tier IS
  'QA-639 (B-I02): platinum, gold, silver, bronze or basic, set by a super admin; empty when not set.';

CREATE OR REPLACE FUNCTION public.admin_save_insurance_plan(
  p_plan_id uuid,
  p_name text,
  p_provider_company text,
  p_coverage_type text,
  p_annual_limit numeric,
  p_co_pay_percentage numeric,
  p_network_type text,
  p_is_active boolean,
  p_tier text
)
RETURNS public.insurance_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tier text := NULLIF(lower(btrim(COALESCE(p_tier, ''))), '');
  old_row public.insurance_plans%ROWTYPE;
  saved_row public.insurance_plans%ROWTYPE;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage insurance plans.' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(btrim(COALESCE(p_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Plan name is required.' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(btrim(COALESCE(p_provider_company, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Provider company is required.' USING ERRCODE = 'P0001';
  END IF;

  IF p_co_pay_percentage IS NOT NULL AND (p_co_pay_percentage < 0 OR p_co_pay_percentage > 100) THEN
    RAISE EXCEPTION 'Co-pay percentage must be between 0 and 100.' USING ERRCODE = 'P0001';
  END IF;

  IF v_tier IS NOT NULL AND v_tier NOT IN ('platinum', 'gold', 'silver', 'bronze', 'basic') THEN
    RAISE EXCEPTION 'Unknown plan tier.' USING ERRCODE = 'P0001';
  END IF;

  IF p_plan_id IS NULL THEN
    INSERT INTO public.insurance_plans (
      name, provider_company, coverage_type, annual_limit, co_pay_percentage, network_type, is_active, tier
    )
    VALUES (
      btrim(p_name),
      btrim(p_provider_company),
      NULLIF(btrim(COALESCE(p_coverage_type, '')), ''),
      p_annual_limit,
      p_co_pay_percentage,
      NULLIF(btrim(COALESCE(p_network_type, '')), ''),
      COALESCE(p_is_active, true),
      v_tier
    )
    RETURNING * INTO saved_row;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
    VALUES (auth.uid(), 'create', 'insurance_plans', saved_row.id, to_jsonb(saved_row));
  ELSE
    SELECT * INTO old_row FROM public.insurance_plans WHERE id = p_plan_id FOR UPDATE;

    IF old_row.id IS NULL THEN
      RAISE EXCEPTION 'Insurance plan not found.' USING ERRCODE = 'P0001';
    END IF;

    -- QA-509: a plan's status changes only through admin_set_insurance_plan_active (with a reason).
    IF COALESCE(p_is_active, true) IS DISTINCT FROM old_row.is_active THEN
      RAISE EXCEPTION 'Use Activate or Deactivate to change a plan''s status.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.insurance_plans
    SET name = btrim(p_name),
        provider_company = btrim(p_provider_company),
        coverage_type = NULLIF(btrim(COALESCE(p_coverage_type, '')), ''),
        annual_limit = p_annual_limit,
        co_pay_percentage = p_co_pay_percentage,
        network_type = NULLIF(btrim(COALESCE(p_network_type, '')), ''),
        tier = v_tier,
        updated_at = now()
    WHERE id = p_plan_id
    RETURNING * INTO saved_row;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'insurance_plans', saved_row.id, to_jsonb(old_row), to_jsonb(saved_row));
  END IF;

  RETURN saved_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_save_insurance_plan(uuid, text, text, text, numeric, numeric, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_insurance_plan(uuid, text, text, text, numeric, numeric, text, boolean, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_save_insurance_plan(uuid, text, text, text, numeric, numeric, text, boolean, text) TO authenticated;

COMMENT ON FUNCTION public.admin_save_insurance_plan(uuid, text, text, text, numeric, numeric, text, boolean, text) IS
  'QA-639 (B-I02): create or edit an insurance plan with its tier (super admins only); every save is written to audit_logs.';

CREATE OR REPLACE FUNCTION public.insurance_member_plan_tiers(p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR p_organization_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.kind = 'insurance')
     OR public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only staff of this insurer can read its members'' plan tiers.' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(jsonb_object_agg(m.id, p.tier), '{}'::jsonb)
    FROM public.insurance_members m
    JOIN public.patient_insurance pi ON pi.id = m.patient_insurance_id
    JOIN public.insurance_plans p ON p.id = pi.insurance_plan_id
    WHERE m.organization_id = p_organization_id
      AND p.tier IS NOT NULL
      AND lower(btrim(p.name)) = lower(btrim(m.plan_name))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.insurance_member_plan_tiers(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_member_plan_tiers(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_member_plan_tiers(uuid) TO authenticated;

COMMENT ON FUNCTION public.insurance_member_plan_tiers(uuid) IS
  'QA-639 (B-I02): { member id: plan tier } for one insurer (its staff or a super admin only).';
