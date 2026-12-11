-- QA-485: an admin can see, add and end an organization's members, with a reason, in the
-- audit log.
--
-- Before: nothing on the admin side could add a pharmacist to a pharmacy or an insurer's
-- staff to an insurance organization (organization_members), or end a membership. The
-- pharmacy and insurance portals open only for members, so onboarding needed SQL.
--
-- Now (super admins only, active account):
--   admin_list_organization_members(org)  current and ended members, with name and email
--   admin_add_organization_member(org, email, job title, reason)
--       * pharmacy and insurance organizations only (the lab portal uses lab_staff);
--       * the user must exist, be active, and have the matching role
--         (a pharmacy user for a pharmacy, an insurance user for an insurer);
--       * an ended membership is started again; a current one is refused;
--   admin_end_organization_member(org, user, reason)
--       * sets ends_at = now(); the portal check (is_current_user_ops_org) stops at once.
-- Every add and end writes audit_logs with the reason, in the same transaction.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_list_organization_members(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  payload jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage organization members.' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org_id) THEN
    RAISE EXCEPTION 'Organization not found.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.is_current DESC, lower(m.full_name), m.user_id), '[]'::jsonb)
  INTO payload
  FROM (
    SELECT
      om.id,
      om.user_id,
      COALESCE(up.full_name, '') AS full_name,
      COALESCE(up.email, au.email) AS email,
      up.role::text AS role,
      up.account_status,
      om.role_title,
      om.is_primary,
      om.starts_at,
      om.ends_at,
      (om.ends_at IS NULL OR om.ends_at > now()) AS is_current
    FROM public.organization_members om
    LEFT JOIN public.user_profiles up ON up.user_id = om.user_id
    LEFT JOIN auth.users au ON au.id = om.user_id
    WHERE om.organization_id = p_org_id
  ) m;

  RETURN payload;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_add_organization_member(
  p_org_id uuid,
  p_email text,
  p_role_title text,
  p_reason text
)
RETURNS public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  org public.organizations%ROWTYPE;
  member public.user_profiles%ROWTYPE;
  existing public.organization_members%ROWTYPE;
  saved public.organization_members%ROWTYPE;
  clean_email text := lower(btrim(COALESCE(p_email, '')));
  clean_title text := btrim(COALESCE(p_role_title, ''));
  clean_reason text := btrim(COALESCE(p_reason, ''));
  has_primary boolean;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage organization members.' USING ERRCODE = 'P0001';
  END IF;

  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_title = '' THEN
    RAISE EXCEPTION 'A job title is required.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(clean_title) > 120 THEN
    RAISE EXCEPTION 'The job title is too long.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO org FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  IF org.id IS NULL THEN
    RAISE EXCEPTION 'Organization not found.' USING ERRCODE = 'P0001';
  END IF;
  IF org.kind NOT IN ('pharmacy', 'insurance') THEN
    RAISE EXCEPTION 'Members can be added to pharmacy and insurance organizations only.' USING ERRCODE = 'P0001';
  END IF;

  SELECT up.* INTO member
  FROM public.user_profiles up
  LEFT JOIN auth.users au ON au.id = up.user_id
  WHERE lower(COALESCE(up.email, au.email)) = clean_email
  LIMIT 1;
  IF member.user_id IS NULL THEN
    RAISE EXCEPTION 'No user has this email.' USING ERRCODE = 'P0001';
  END IF;
  IF member.account_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'This user''s account is not active.' USING ERRCODE = 'P0001';
  END IF;
  IF member.role::text <> org.kind THEN
    RAISE EXCEPTION 'This user''s role does not match the organization type.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing
  FROM public.organization_members
  WHERE organization_id = org.id AND user_id = member.user_id
  FOR UPDATE;
  IF existing.id IS NOT NULL AND (existing.ends_at IS NULL OR existing.ends_at > now()) THEN
    RAISE EXCEPTION 'This user is already a member.' USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.user_id = member.user_id
      AND om.organization_id <> org.id
      AND om.is_primary
      AND (om.ends_at IS NULL OR om.ends_at > now())
  ) INTO has_primary;

  IF existing.id IS NOT NULL THEN
    UPDATE public.organization_members
    SET role_title = clean_title,
        is_primary = NOT has_primary,
        starts_at = now(),
        ends_at = NULL,
        updated_at = now()
    WHERE id = existing.id
    RETURNING * INTO saved;
  ELSE
    INSERT INTO public.organization_members (organization_id, user_id, role_title, is_primary)
    VALUES (org.id, member.user_id, clean_title, NOT has_primary)
    RETURNING * INTO saved;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    (CASE WHEN existing.id IS NULL THEN 'create' ELSE 'update' END)::public.audit_action,
    'organization_members',
    saved.id,
    CASE WHEN existing.id IS NULL THEN NULL ELSE jsonb_build_object('ends_at', existing.ends_at) END,
    jsonb_build_object(
      'organization_id', org.id,
      'user_id', member.user_id,
      'role_title', clean_title,
      'membership', 'added',
      'reason', clean_reason
    )
  );

  RETURN saved;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_end_organization_member(p_org_id uuid, p_user_id uuid, p_reason text)
RETURNS public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  existing public.organization_members%ROWTYPE;
  saved public.organization_members%ROWTYPE;
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage organization members.' USING ERRCODE = 'P0001';
  END IF;

  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing
  FROM public.organization_members
  WHERE organization_id = p_org_id AND user_id = p_user_id
  FOR UPDATE;
  IF existing.id IS NULL THEN
    RAISE EXCEPTION 'This user is not a member.' USING ERRCODE = 'P0001';
  END IF;
  IF existing.ends_at IS NOT NULL AND existing.ends_at <= now() THEN
    RAISE EXCEPTION 'This membership has already ended.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organization_members
  SET ends_at = now(),
      updated_at = now()
  WHERE id = existing.id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'organization_members',
    saved.id,
    jsonb_build_object('ends_at', existing.ends_at),
    jsonb_build_object(
      'organization_id', existing.organization_id,
      'user_id', existing.user_id,
      'membership', 'ended',
      'ends_at', saved.ends_at,
      'reason', clean_reason
    )
  );

  RETURN saved;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_organization_members(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_organization_members(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_list_organization_members(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_add_organization_member(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_add_organization_member(uuid, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_add_organization_member(uuid, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_end_organization_member(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_end_organization_member(uuid, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_end_organization_member(uuid, uuid, text) TO authenticated;
