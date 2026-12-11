-- QA-487: the organization cards show the real number of active members.
--
-- Before: the "Active Users" figure on each card was organizations.seats_used, a stored
-- number that nothing updates (and the cards also showed a DHA number and a NABIDH status
-- picked out of the free-text notes).
--
-- Now: admin_organization_member_counts() returns, per organization, how many members are
-- current (ends_at empty or in the future) - the same rule the pharmacy and insurance
-- portals use (is_current_user_ops_org). Super admins only.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_organization_member_counts()
RETURNS TABLE (organization_id uuid, active_members integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can list organization members.' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT o.id,
         count(om.id) FILTER (WHERE om.ends_at IS NULL OR om.ends_at > now())::integer
  FROM public.organizations o
  LEFT JOIN public.organization_members om ON om.organization_id = o.id
  GROUP BY o.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_organization_member_counts() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_organization_member_counts() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_organization_member_counts() TO authenticated;
