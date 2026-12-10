-- QA-472: changing a user's role or suspending/reactivating them needs a reason,
-- saved with the change in the audit log.
--
-- Before: admin_update_user_role(uuid, user_role) and
-- admin_update_user_account_status(uuid, text) took no reason; the Users page
-- called them straight from a dropdown change or a single click.
--
-- Now:
--   * new versions with p_reason (required, 1-500 characters after trimming);
--     the reason is stored in audit_logs.new_value ->> 'reason';
--   * the old versions without a reason refuse ("A reason is required."), so
--     no caller can skip it;
--   * a role change to the same role, or a status change to the same status,
--     is refused instead of writing an empty audit row.
-- The rest is unchanged from QA-470 (role also updates the login role) and
-- QA-471 (suspend bans the login and ends sessions).
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_update_user_role(p_user_id uuid, p_role public.user_role, p_reason text)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  old_row public.user_profiles%ROWTYPE;
  updated_row public.user_profiles%ROWTYPE;
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can update user roles.' USING ERRCODE = 'P0001';
  END IF;

  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot change your own admin role.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO old_row
  FROM public.user_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF old_row.user_id IS NULL THEN
    RAISE EXCEPTION 'User profile not found.' USING ERRCODE = 'P0001';
  END IF;

  IF old_row.role = p_role THEN
    RAISE EXCEPTION 'The user already has this role.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.user_profiles
  SET role = p_role,
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO updated_row;

  -- Keep the login token role in step with the profile (used from the next token).
  UPDATE auth.users
  SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', p_role::text),
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'user_profiles',
    updated_row.id,
    jsonb_build_object('role', old_row.role),
    jsonb_build_object('role', updated_row.role, 'reason', clean_reason)
  );

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_user_role(uuid, public.user_role, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_user_role(uuid, public.user_role, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user_role(uuid, public.user_role, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_user_account_status(p_user_id uuid, p_account_status text, p_reason text)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  old_row public.user_profiles%ROWTYPE;
  updated_row public.user_profiles%ROWTYPE;
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can update user lifecycle status.' USING ERRCODE = 'P0001';
  END IF;

  IF p_account_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Invalid account status.' USING ERRCODE = 'P0001';
  END IF;

  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;

  IF p_user_id = auth.uid() AND p_account_status = 'suspended' THEN
    RAISE EXCEPTION 'You cannot suspend your own admin account.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO old_row
  FROM public.user_profiles
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF old_row.user_id IS NULL THEN
    RAISE EXCEPTION 'User profile not found.' USING ERRCODE = 'P0001';
  END IF;

  IF old_row.account_status = p_account_status THEN
    RAISE EXCEPTION 'The account already has this status.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.user_profiles
  SET account_status = p_account_status,
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO updated_row;

  IF p_account_status = 'suspended' THEN
    UPDATE auth.users
    SET banned_until = now() + interval '100 years',
        updated_at = now()
    WHERE id = p_user_id;

    DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
    DELETE FROM auth.sessions WHERE user_id = p_user_id;
  ELSE
    UPDATE auth.users
    SET banned_until = NULL,
        updated_at = now()
    WHERE id = p_user_id
      AND banned_until IS NOT NULL;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'user_profiles',
    updated_row.id,
    jsonb_build_object('account_status', old_row.account_status),
    jsonb_build_object('account_status', updated_row.account_status, 'reason', clean_reason)
  );

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_user_account_status(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_user_account_status(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user_account_status(uuid, text, text) TO authenticated;

-- Old versions without a reason: refuse, so the reason cannot be skipped.
CREATE OR REPLACE FUNCTION public.admin_update_user_role(p_user_id uuid, p_role public.user_role)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_update_user_account_status(p_user_id uuid, p_account_status text)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
END;
$function$;
