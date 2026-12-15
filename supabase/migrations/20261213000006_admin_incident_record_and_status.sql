-- QA-502: admins can record an incident and change its status, with a reason, saved in the
-- audit log.
--
-- Before: the DHA Compliance incidents register was read-only on the page. The table policy
-- (admin_incidents_admin_manage, FOR ALL) let a super admin insert, change or delete
-- incidents directly through the API, with no audit row.
--
-- Now:
--   admin_record_incident(title, summary, severity, detected_at, affected_records,
--                         regulator_reported)
--     title 1-200, summary 1-2000, severity low/medium/high/critical, detected_at not in
--     the future, affected_records 0 or more. Status starts as 'open'; the recorder is the
--     owner. An audit row (create) keeps title, severity, status, regulator_reported and
--     affected_records (not the summary, which is free text).
--   admin_update_incident(incident, status, reason, regulator_reported)
--     reason required (1-500 characters); something must change. Closing sets resolved_at;
--     reopening (open / investigating) clears it. An audit row (update) keeps the old and
--     new status and regulator_reported, and the reason.
--   INSERT, UPDATE, DELETE and TRUNCATE on admin_incidents are revoked from anon and
--   authenticated, so every change goes through these audited functions. Reading is
--   unchanged (admin_list_incidents and the read policy).
-- Super admins only.
--
-- Safe to run twice: CREATE OR REPLACE and REVOKE only.

CREATE OR REPLACE FUNCTION public.admin_record_incident(
  p_title text,
  p_summary text,
  p_severity text,
  p_detected_at timestamptz DEFAULT NULL,
  p_affected_records integer DEFAULT 0,
  p_regulator_reported boolean DEFAULT false
)
RETURNS public.admin_incidents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  clean_title text := btrim(COALESCE(p_title, ''));
  clean_summary text := btrim(COALESCE(p_summary, ''));
  detected timestamptz := COALESCE(p_detected_at, now());
  created_row public.admin_incidents;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can record incidents.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_title = '' THEN
    RAISE EXCEPTION 'An incident title is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(clean_title) > 200 THEN
    RAISE EXCEPTION 'The incident title is too long (200 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF clean_summary = '' THEN
    RAISE EXCEPTION 'An incident summary is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(clean_summary) > 2000 THEN
    RAISE EXCEPTION 'The incident summary is too long (2000 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF p_severity IS NULL OR p_severity NOT IN ('low', 'medium', 'high', 'critical') THEN
    RAISE EXCEPTION 'Unknown incident severity.' USING ERRCODE = '22023';
  END IF;
  IF detected > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'The detection time is in the future.' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_affected_records, 0) < 0 THEN
    RAISE EXCEPTION 'Affected records cannot be negative.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.admin_incidents (
    title, summary, severity, status, detected_at, owner_user_id, affected_records, regulator_reported
  )
  VALUES (
    clean_title, clean_summary, p_severity, 'open', detected, auth.uid(),
    COALESCE(p_affected_records, 0), COALESCE(p_regulator_reported, false)
  )
  RETURNING * INTO created_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'create',
    'admin_incidents',
    created_row.id,
    NULL,
    jsonb_build_object(
      'title', created_row.title,
      'severity', created_row.severity,
      'status', created_row.status,
      'regulator_reported', created_row.regulator_reported,
      'affected_records', created_row.affected_records
    )
  );

  RETURN created_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_record_incident(text, text, text, timestamptz, integer, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_record_incident(text, text, text, timestamptz, integer, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_record_incident(text, text, text, timestamptz, integer, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_incident(
  p_incident_id uuid,
  p_status text,
  p_reason text,
  p_regulator_reported boolean DEFAULT NULL
)
RETURNS public.admin_incidents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  clean_reason text := btrim(COALESCE(p_reason, ''));
  old_row public.admin_incidents;
  updated_row public.admin_incidents;
  next_reported boolean;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can update incidents.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long (500 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('open', 'investigating', 'mitigated', 'closed') THEN
    RAISE EXCEPTION 'Unknown incident status.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO old_row FROM public.admin_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Incident not found.' USING ERRCODE = 'P0002';
  END IF;

  next_reported := COALESCE(p_regulator_reported, old_row.regulator_reported);
  IF old_row.status = p_status AND old_row.regulator_reported = next_reported THEN
    RAISE EXCEPTION 'Nothing was changed.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.admin_incidents
  SET status = p_status,
      regulator_reported = next_reported,
      resolved_at = CASE
        WHEN p_status = 'closed' THEN COALESCE(old_row.resolved_at, now())
        WHEN p_status IN ('open', 'investigating') THEN NULL
        ELSE old_row.resolved_at
      END,
      updated_at = now()
  WHERE id = p_incident_id
  RETURNING * INTO updated_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'admin_incidents',
    updated_row.id,
    jsonb_build_object('status', old_row.status, 'regulator_reported', old_row.regulator_reported),
    jsonb_build_object('status', updated_row.status, 'regulator_reported', updated_row.regulator_reported, 'reason', clean_reason)
  );

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_incident(uuid, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_incident(uuid, text, text, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_update_incident(uuid, text, text, boolean) TO authenticated;

-- Every change goes through the audited functions above.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.admin_incidents FROM anon, authenticated;
