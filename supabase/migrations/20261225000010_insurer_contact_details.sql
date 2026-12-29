-- QA-640 (backlog B-M04): patients can contact their insurer.
--
-- The patient's insurance page has a "Contact insurer" button, but no insurer details existed, so it
-- could only say "call the number on your insurance card". Decided by the managers (24 Dec 2026):
-- insurers keep their own contact details, and a plan is linked to an insurer only when an admin
-- confirms it. A name match is only a suggestion.
--
-- insurer_contact_details      one row per insurer organisation: phone, email, website, hours.
-- insurer_company_links        the insurer (provider) name written on the plans -> the insurer
--                              organisation, as a super admin confirmed it. The key is the name in
--                              lower case with single spaces, so every plan with that name is linked,
--                              and a plan whose insurer name changes is no longer linked.
-- Both tables are closed (row security on, no policies, no grants); only these functions use them:
--
-- insurance_contact_details(org)        staff of that insurer (or a super admin) read the details,
--                                       and whether patients can see them.
-- insurance_save_contact_details(...)   the same people save them. Checked here: a phone number, an
--                                       email, an https address. Every change goes to audit_logs.
-- admin_insurer_company_links()         super admin: every insurer name on the plans, its link, and
--                                       a suggestion when exactly one insurer has a matching name.
-- admin_set_insurer_company_link(...)   super admin: confirm or remove a link (audited).
-- patient_insurer_contacts()            the signed-in patient only: contact details by the id of
--                                       their own insurance record. Only for confirmed links to an
--                                       active insurer with at least one detail.
--
-- Safe to run twice: IF NOT EXISTS and CREATE OR REPLACE only, no DROP.

CREATE TABLE IF NOT EXISTS public.insurer_contact_details (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  phone text,
  email text,
  website text,
  hours text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurer_contact_details_website_chk CHECK (website IS NULL OR website LIKE 'https://%')
);

