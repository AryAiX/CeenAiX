-- QA-468: a suspended super admin must lose admin rights in the database.
--
-- Before: is_current_user_super_admin() looked only at the role (JWT
-- app_metadata or user_profiles.role). account_status was checked by the app
-- only, so a suspended super admin could still call every admin_* function
-- and read every table whose policy uses this check.
--
-- Now: the caller also needs an active account. A caller with no profile
-- row keeps the old JWT-only behaviour. Every admin_* function and every
-- policy that uses this check follows automatically.
--
-- Safe to run twice: CREATE OR REPLACE only, same signature and grants.

CREATE OR REPLACE FUNCTION public.is_current_user_super_admin(target_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  -- Keep the legacy argument for older policies/RPC call sites, but never use
  -- it to authorize against another user's profile.
  SELECT (
      COALESCE(NULLIF(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'super_admin', false)
      OR EXISTS (
        SELECT 1
        FROM public.user_profiles up
        WHERE up.user_id = auth.uid()
          AND up.role = 'super_admin'
        LIMIT 1
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.user_profiles up
      WHERE up.user_id = auth.uid()
        AND up.account_status IS DISTINCT FROM 'active'
      LIMIT 1
    );
$$;

REVOKE ALL ON FUNCTION public.is_current_user_super_admin(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_current_user_super_admin(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_current_user_super_admin(uuid) TO authenticated;
