-- QA-484: an admin can change an organization's status, with a reason, in the audit log.
--
-- Before: admin_create_organization made a "pending" organization and nothing on the
-- admin side could make it active, suspend it or archive it. The insurance portal opens
-- only for an active organization, so finishing an onboarding needed hand-written SQL.
--
-- Now: admin_update_organization_status(org, status, reason)
--   * super admins only (active account, QA-468);
--   * status is one of active / pending / suspended / archived;
--   * a reason is required (1-500 characters after trimming);
--   * the same status again is refused (no empty audit row);
--   * the change and the reason are written to audit_logs in the same transaction.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_update_organization_status(p_org_id uuid, p_status text, p_reason text)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  old_row public.organizations%ROWTYPE;
  updated_row public.organizations%ROWTYPE;
  clean_status text := lower(btrim(COALESCE(p_status, '')));
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can change an organization status.' USING ERRCODE = 'P0001';
  END IF;

  IF clean_status NOT IN ('active', 'pending', 'suspended', 'archived') THEN
    RAISE EXCEPTION 'Invalid organization status.' USING ERRCODE = '22023';
  END IF;

  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO old_row
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF old_row.id IS NULL THEN
    RAISE EXCEPTION 'Organization not found.' USING ERRCODE = 'P0001';
  END IF;

  IF old_row.status = clean_status THEN
    RAISE EXCEPTION 'The organization already has this status.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organizations
  SET status = clean_status,
      updated_at = now()
  WHERE id = p_org_id
  RETURNING * INTO updated_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'organizations',
    updated_row.id,
    jsonb_build_object('status', old_row.status),
    jsonb_build_object('status', updated_row.status, 'reason', clean_reason)
  );

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_organization_status(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_organization_status(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_update_organization_status(uuid, text, text) TO authenticated;