CREATE TABLE IF NOT EXISTS public.insurer_company_links (
  company_key text PRIMARY KEY,
  company_name text NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insurer_company_links_org ON public.insurer_company_links(organization_id);

ALTER TABLE public.insurer_contact_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.insurer_company_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.insurer_contact_details FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.insurer_company_links FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.insurer_contact_details IS
  'QA-640 (B-M04): contact details patients see, kept by each insurer. Used only through the insurer and patient functions.';
COMMENT ON TABLE public.insurer_company_links IS
  'QA-640 (B-M04): insurer name on the plans -> insurer organisation, confirmed by a super admin.';

CREATE OR REPLACE FUNCTION public.insurer_company_key(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
  SELECT NULLIF(lower(btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'))), '');
$function$;

REVOKE ALL ON FUNCTION public.insurer_company_key(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The insurer's own details
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.insurance_contact_details(p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_row public.insurer_contact_details%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL
     OR p_organization_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.kind = 'insurance')
     OR public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members can use these contact details.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.insurer_contact_details WHERE organization_id = p_organization_id;

  RETURN jsonb_build_object(
    'phone', v_row.phone,
    'email', v_row.email,
    'website', v_row.website,
    'hours', v_row.hours,
    'updated_at', v_row.updated_at,
    'linked', EXISTS (
      SELECT 1
      FROM public.insurer_company_links l
      JOIN public.insurance_plans p ON public.insurer_company_key(p.provider_company) = l.company_key
      WHERE l.organization_id = p_organization_id
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.insurance_save_contact_details(
  p_organization_id uuid,
  p_phone text,
  p_email text,
  p_website text,
  p_hours text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_phone text := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_email text := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_website text := NULLIF(btrim(COALESCE(p_website, '')), '');
  v_hours text := NULLIF(btrim(COALESCE(p_hours, '')), '');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR p_organization_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.kind = 'insurance')
     OR public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members can use these contact details.' USING ERRCODE = '42501';
  END IF;

  -- Digits, spaces, brackets and dashes, with an optional +, and 3 to 15 digits (short numbers too).
  IF v_phone IS NOT NULL AND (
    v_phone !~ '^\+?[0-9() -]{3,25}$'
    OR length(regexp_replace(v_phone, '[^0-9]', '', 'g')) NOT BETWEEN 3 AND 15
  ) THEN
    RAISE EXCEPTION 'The contact phone is not valid.' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$') THEN
    RAISE EXCEPTION 'The contact email is not valid.' USING ERRCODE = '22023';
  END IF;
  -- https only, a real host name, and no "user@host" part (it can hide the real address).
  IF v_website IS NOT NULL AND (
    length(v_website) > 200 OR v_website !~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}(/[^\s<>"@]*)?$'
  ) THEN
    RAISE EXCEPTION 'The contact website is not valid.' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(v_hours, '')) > 200 THEN
    RAISE EXCEPTION 'The contact hours are too long.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.organizations WHERE id = p_organization_id FOR UPDATE;
  SELECT jsonb_build_object('phone', phone, 'email', email, 'website', website, 'hours', hours)
  INTO v_old
  FROM public.insurer_contact_details
  WHERE organization_id = p_organization_id;
  v_old := COALESCE(v_old, jsonb_build_object('phone', NULL, 'email', NULL, 'website', NULL, 'hours', NULL));
  v_new := jsonb_build_object('phone', v_phone, 'email', v_email, 'website', v_website, 'hours', v_hours);

  IF v_new IS DISTINCT FROM v_old THEN
    INSERT INTO public.insurer_contact_details AS c (organization_id, phone, email, website, hours, updated_by, updated_at)
    VALUES (p_organization_id, v_phone, v_email, v_website, v_hours, auth.uid(), now())
    ON CONFLICT (organization_id) DO UPDATE
    SET phone = excluded.phone,
        email = excluded.email,
        website = excluded.website,
        hours = excluded.hours,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'insurer_contact_details', p_organization_id, v_old, v_new);
  END IF;

  RETURN public.insurance_contact_details(p_organization_id);
END;
$function$;

-- ---------------------------------------------------------------------------
-- Links, confirmed by a super admin
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_insurer_company_links()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage insurer links.' USING ERRCODE = '42501';
  END IF;

  RETURN (
    WITH insurers AS (
      SELECT o.id, o.name, o.status, public.insurer_company_key(o.name) AS name_key,
        EXISTS (
          SELECT 1 FROM public.insurer_contact_details c
          WHERE c.organization_id = o.id AND COALESCE(c.phone, c.email, c.website) IS NOT NULL
        ) AS has_details
      FROM public.organizations o
      WHERE o.kind = 'insurance'
    ),
    names AS (
      SELECT public.insurer_company_key(p.provider_company) AS company_key,
        min(btrim(p.provider_company)) AS company_name,
        count(DISTINCT p.id) AS plans,
        count(DISTINCT pi.patient_id) AS patients
      FROM public.insurance_plans p
      LEFT JOIN public.patient_insurance pi ON pi.insurance_plan_id = p.id
      WHERE public.insurer_company_key(p.provider_company) IS NOT NULL
      GROUP BY 1
    ),
    companies AS (
      SELECT COALESCE(n.company_key, l.company_key) AS company_key,
        COALESCE(n.company_name, l.company_name) AS company_name,
        COALESCE(n.plans, 0) AS plans,
        COALESCE(n.patients, 0) AS patients,
        l.organization_id, l.confirmed_at
      FROM names n
      FULL JOIN public.insurer_company_links l ON l.company_key = n.company_key
    ),
    matches AS (
      -- One name inside the other, as whole words ("Daman" and "Daman National Health Insurance").
      SELECT c.company_key, min(i.id::text)::uuid AS id, min(i.name) AS name
      FROM companies c
      JOIN insurers i ON i.status = 'active'
        AND (position(' ' || c.company_key || ' ' IN ' ' || i.name_key || ' ') > 0
          OR position(' ' || i.name_key || ' ' IN ' ' || c.company_key || ' ') > 0)
      WHERE c.organization_id IS NULL
      GROUP BY c.company_key
      HAVING count(*) = 1
    )
    SELECT jsonb_build_object(
      'companies', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'key', c.company_key,
          'name', c.company_name,
          'plans', c.plans,
          'patients', c.patients,
          'confirmed_at', c.confirmed_at,
          'insurer', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', i.id, 'name', i.name, 'status', i.status, 'has_details', i.has_details) END,
          'suggestion', CASE WHEN m.id IS NULL THEN NULL ELSE jsonb_build_object('id', m.id, 'name', m.name) END
        ) ORDER BY (c.organization_id IS NOT NULL), lower(c.company_name), c.company_key)
        FROM companies c
        LEFT JOIN insurers i ON i.id = c.organization_id
        LEFT JOIN matches m ON m.company_key = c.company_key
      ), '[]'::jsonb),
      'insurers', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name) ORDER BY lower(i.name), i.id)
        FROM insurers i WHERE i.status = 'active'
      ), '[]'::jsonb)
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_insurer_company_link(p_company_name text, p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_key text := public.insurer_company_key(p_company_name);
  v_old public.insurer_company_links%ROWTYPE;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage insurer links.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old FROM public.insurer_company_links WHERE company_key = v_key FOR UPDATE;

  IF p_organization_id IS NULL THEN
    IF v_old.company_key IS NOT NULL THEN
      DELETE FROM public.insurer_company_links WHERE company_key = v_key;
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.organizations WHERE id = p_organization_id AND kind = 'insurance' AND status = 'active'
    ) THEN
      RAISE EXCEPTION 'Choose an active insurer.' USING ERRCODE = '22023';
    END IF;
    IF v_key IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.insurance_plans p WHERE public.insurer_company_key(p.provider_company) = v_key
    ) THEN
      RAISE EXCEPTION 'No plan has this insurer name.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.insurer_company_links AS l (company_key, company_name, organization_id, confirmed_by, confirmed_at)
    VALUES (v_key, btrim(p_company_name), p_organization_id, auth.uid(), now())
    ON CONFLICT (company_key) DO UPDATE
    SET company_name = excluded.company_name,
        organization_id = excluded.organization_id,
        confirmed_by = excluded.confirmed_by,
        confirmed_at = excluded.confirmed_at
    WHERE l.organization_id IS DISTINCT FROM excluded.organization_id;
  END IF;

  IF v_old.organization_id IS DISTINCT FROM p_organization_id THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (
      auth.uid(),
      'update',
      'insurer_company_links',
      COALESCE(p_organization_id, v_old.organization_id),
      jsonb_build_object('company', v_key, 'organization_id', v_old.organization_id),
      jsonb_build_object('company', v_key, 'organization_id', p_organization_id)
    );
  END IF;

  RETURN jsonb_build_object('key', v_key, 'organization_id', p_organization_id);
