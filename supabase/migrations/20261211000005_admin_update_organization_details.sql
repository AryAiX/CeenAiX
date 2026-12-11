-- QA-488: an admin can edit an organization's details, recorded in the audit log.
--
-- Before: the "Edit" button on an organization card reloaded the same page; there was
-- no way to fix a name, city or contact after onboarding.
--
-- Now: admin_update_organization_details(org, name, city, contact name, contact email, notes)
--   * super admins only (active account);
--   * name is required (200 characters at most); city 200; contact name 120;
--     contact email 254 and must look like an email; notes 2,000;
--   * nothing changed -> refused (no empty audit row);
--   * the changed fields (old and new) go to audit_logs in the same transaction.
-- The type (kind) and status are not edited here: status has its own audited action
-- (QA-484), and the type decides which portal the members use.
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_update_organization_details(
  p_org_id uuid,
  p_name text,
  p_city text,
  p_contact_name text,
  p_contact_email text,
  p_notes text
)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  old_row public.organizations%ROWTYPE;
  updated_row public.organizations%ROWTYPE;
  v_name text := btrim(COALESCE(p_name, ''));
  v_city text := NULLIF(btrim(COALESCE(p_city, '')), '');
  v_contact_name text := NULLIF(btrim(COALESCE(p_contact_name, '')), '');
  v_contact_email text := NULLIF(lower(btrim(COALESCE(p_contact_email, ''))), '');
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  old_values jsonb := '{}'::jsonb;
  new_values jsonb := '{}'::jsonb;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can edit organizations.' USING ERRCODE = 'P0001';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Organization name is required.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) > 200 OR char_length(COALESCE(v_city, '')) > 200
     OR char_length(COALESCE(v_contact_name, '')) > 120 OR char_length(COALESCE(v_contact_email, '')) > 254
     OR char_length(COALESCE(v_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'A field is too long.' USING ERRCODE = '22023';
  END IF;
  IF v_contact_email IS NOT NULL AND v_contact_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'The contact email is not valid.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO old_row FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  IF old_row.id IS NULL THEN
    RAISE EXCEPTION 'Organization not found.' USING ERRCODE = 'P0001';
  END IF;

  IF old_row.name IS DISTINCT FROM v_name THEN
    old_values := old_values || jsonb_build_object('name', old_row.name);
    new_values := new_values || jsonb_build_object('name', v_name);
  END IF;
  IF old_row.city IS DISTINCT FROM v_city THEN
    old_values := old_values || jsonb_build_object('city', old_row.city);
    new_values := new_values || jsonb_build_object('city', v_city);
  END IF;
  IF old_row.primary_contact_name IS DISTINCT FROM v_contact_name THEN
    old_values := old_values || jsonb_build_object('primary_contact_name', old_row.primary_contact_name);
    new_values := new_values || jsonb_build_object('primary_contact_name', v_contact_name);
  END IF;
  IF old_row.primary_contact_email IS DISTINCT FROM v_contact_email THEN
    old_values := old_values || jsonb_build_object('primary_contact_email', old_row.primary_contact_email);
    new_values := new_values || jsonb_build_object('primary_contact_email', v_contact_email);
  END IF;
  IF old_row.notes IS DISTINCT FROM v_notes THEN
    old_values := old_values || jsonb_build_object('notes', old_row.notes);
    new_values := new_values || jsonb_build_object('notes', v_notes);
  END IF;

  IF new_values = '{}'::jsonb THEN
    RAISE EXCEPTION 'Nothing was changed.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organizations
  SET name = v_name,
      city = v_city,
      primary_contact_name = v_contact_name,
      primary_contact_email = v_contact_email,
      notes = v_notes,
      updated_at = now()
  WHERE id = p_org_id
  RETURNING * INTO updated_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), 'update', 'organizations', updated_row.id, old_values, new_values);

  RETURN updated_row;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_organization_details(uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_organization_details(uuid, text, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_update_organization_details(uuid, text, text, text, text, text) TO authenticated;
