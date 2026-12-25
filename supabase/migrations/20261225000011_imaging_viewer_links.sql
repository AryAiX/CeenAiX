-- QA-641 (backlog B-L09): a link to the images of an imaging study.
--
-- QA-434 removed a fake image viewer from the lab's radiology reports. Decided by the managers
-- (24 Dec 2026): radiology staff can save a link to the study in the lab's own image system (PACS).
-- The allowed PACS addresses are set per lab by a super admin and are empty at first, and nothing is
-- shown until one is set. The link never holds a patient name, a patient ID or a login token. The
-- lab and the ordering doctor see it; the patient does not.
--
-- lab_viewer_addresses         allowed PACS host names per lab ("pacs.example.ae", with a port if
--                              needed). The match is exact: other names under it are not allowed.
-- lab_imaging_viewer_links     one link per study. It is its own table, not a column of
--                              lab_portal_imaging_studies, because a patient can read the row of a
--                              released study there.
-- Both tables are closed (row security on, no policies, no grants); only these functions use them:
--
-- admin_lab_viewer_addresses()                 super admin: every lab with its allowed addresses.
-- admin_set_lab_viewer_address(lab, host, on)  super admin: allow or remove an address (audited).
-- imaging_viewer_link(study)                   the lab's staff and the ordering doctor: the link, only
--                                              while its address is still allowed. Lab staff also get
--                                              the allowed addresses.
-- lab_set_imaging_viewer_link(study, url)      the lab's staff: save, change or remove (null) a link
--                                              (audited without the link itself).
--
-- Safe to run twice: IF NOT EXISTS and CREATE OR REPLACE only, no DROP.

CREATE TABLE IF NOT EXISTS public.lab_viewer_addresses (
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  host text NOT NULL,
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lab_id, host)
);

CREATE TABLE IF NOT EXISTS public.lab_imaging_viewer_links (
  study_id uuid PRIMARY KEY REFERENCES public.lab_portal_imaging_studies(id) ON DELETE CASCADE,
  url text NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_imaging_viewer_links_https_chk CHECK (url LIKE 'https://%')
);

ALTER TABLE public.lab_viewer_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_imaging_viewer_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lab_viewer_addresses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.lab_imaging_viewer_links FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.lab_viewer_addresses IS
  'QA-641 (B-L09): PACS host names each lab may link to, set by a super admin.';
COMMENT ON TABLE public.lab_imaging_viewer_links IS
  'QA-641 (B-L09): image viewer link per study. Never shown to patients; read only through imaging_viewer_link().';

-- "https://Pacs.Example.ae:8443/viewer" -> "pacs.example.ae:8443"; null when it is not https.
CREATE OR REPLACE FUNCTION public.viewer_url_host(p_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
  SELECT regexp_replace(lower(substring(COALESCE(p_url, '') FROM '^https://([^/?#]+)')), ':443$', '');
$function$;

REVOKE ALL ON FUNCTION public.viewer_url_host(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Super admin: allowed addresses
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_lab_viewer_addresses()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage viewer addresses.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object('labs', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'name', l.name,
      'is_active', l.is_active,
      'addresses', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'host', a.host,
          'added_at', a.added_at,
          'links', (
            SELECT count(*)
            FROM public.lab_imaging_viewer_links v
            JOIN public.lab_portal_imaging_studies s ON s.id = v.study_id
            WHERE s.lab_id = l.id AND public.viewer_url_host(v.url) = a.host
          )
        ) ORDER BY a.host), '[]'::jsonb)
        FROM public.lab_viewer_addresses a
        WHERE a.lab_id = l.id
      )
    ) ORDER BY lower(l.name), l.id), '[]'::jsonb)
    FROM public.lab_profiles l
    WHERE l.is_active OR EXISTS (SELECT 1 FROM public.lab_viewer_addresses a WHERE a.lab_id = l.id)
  ));
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_lab_viewer_address(p_lab_id uuid, p_host text, p_allowed boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_host text := regexp_replace(lower(btrim(COALESCE(p_host, ''))), ':443$', '');
  v_changed integer;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can manage viewer addresses.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.lab_profiles WHERE id = p_lab_id) THEN
    RAISE EXCEPTION 'Laboratory not found.' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_host) > 253
     OR v_host !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(:[0-9]{2,5})?$' THEN
    RAISE EXCEPTION 'The viewer address is not valid.' USING ERRCODE = '22023';
  END IF;

  IF p_allowed IS TRUE THEN
    INSERT INTO public.lab_viewer_addresses (lab_id, host, added_by)
    VALUES (p_lab_id, v_host, auth.uid())
    ON CONFLICT (lab_id, host) DO NOTHING;
  ELSE
    DELETE FROM public.lab_viewer_addresses WHERE lab_id = p_lab_id AND host = v_host;
  END IF;
  GET DIAGNOSTICS v_changed = ROW_COUNT;

  IF v_changed > 0 THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (
      auth.uid(), 'update', 'lab_viewer_addresses', p_lab_id,
      jsonb_build_object('host', v_host, 'allowed', p_allowed IS NOT TRUE),
      jsonb_build_object('host', v_host, 'allowed', p_allowed IS TRUE)
    );
  END IF;

  RETURN jsonb_build_object('host', v_host, 'allowed', p_allowed IS TRUE);
