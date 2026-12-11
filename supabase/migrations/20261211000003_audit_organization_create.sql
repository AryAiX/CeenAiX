-- QA-486: creating an organization is recorded in the audit log.
--
-- Before: admin_create_organization inserted the organization and wrote nothing to
-- audit_logs, so there was no record of who onboarded a pharmacy, lab or insurer.
--
-- Now: the same function (same signature and checks) also writes an audit_logs row
-- (action create, table organizations) with the new organization's name, type, status,
-- slug, city and seats, in the same transaction. The function stays closed to anonymous
-- callers (it already refused anyone but an active super admin).
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_create_organization(in_name text, in_kind text, in_city text DEFAULT NULL::text, in_primary_contact_name text DEFAULT NULL::text, in_primary_contact_email text DEFAULT NULL::text, in_notes text DEFAULT NULL::text, in_slug text DEFAULT NULL::text, in_status text DEFAULT 'pending'::text, in_seats_allocated integer DEFAULT 0)
 RETURNS organizations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cleaned_name text;
  cleaned_kind text;
  cleaned_status text;
  derived_slug text;
  base_slug text;
  candidate text;
  suffix integer := 1;
  result public.organizations;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can create organizations.' USING ERRCODE = 'P0001';
  END IF;

  cleaned_name := nullif(btrim(coalesce(in_name, '')), '');
  IF cleaned_name IS NULL THEN
    RAISE EXCEPTION 'Organization name is required.' USING ERRCODE = '22023';
  END IF;

  cleaned_kind := lower(btrim(coalesce(in_kind, '')));
  IF cleaned_kind NOT IN ('hospital', 'clinic', 'lab', 'pharmacy', 'insurance') THEN
    RAISE EXCEPTION 'Invalid organization kind: %', in_kind USING ERRCODE = '22023';
  END IF;

  cleaned_status := lower(btrim(coalesce(in_status, 'pending')));
  IF cleaned_status NOT IN ('active', 'suspended', 'pending', 'archived') THEN
    RAISE EXCEPTION 'Invalid organization status: %', in_status USING ERRCODE = '22023';
  END IF;

  -- Build slug: prefer caller-supplied, else derive from name (lowercase,
  -- collapse non-alphanumerics into hyphens, trim hyphens) and ensure uniqueness
  -- by appending -2, -3, ... if needed.
  base_slug := nullif(btrim(coalesce(in_slug, '')), '');
  IF base_slug IS NULL THEN
    base_slug := regexp_replace(lower(cleaned_name), '[^a-z0-9]+', '-', 'g');
    base_slug := btrim(base_slug, '-');
    IF base_slug = '' THEN
      base_slug := 'organization';
    END IF;
  END IF;

  candidate := base_slug;
  WHILE EXISTS (SELECT 1 FROM public.organizations WHERE slug = candidate) LOOP
    suffix := suffix + 1;
    candidate := base_slug || '-' || suffix::text;
  END LOOP;
  derived_slug := candidate;

  INSERT INTO public.organizations (
    slug,
    name,
    kind,
    city,
    primary_contact_name,
    primary_contact_email,
    notes,
    status,
    seats_allocated
  )
  VALUES (
    derived_slug,
    cleaned_name,
    cleaned_kind,
    nullif(btrim(coalesce(in_city, '')), ''),
    nullif(btrim(coalesce(in_primary_contact_name, '')), ''),
    nullif(btrim(coalesce(in_primary_contact_email, '')), ''),
    nullif(btrim(coalesce(in_notes, '')), ''),
    cleaned_status,
    GREATEST(0, coalesce(in_seats_allocated, 0))
  )
  RETURNING * INTO result;

  -- QA-486: record who created the organization and with what.
  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'create',
    'organizations',
    result.id,
    NULL,
    jsonb_build_object(
      'name', result.name,
      'kind', result.kind,
      'status', result.status,
      'slug', result.slug,
      'city', result.city,
      'seats_allocated', result.seats_allocated
    )
  );

  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_create_organization(text, text, text, text, text, text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_organization(text, text, text, text, text, text, text, text, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_create_organization(text, text, text, text, text, text, text, text, integer) TO authenticated;
