-- QA-509: deactivating or activating an insurance plan needs a confirmation and a reason,
-- saved in the audit log; plans can no longer be changed directly through the API.
--
-- Before: "Deactivate" on /admin/insurance changed the plan in one click, with no reason
-- (admin_set_insurance_plan_active(plan, active)). Patients may hold that plan. The table
-- policy admins_manage_plans (FOR ALL) also let a super admin insert, change or delete plans
-- directly through the API, with no audit row.
--
-- Now:
--   admin_insurance_plan_patient_count(plan)
--     how many patient insurance records use the plan (shown in the confirmation).
--   admin_set_insurance_plan_active(plan, active, reason)
--     reason required (1-500 characters); the plan must not already have that status.
--     The audit row keeps the old and new status, the reason and the patient count.
--   admin_set_insurance_plan_active(plan, active)  (the old version)
--     refuses: 'A reason is required.'
--   admin_upsert_insurance_plan (same arguments)
--     editing a plan can no longer change its status (use Activate / Deactivate).
--   INSERT, UPDATE, DELETE and TRUNCATE on insurance_plans are revoked from anon and
--   authenticated; reading is unchanged (patients and the public read active plans).
-- Super admins only.
--
-- Deploy with the web app: the old page calls the no-reason version, which now refuses.
-- Safe to run twice: CREATE OR REPLACE and REVOKE only.

CREATE OR REPLACE FUNCTION public.admin_insurance_plan_patient_count(p_plan_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage insurance plans.' USING ERRCODE = 'P0001';
  END IF;
  RETURN (SELECT count(*)::int FROM public.patient_insurance pi WHERE pi.insurance_plan_id = p_plan_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_insurance_plan_patient_count(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_insurance_plan_patient_count(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_insurance_plan_patient_count(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_insurance_plan_active(
  p_plan_id uuid,
  p_is_active boolean,
  p_reason text
)
RETURNS public.insurance_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  clean_reason text := btrim(COALESCE(p_reason, ''));
  old_row public.insurance_plans%ROWTYPE;
  updated_row public.insurance_plans%ROWTYPE;
  patients integer;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage insurance plans.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long (500 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF p_is_active IS NULL THEN
    RAISE EXCEPTION 'Choose active or inactive.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO old_row FROM public.insurance_plans WHERE id = p_plan_id FOR UPDATE;
  IF old_row.id IS NULL THEN
    RAISE EXCEPTION 'Insurance plan not found.' USING ERRCODE = 'P0001';
  END IF;
  IF old_row.is_active = p_is_active THEN
    RAISE EXCEPTION 'The plan already has this status.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::int INTO patients FROM public.patient_insurance pi WHERE pi.insurance_plan_id = p_plan_id;

  UPDATE public.insurance_plans
  SET is_active = p_is_active,
      updated_at = now()
  WHERE id = p_plan_id
  RETURNING * INTO updated_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'insurance_plans',
    updated_row.id,
    jsonb_build_object('is_active', old_row.is_active),
    jsonb_build_object('is_active', updated_row.is_active, 'reason', clean_reason, 'patients_on_plan', patients)
  );

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_insurance_plan_active(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_set_insurance_plan_active(uuid, boolean, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_set_insurance_plan_active(uuid, boolean, text) TO authenticated;

-- The old version (no reason) refuses.
CREATE OR REPLACE FUNCTION public.admin_set_insurance_plan_active(
  p_plan_id uuid,
  p_is_active boolean
)
RETURNS public.insurance_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_upsert_insurance_plan(
  p_plan_id uuid DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_provider_company text DEFAULT NULL,
  p_coverage_type text DEFAULT NULL,
  p_annual_limit numeric DEFAULT NULL,
  p_co_pay_percentage numeric DEFAULT NULL,
  p_network_type text DEFAULT NULL,
  p_is_active boolean DEFAULT true
)
RETURNS public.insurance_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  old_row public.insurance_plans%ROWTYPE;
  updated_row public.insurance_plans%ROWTYPE;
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

  IF p_plan_id IS NULL THEN
    INSERT INTO public.insurance_plans (
      name,
      provider_company,
      coverage_type,
      annual_limit,
      co_pay_percentage,
      network_type,
      is_active
    )
    VALUES (
      btrim(p_name),
      btrim(p_provider_company),
      NULLIF(btrim(COALESCE(p_coverage_type, '')), ''),
      p_annual_limit,
      p_co_pay_percentage,
      NULLIF(btrim(COALESCE(p_network_type, '')), ''),
      COALESCE(p_is_active, true)
    )
    RETURNING * INTO updated_row;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
    VALUES (auth.uid(), 'create', 'insurance_plans', updated_row.id, to_jsonb(updated_row));
  ELSE
    SELECT * INTO old_row
    FROM public.insurance_plans
    WHERE id = p_plan_id
    FOR UPDATE;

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
        is_active = COALESCE(p_is_active, true),
        updated_at = now()
    WHERE id = p_plan_id
    RETURNING * INTO updated_row;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'insurance_plans', updated_row.id, to_jsonb(old_row), to_jsonb(updated_row));
  END IF;

  RETURN updated_row;
END;
$$;

-- Every change goes through the audited functions.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.insurance_plans FROM anon, authenticated;
