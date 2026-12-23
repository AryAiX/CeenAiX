-- QA-603 (backlog B-I06): a safe pre-authorization export for insurers.
--
-- QA-374 removed the old "Export" button: one click downloaded every pre-auth with patient,
-- clinician and procedure, with no confirmation and no record, and cells starting with = + - @
-- ran as formulas in Excel. The page now asks first (showing how many rows), makes every cell safe
-- (src/lib/csv-export.ts), and reads the rows through this function, which records the export.
--
-- insurance_export_pre_authorizations(p_organization_id)
--   * only a member of that insurance organisation (is_current_user_ops_org, same rule as reading
--     the pre-auths), or a super admin; anyone else gets 42501;
--   * returns { row_count, truncated, rows } with the columns the pre-auth list shows (no
--     decision notes, ages, genders or AI fields), oldest due first, at most 20,000 rows;
--   * writes one audit_logs row (action 'access', table insurance_pre_authorizations,
--     record_id = the organisation, new_value = { event: 'export', format: 'csv', row_count,
--     truncated }) in the same transaction, so there is no export without its record.
--
-- Safe to run twice: CREATE OR REPLACE only, no DROP.

CREATE OR REPLACE FUNCTION public.insurance_export_pre_authorizations(p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_limit constant integer := 20000;
  v_total integer;
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR p_organization_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.kind = 'insurance')
     OR NOT public.is_current_user_ops_org(p_organization_id, 'insurance') THEN
    RAISE EXCEPTION 'Only staff of this insurer can export its pre-authorizations.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.insurance_pre_authorizations
  WHERE organization_id = p_organization_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'external_ref', x.external_ref,
    'patient_name', x.patient_name,
    'clinician_name', x.clinician_name,
    'provider_name', x.provider_name,
    'procedure_name', x.procedure_name,
    'procedure_icd_code', x.procedure_icd_code,
    'priority', x.priority,
    'status', x.status,
    'requested_amount_aed', x.requested_amount_aed,
    'approved_amount_aed', x.approved_amount_aed,
    'requested_at', x.requested_at,
    'sla_due_at', x.sla_due_at,
    'decision_at', x.decision_at
  ) ORDER BY x.sla_due_at, x.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT p.*
    FROM public.insurance_pre_authorizations p
    WHERE p.organization_id = p_organization_id
    ORDER BY p.sla_due_at, p.id
    LIMIT v_limit
  ) x;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (
    auth.uid(),
    'access',
    'insurance_pre_authorizations',
    p_organization_id,
    jsonb_build_object(
      'event', 'export',
      'format', 'csv',
      'row_count', jsonb_array_length(v_rows),
      'truncated', v_total > v_limit
    )
  );

  RETURN jsonb_build_object('row_count', jsonb_array_length(v_rows), 'truncated', v_total > v_limit, 'rows', v_rows);
END;
$function$;

REVOKE ALL ON FUNCTION public.insurance_export_pre_authorizations(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_export_pre_authorizations(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_export_pre_authorizations(uuid) TO authenticated;

COMMENT ON FUNCTION public.insurance_export_pre_authorizations(uuid) IS
  'QA-603 (B-I06): pre-authorizations of one insurer for a CSV export (its staff or a super admin only); every call is written to audit_logs.';

NOTIFY pgrst, 'reload schema';