END;
$function$;

-- ---------------------------------------------------------------------------
-- The lab and the ordering doctor
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.imaging_viewer_link(p_study_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_study public.lab_portal_imaging_studies%ROWTYPE;
  v_lab boolean;
  v_link public.lab_imaging_viewer_links%ROWTYPE;
  v_hosts text[];
BEGIN
  SELECT * INTO v_study FROM public.lab_portal_imaging_studies
  WHERE id = p_study_id AND NOT COALESCE(is_deleted, false);

  v_lab := v_study.id IS NOT NULL AND public.is_current_user_in_lab(v_study.lab_id) IS TRUE;
  IF auth.uid() IS NULL OR v_study.id IS NULL OR NOT (
    v_lab
    OR v_study.doctor_id IS NOT DISTINCT FROM auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.appointments a WHERE a.id = v_study.appointment_id AND a.doctor_id = auth.uid()
    )
  ) THEN
    RAISE EXCEPTION 'Only the lab and the ordering doctor can open the images of this study.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(host ORDER BY host), '{}') INTO v_hosts
  FROM public.lab_viewer_addresses WHERE lab_id = v_study.lab_id;
  SELECT * INTO v_link FROM public.lab_imaging_viewer_links
  WHERE study_id = v_study.id AND public.viewer_url_host(url) = ANY (v_hosts);

  RETURN jsonb_build_object(
    'url', v_link.url,
    'updated_at', v_link.updated_at,
    'can_edit', v_lab,
    'addresses', CASE WHEN v_lab THEN to_jsonb(v_hosts) ELSE '[]'::jsonb END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.lab_set_imaging_viewer_link(p_study_id uuid, p_url text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_url text := NULLIF(btrim(COALESCE(p_url, '')), '');
  v_study public.lab_portal_imaging_studies%ROWTYPE;
  v_old text;
  v_host text;
  v_words text;
  v_name text;
BEGIN
  SELECT * INTO v_study FROM public.lab_portal_imaging_studies
  WHERE id = p_study_id AND NOT COALESCE(is_deleted, false)
  FOR UPDATE;
  IF auth.uid() IS NULL OR v_study.id IS NULL OR public.is_current_user_in_lab(v_study.lab_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only lab members can save the viewer link of their own studies.' USING ERRCODE = '42501';
  END IF;

  SELECT url INTO v_old FROM public.lab_imaging_viewer_links WHERE study_id = p_study_id;

  IF v_url IS NOT NULL THEN
    v_host := public.viewer_url_host(v_url);
    -- "%" is refused because encoded text could hide what the next checks look for.
    IF length(v_url) > 500 OR v_url !~ '^https://[A-Za-z0-9.:/?#&=_~,;+!*()|^$''-]+$' OR v_host IS NULL THEN
      RAISE EXCEPTION 'The viewer link is not valid.' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lab_viewer_addresses WHERE lab_id = v_study.lab_id AND host = v_host) THEN
      RAISE EXCEPTION 'The viewer link must start with an allowed address.' USING ERRCODE = '22023';
    END IF;

    -- A login token or password, by its parameter name or its shape (JWT).
    IF v_url ~* '[?&#;/](([a-z]+[_-]?)?(token|jwt|password|passwd|secret|signature)|pwd|pass|api[_-]?key|key|sig|auth|authorization|session|session[_-]?id|sid|ticket|code|user|user[_-]?name|user[_-]?id|login)='
       OR v_url ~ 'eyJ[A-Za-z0-9_-]{8,}' THEN
      RAISE EXCEPTION 'The viewer link has a login token.' USING ERRCODE = '22023';
    END IF;

    -- A patient parameter, an Emirates ID, the patient's own ID here, or a part of the patient's name.
    v_words := ' ' || lower(regexp_replace(substring(v_url FROM '^https://[^/?#]+(.*)$'), '[^A-Za-z0-9]+', ' ', 'g')) || ' ';
    IF v_url ~* '[?&#;/](patient[a-z_-]*|pat[_-]?(id|name)|pt[_-]?(id|name)|pid|mrn|emirates[_-]?id|eid|dob|birth[a-z_-]*|(first|last|full|family|given)?[_-]?name|phone|mobile|email)='
       OR v_url ~ '(^|[^0-9])784-?(19|20)[0-9]{2}-?[0-9]{7}-?[0-9]([^0-9]|$)'
       OR (v_study.patient_id IS NOT NULL AND position(v_study.patient_id::text IN lower(v_url)) > 0) THEN
      RAISE EXCEPTION 'The viewer link has patient details.' USING ERRCODE = '22023';
    END IF;
    FOR v_name IN
      SELECT w FROM regexp_split_to_table(lower(COALESCE(v_study.patient_name, '')), '[^[:alnum:]]+') w WHERE length(w) >= 3
      UNION ALL
      SELECT regexp_replace(lower(COALESCE(v_study.patient_name, '')), '[^a-z0-9]+', '', 'g')
    LOOP
      IF length(v_name) >= 3 AND position(' ' || v_name || ' ' IN v_words) > 0 THEN
        RAISE EXCEPTION 'The viewer link has patient details.' USING ERRCODE = '22023';
      END IF;
    END LOOP;

    INSERT INTO public.lab_imaging_viewer_links AS v (study_id, url, updated_by, updated_at)
    VALUES (p_study_id, v_url, auth.uid(), now())
    ON CONFLICT (study_id) DO UPDATE
    SET url = excluded.url, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    WHERE v.url IS DISTINCT FROM excluded.url;
  ELSE
    DELETE FROM public.lab_imaging_viewer_links WHERE study_id = p_study_id;
  END IF;

  IF v_old IS DISTINCT FROM v_url THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (
      auth.uid(), 'update', 'lab_imaging_viewer_links', p_study_id,
      jsonb_build_object('has_link', v_old IS NOT NULL, 'host', public.viewer_url_host(v_old)),
      jsonb_build_object('has_link', v_url IS NOT NULL, 'host', v_host)
    );
  END IF;

  RETURN public.imaging_viewer_link(p_study_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_lab_viewer_addresses() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_lab_viewer_address(uuid, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.imaging_viewer_link(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lab_set_imaging_viewer_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_lab_viewer_addresses() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_lab_viewer_address(uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.imaging_viewer_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lab_set_imaging_viewer_link(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.imaging_viewer_link(uuid) IS
  'QA-641 (B-L09): image viewer link of one study, for the lab''s staff and the ordering doctor only.';
