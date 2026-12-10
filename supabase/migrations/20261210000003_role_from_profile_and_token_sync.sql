-- QA-470: a demoted admin loses admin rights.
--
-- Before: is_current_user_super_admin() and current_user_app_role() trusted
-- the role in the login token (app_metadata.role) before, or as well as, the
-- profile. admin_update_user_role changed only user_profiles.role, so a user
-- whose token said super_admin (for example the seeded admin) kept full admin
-- rights in the database after being demoted on /admin/users.
--
-- Now:
--   * when the caller has a profile, the profile role decides (and the account
--     must be active for admin rights, QA-468); the token role is used only
--     for a caller without a profile row;
--   * admin_update_user_role also writes the new role into the user's
--     app_metadata, so the next login token says the same thing.
--
-- Safe to run twice: CREATE OR REPLACE only, same signatures and grants.

CREATE OR REPLACE FUNCTION public.is_current_user_super_admin(target_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  -- Keep the legacy argument for older policies/RPC call sites, but never use
  -- it to authorize against another user's profile.
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.user_id = auth.uid()) THEN
      EXISTS (
        SELECT 1
        FROM public.user_profiles up
        WHERE up.user_id = auth.uid()
          AND up.role = 'super_admin'
          AND up.account_status = 'active'
      )
    ELSE
      COALESCE(NULLIF(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'super_admin', false)
  END;
$$;

REVOKE ALL ON FUNCTION public.is_current_user_super_admin(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_current_user_super_admin(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_current_user_super_admin(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.current_user_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(
    (
      SELECT up.role::text
      FROM public.user_profiles up
      WHERE up.user_id = auth.uid()
      LIMIT 1
    ),
    NULLIF(auth.jwt() -> 'app_metadata' ->> 'role', '')
  );
$$;

REVOKE ALL ON FUNCTION public.current_user_app_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_app_role() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_user_app_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_user_role(p_user_id uuid, p_role public.user_role)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  old_row public.user_profiles%ROWTYPE;
  updated_row public.user_profiles%ROWTYPE;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can update user roles.' USING ERRCODE = 'P0001';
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
    jsonb_build_object('role', updated_row.role)
  );

  RETURN updated_row;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.admin_update_user_role(uuid, public.user_role) TO authenticated;
