-- QA-610 (backlog B-A01): admin exports, super admin only and audited.
--
-- QA-478 (doctors), QA-489 (organizations), QA-504 (patients), QA-508 (insurers) and QA-513
-- (AI report) removed exports that wrote made-up lists, free-text notes or too much personal
-- data, with nothing recorded. They come back through one function:
--
-- admin_export(p_kind text) -> jsonb {kind, rows, total, truncated}
--   * super admin only (42501 otherwise);
--   * the rows come from the same functions as the admin pages (same rules), with fixed columns:
--       doctors        name, specialty, licence number, DHA status, licence group, expiry,
--                      clinics, account status (no email);
--       organizations  name, kind, city, status, contract dates, seats, created (no notes,
--                      no contact name or email);
--       patients       account id and name only (no Emirates ID, phone, email, city or health data);
--       insurers       name, status, city, members, claims today (count and AED), claims
--                      pending, open fraud alerts;
--       ai_usage       the AI chat counts (no conversations);
--   * at most 20,000 rows (truncated = true when there were more);
--   * writes audit_logs (action access, table admin_export, new_value {event, kind, row_count,
--     truncated}).
-- No DROP. Safe to run twice.

CREATE OR REPLACE FUNCTION public.admin_export(p_kind text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_max constant integer := 20000;
  v_page constant integer := 200;
  v_offset integer := 0;
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
  v_answer jsonb;
  v_part jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super admins can export.' USING ERRCODE = '42501';
  END IF;
  IF v_kind NOT IN ('doctors', 'organizations', 'patients', 'insurers', 'ai_usage') THEN
    RAISE EXCEPTION 'Unknown export.' USING ERRCODE = '22023';
  END IF;

  IF v_kind = 'organizations' THEN
    SELECT count(*)::int,
           coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'name', o.name, 'kind', o.kind, 'city', o.city, 'status', o.status,
             'contract_started_at', o.contract_started_at, 'contract_ends_at', o.contract_ends_at,
             'seats_allocated', o.seats_allocated, 'seats_used', o.seats_used, 'created_at', o.created_at
           ) ORDER BY lower(o.name), o.id) FILTER (WHERE o.n <= v_max), '[]'::jsonb)
    INTO v_total, v_rows
    FROM (SELECT org.*, row_number() OVER (ORDER BY lower(org.name), org.id) AS n FROM public.admin_list_organizations() org) o;
  ELSIF v_kind = 'ai_usage' THEN
    v_rows := jsonb_build_array(public.admin_get_ai_usage());
    v_total := 1;
  ELSE
    LOOP
      v_answer := CASE v_kind
        WHEN 'doctors' THEN public.admin_list_doctors_page(NULL, NULL, NULL, v_page, v_offset)
        WHEN 'patients' THEN public.admin_list_users_page(NULL, 'patient', v_page, v_offset)
        ELSE public.admin_list_insurers_page(NULL, v_page, v_offset)
      END;
      v_total := coalesce((v_answer ->> 'total')::int, 0);
      SELECT coalesce(jsonb_agg(
               CASE v_kind
                 WHEN 'doctors' THEN jsonb_build_object(
                   'user_id', r -> 'user_id', 'full_name', r -> 'full_name', 'specialization', r -> 'specialization',
                   'license_number', r -> 'license_number', 'dha_status', r -> 'dha_status',
                   'licence_group', r -> 'licence_group', 'license_expiry', r -> 'license_expiry',
                   'clinics', r -> 'clinics', 'account_status', r -> 'account_status')
                 WHEN 'patients' THEN jsonb_build_object('user_id', r -> 'user_id', 'full_name', r -> 'full_name')
                 ELSE jsonb_build_object(
                   'organization_id', r -> 'organization_id', 'name', r -> 'name', 'status', r -> 'status',
                   'city', r -> 'city', 'active_members', r -> 'active_members', 'claims_today', r -> 'claims_today',
                   'claims_today_aed', r -> 'claims_today_aed', 'claims_pending', r -> 'claims_pending',
                   'open_fraud_alerts', r -> 'open_fraud_alerts')
               END ORDER BY ord), '[]'::jsonb)
      INTO v_part
      FROM jsonb_array_elements(coalesce(v_answer -> 'rows', '[]'::jsonb)) WITH ORDINALITY AS e(r, ord);
      v_rows := v_rows || v_part;
      v_offset := v_offset + v_page;
      EXIT WHEN jsonb_array_length(v_part) < v_page OR v_offset >= v_total OR jsonb_array_length(v_rows) >= v_max;
    END LOOP;
    IF jsonb_array_length(v_rows) > v_max THEN
      SELECT jsonb_agg(x ORDER BY i) INTO v_rows
      FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(x, i)
      WHERE i <= v_max;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (
    auth.uid(),
    'access',
    'admin_export',
    NULL,
    jsonb_build_object('event', 'export', 'format', 'csv', 'kind', v_kind,
      'row_count', jsonb_array_length(v_rows), 'truncated', v_total > jsonb_array_length(v_rows))
  );

  RETURN jsonb_build_object(
    'kind', v_kind,
    'rows', v_rows,
    'total', v_total,
    'truncated', v_total > jsonb_array_length(v_rows)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_export(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_export(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_export(text) TO authenticated;

COMMENT ON FUNCTION public.admin_export(text) IS
  'QA-610 (B-A01): super-admin CSV exports (doctors, organizations, patients, insurers, ai_usage) with fixed columns, audited.';

NOTIFY pgrst, 'reload schema';