END;
$function$;

-- ---------------------------------------------------------------------------
-- The patient
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.patient_insurer_contacts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to see your insurer''s contact details.' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(jsonb_object_agg(pi.id, jsonb_build_object(
      'phone', c.phone, 'email', c.email, 'website', c.website, 'hours', c.hours, 'updated_at', c.updated_at
    )), '{}'::jsonb)
    FROM public.patient_insurance pi
    JOIN public.insurance_plans p ON p.id = pi.insurance_plan_id
    JOIN public.insurer_company_links l ON l.company_key = public.insurer_company_key(p.provider_company)
    JOIN public.organizations o ON o.id = l.organization_id AND o.kind = 'insurance' AND o.status = 'active'
    JOIN public.insurer_contact_details c ON c.organization_id = o.id
    WHERE pi.patient_id = auth.uid()
      AND COALESCE(c.phone, c.email, c.website) IS NOT NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.insurance_contact_details(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.insurance_save_contact_details(uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_insurer_company_links() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_insurer_company_link(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.patient_insurer_contacts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.insurance_contact_details(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.insurance_save_contact_details(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_insurer_company_links() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_insurer_company_link(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.patient_insurer_contacts() TO authenticated;

COMMENT ON FUNCTION public.patient_insurer_contacts() IS
  'QA-640 (B-M04): { own insurance record id: insurer contact details } for the signed-in patient; confirmed links only.';
