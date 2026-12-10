-- QA-471: suspending a user blocks sign-in and ends their sessions.
--
-- Before: admin_update_user_account_status only set user_profiles.account_status.
-- The app sent a suspended user to /access-denied, but their login kept working
-- in the database (every table and function their role allows), the refresh
-- token kept renewing it, and they could sign in again.
--
-- Now, in the same transaction as the status change:
--   * suspend: the login is banned (auth.users.banned_until far in the future),
--     every session and refresh token of the user is removed;
--   * reactivate: the ban is cleared.
-- Accounts that are already suspended are banned and signed out once here.
-- An access token issued before the suspension stays valid until it expires
-- (the project's token lifetime, 1 hour by default); it cannot be renewed.
--
-- Safe to run twice: CREATE OR REPLACE only, same signature and grants; the
-- backfill only touches suspended accounts.

CREATE OR REPLACE FUNCTION public.admin_update_user_account_status(p_user_id uuid, p_account_status text)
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
    RAISE EXCEPTION 'Only super_admin users can update user lifecycle status.' USING ERRCODE = 'P0001';
  END IF;

  IF p_account_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Invalid account status.' USING ERRCODE = 'P0001';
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
    jsonb_build_object('account_status', updated_row.account_status)
  );

  RETURN updated_row;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.admin_update_user_account_status(uuid, text) TO authenticated;

-- Already-suspended accounts: ban and sign out once.
UPDATE auth.users au
SET banned_until = now() + interval '100 years',
    updated_at = now()
FROM public.user_profiles up
WHERE up.user_id = au.id
  AND up.account_status = 'suspended'
  AND (au.banned_until IS NULL OR au.banned_until < now() + interval '50 years');

DELETE FROM auth.refresh_tokens rt
USING public.user_profiles up
WHERE up.account_status = 'suspended'
  AND rt.user_id = up.user_id::text;

DELETE FROM auth.sessions s
USING public.user_profiles up
WHERE up.account_status = 'suspended'
  AND s.user_id = up.user_id;
