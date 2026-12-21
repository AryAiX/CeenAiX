-- QA-583 (backlog A-001, decided by Parnia 17 Dec): staff of a suspended or archived
-- organisation, an inactive lab or an inactive clinic kept portal access.
--
-- Before: the access checks looked only at the person's own membership (organization_members,
-- lab_staff, clinic_portal_members), not at whether the organisation, lab or clinic itself
-- was still active. Suspending an insurer or pharmacy organisation, switching a lab off or
-- suspending a clinic (admin_set_clinic_status) left their staff with full access.
--
-- Now the same checks also need:
--   * organisation (insurance, pharmacy, ...): status not 'suspended' or 'archived'
--     ('active' and 'pending' keep working as today);
--   * lab: lab_profiles.is_active;
--   * clinic: facilities.is_active and not deleted.
-- The checks are per organisation / lab / clinic, so someone who also belongs to another,
-- active one keeps that access (for labs and clinics only the active memberships count).
-- Super admins are unchanged.
--
-- Changed (same names, arguments, return types and settings; grants are kept):
--   is_current_user_ops_org, is_current_user_in_lab, current_user_lab_id,
--   require_current_user_lab_id, current_user_clinic_facility_id,
--   current_user_clinic_portal_role, is_active_clinic_member_of, messaging_clinic_facility_id.
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.is_current_user_ops_org(target_organization_id uuid, expected_kind text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    public.is_current_user_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.organization_members om
      JOIN public.organizations org ON org.id = om.organization_id
      WHERE om.organization_id = target_organization_id
        AND om.user_id = auth.uid()
        AND (om.ends_at IS NULL OR om.ends_at > now())
        AND (expected_kind IS NULL OR org.kind = expected_kind)
        AND COALESCE(org.status, 'active') NOT IN ('suspended', 'archived')
    );
$function$;

CREATE OR REPLACE FUNCTION public.is_current_user_in_lab(target_lab_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.lab_staff ls
    WHERE ls.user_id = auth.uid()
      AND ls.lab_id = target_lab_id
      AND ls.is_active = true
      AND EXISTS (SELECT 1 FROM public.lab_profiles lp WHERE lp.id = ls.lab_id AND lp.is_active)
  );
$function$;

CREATE OR REPLACE FUNCTION public.current_user_lab_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN count(DISTINCT ls.lab_id) = 1 THEN (array_agg(DISTINCT ls.lab_id))[1]
    ELSE NULL
  END
  FROM public.lab_staff ls
  WHERE ls.user_id = auth.uid()
    AND ls.is_active = true
    AND EXISTS (SELECT 1 FROM public.lab_profiles lp WHERE lp.id = ls.lab_id AND lp.is_active);
$function$;

CREATE OR REPLACE FUNCTION public.require_current_user_lab_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  current_lab uuid;
  membership_count int;
BEGIN
  SELECT count(DISTINCT ls.lab_id)
  INTO membership_count
  FROM public.lab_staff ls
  WHERE ls.user_id = auth.uid()
    AND ls.is_active = true
    AND EXISTS (SELECT 1 FROM public.lab_profiles lp WHERE lp.id = ls.lab_id AND lp.is_active);

  IF membership_count = 0 THEN
    RAISE EXCEPTION 'You are not a member of any lab.' USING ERRCODE = 'P0001';
  END IF;

  IF membership_count > 1 THEN
    RAISE EXCEPTION 'Multiple active laboratory memberships; select a single lab before continuing.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ls.lab_id
  INTO current_lab
  FROM public.lab_staff ls
  WHERE ls.user_id = auth.uid()
    AND ls.is_active = true
    AND EXISTS (SELECT 1 FROM public.lab_profiles lp WHERE lp.id = ls.lab_id AND lp.is_active)
  LIMIT 1;

  RETURN current_lab;
END;
$function$;

CREATE OR REPLACE FUNCTION public.current_user_clinic_facility_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cpm.facility_id
  FROM public.clinic_portal_members cpm
  WHERE cpm.user_id = auth.uid()
    AND cpm.is_active
    AND EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = cpm.facility_id AND f.is_active AND NOT COALESCE(f.is_deleted, false))
  ORDER BY cpm.created_at
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.current_user_clinic_portal_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cpm.portal_role
  FROM public.clinic_portal_members cpm
  WHERE cpm.user_id = auth.uid()
    AND cpm.is_active
    AND EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = cpm.facility_id AND f.is_active AND NOT COALESCE(f.is_deleted, false))
  ORDER BY cpm.created_at
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.is_active_clinic_member_of(p_facility_id uuid, p_user_id uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT p_facility_id IS NOT NULL AND p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    WHERE cpm.facility_id = p_facility_id AND cpm.user_id = p_user_id AND cpm.is_active
      AND EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = cpm.facility_id AND f.is_active AND NOT COALESCE(f.is_deleted, false))
  );
$function$;

CREATE OR REPLACE FUNCTION public.messaging_clinic_facility_id(p_user_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT cpm.facility_id
  FROM public.clinic_portal_members cpm
  WHERE cpm.user_id = p_user_id AND cpm.is_active
    AND EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = cpm.facility_id AND f.is_active AND NOT COALESCE(f.is_deleted, false))
  ORDER BY cpm.updated_at DESC, cpm.created_at DESC
  LIMIT 1;
$function$;
