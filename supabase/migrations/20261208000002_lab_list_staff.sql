-- QA-457: the lab profile's "Staff" tab had nothing to show.
--
-- Before: lab staff can read only their own lab_staff row and, in user_profiles, only the
-- patients and doctors of the lab's orders, so the portal could not list the lab's team.
--
-- Now: lab_list_staff() returns the signed-in user's own lab's staff: name, role label,
-- active or not, since when, and which row is the signed-in user. No emails, phone numbers
-- or user ids. Read only; lab members only; anon can't run it.
--
-- New function only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_list_staff()
RETURNS TABLE (
  full_name text,
  role_label text,
  is_active boolean,
  member_since timestamptz,
  is_me boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
BEGIN
  current_lab := public.require_current_user_lab_id();

  RETURN QUERY
  SELECT
    coalesce(up.full_name, '') AS full_name,
    s.role_label,
    s.is_active,
    s.created_at AS member_since,
    s.user_id = auth.uid() AS is_me
  FROM public.lab_staff s
  LEFT JOIN public.user_profiles up ON up.user_id = s.user_id
  WHERE s.lab_id = current_lab
  ORDER BY s.is_active DESC, lower(coalesce(up.full_name, '')), s.id;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_list_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_list_staff() FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_list_staff() TO authenticated;
