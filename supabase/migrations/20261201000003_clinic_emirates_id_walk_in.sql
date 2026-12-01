-- QA-192 / CLN-01, CLN-03, CLN-04 (product decisions, 2026-11-30).
--
-- Emirates ID is the master identifier; the mobile number is only a contact field. For a walk-in
-- patient the clinic types the full Emirates ID:
--   * exact match only (no name, mobile or partial search): the clinic sees the name and a masked
--     date of birth (birth year only) and can book;
--   * opening the patient's records needs the patient's consent, given in the CeenAiX app from the
--     notification or by scanning / typing the code shown at reception (clinic_record_consents);
--     clinic_has_record_consent() is the check for any clinic record view;
--   * no match: the clinic registers a provisional patient (Edge Function clinic-walk-in-patient
--     creates the sign-in account, then calls create_provisional_patient_profile). When the patient
--     later signs in with a verified Emirates ID (UAE Pass), apply_verified_emirates_id() merges
--     the provisional record into that account;
--   * every lookup is logged (staff, clinic, time, outcome; the ID itself is not stored) and
--     limited to 30 per staff member per 10 minutes and 300 per clinic per hour.
-- user_profiles gains emirates_id_verified_at (set only by trusted code, e.g. UAE Pass), and
-- is_provisional / provisional_facility_id / merged_into_user_id. Patients can still type their
-- Emirates ID, but cannot mark it verified; changing it clears the verification.
--
-- No data is deleted. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Identity columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS emirates_id_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_provisional boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provisional_facility_id uuid REFERENCES public.facilities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS merged_into_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_provisional_facility
  ON public.user_profiles(provisional_facility_id) WHERE provisional_facility_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_profiles_merged_into
  ON public.user_profiles(merged_into_user_id) WHERE merged_into_user_id IS NOT NULL;

-- 15 digits starting with 784 (dashes and spaces ignored), else NULL.
CREATE OR REPLACE FUNCTION public.normalize_emirates_id(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN d ~ '^784[0-9]{12}$' THEN d
    ELSE NULL
  END
  FROM (SELECT regexp_replace(coalesce(p_value, ''), '[\s-]', '', 'g') AS d) s;
$$;

GRANT EXECUTE ON FUNCTION public.normalize_emirates_id(text) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_user_profiles_emirates_id_normalized
  ON public.user_profiles (public.normalize_emirates_id(emirates_id))
  WHERE public.normalize_emirates_id(emirates_id) IS NOT NULL;

-- Not SECURITY DEFINER on purpose: current_user is 'authenticated' only for direct API writes.
CREATE OR REPLACE FUNCTION public.guard_user_profile_identity_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'authenticated' OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.emirates_id_verified_at := NULL;
    NEW.is_provisional := false;
    NEW.provisional_facility_id := NULL;
    NEW.merged_into_user_id := NULL;
    RETURN NEW;
  END IF;

  NEW.is_provisional := OLD.is_provisional;
  NEW.provisional_facility_id := OLD.provisional_facility_id;
  NEW.merged_into_user_id := OLD.merged_into_user_id;
  IF public.normalize_emirates_id(NEW.emirates_id) IS DISTINCT FROM public.normalize_emirates_id(OLD.emirates_id) THEN
    NEW.emirates_id_verified_at := NULL;
  ELSE
    NEW.emirates_id_verified_at := OLD.emirates_id_verified_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_profile_identity_fields ON public.user_profiles;
CREATE TRIGGER trg_guard_user_profile_identity_fields
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_identity_fields();

-- ---------------------------------------------------------------------------
-- 2. Lookup log and rate limit
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clinic_patient_lookups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
  staff_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  looked_up_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('matched', 'no_match', 'ambiguous', 'invalid', 'rate_limited', 'provisional_created')),
  matched_patient_id uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_clinic_patient_lookups_staff_time
  ON public.clinic_patient_lookups(staff_user_id, looked_up_at DESC);
CREATE INDEX IF NOT EXISTS idx_clinic_patient_lookups_facility_time
  ON public.clinic_patient_lookups(facility_id, looked_up_at DESC);
CREATE INDEX IF NOT EXISTS idx_clinic_patient_lookups_patient
  ON public.clinic_patient_lookups(matched_patient_id) WHERE matched_patient_id IS NOT NULL;

ALTER TABLE public.clinic_patient_lookups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clinic_patient_lookups_read" ON public.clinic_patient_lookups;
CREATE POLICY "clinic_patient_lookups_read"
  ON public.clinic_patient_lookups
  FOR SELECT
  TO authenticated
  USING (
    public.is_current_user_super_admin()
    OR (facility_id = public.current_user_clinic_facility_id() AND public.clinic_member_is_admin())
  );

COMMENT ON TABLE public.clinic_patient_lookups IS
  'CLN-03: every walk-in Emirates ID lookup (staff, clinic, time, outcome). The Emirates ID is not stored. Written only by SECURITY DEFINER functions.';

CREATE OR REPLACE FUNCTION public.log_clinic_patient_lookup(
  p_facility_id uuid,
  p_outcome text,
  p_patient_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  INSERT INTO public.clinic_patient_lookups (facility_id, staff_user_id, outcome, matched_patient_id)
  VALUES (p_facility_id, auth.uid(), p_outcome, p_patient_id);
$$;

REVOKE ALL ON FUNCTION public.log_clinic_patient_lookup(uuid, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.log_clinic_patient_lookup(uuid, text, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.log_clinic_patient_lookup(uuid, text, uuid) FROM authenticated;

-- True when the caller has used up the lookup allowance.
CREATE OR REPLACE FUNCTION public.clinic_patient_lookup_limited(p_facility_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    (SELECT count(*) FROM public.clinic_patient_lookups l
      WHERE l.staff_user_id = auth.uid()
        AND l.looked_up_at > now() - interval '10 minutes'
        AND l.outcome <> 'rate_limited') >= 30
    OR
    (SELECT count(*) FROM public.clinic_patient_lookups l
      WHERE l.facility_id = p_facility_id
        AND l.looked_up_at > now() - interval '1 hour'
        AND l.outcome <> 'rate_limited') >= 300;
$$;

REVOKE ALL ON FUNCTION public.clinic_patient_lookup_limited(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_patient_lookup_limited(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.clinic_patient_lookup_limited(uuid) FROM authenticated;

-- ---------------------------------------------------------------------------
-- 3. Record access consent
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'clinic_record_consent_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.clinic_record_consent_status AS ENUM ('pending', 'approved', 'declined', 'revoked');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.clinic_record_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status public.clinic_record_consent_status NOT NULL DEFAULT 'pending',
  approval_method text CHECK (approval_method IN ('in_app', 'reception_code')),
  reception_code_hash text,
  reception_code_expires_at timestamptz,
  decided_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_record_consents_open
  ON public.clinic_record_consents(facility_id, patient_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_clinic_record_consents_patient
  ON public.clinic_record_consents(patient_id, status);
CREATE INDEX IF NOT EXISTS idx_clinic_record_consents_requested_by
  ON public.clinic_record_consents(requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_record_consents_code
  ON public.clinic_record_consents(reception_code_hash) WHERE reception_code_hash IS NOT NULL;

DROP TRIGGER IF EXISTS trg_clinic_record_consents_updated_at ON public.clinic_record_consents;
CREATE TRIGGER trg_clinic_record_consents_updated_at
  BEFORE UPDATE ON public.clinic_record_consents
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.clinic_record_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clinic_record_consents_read" ON public.clinic_record_consents;
CREATE POLICY "clinic_record_consents_read"
  ON public.clinic_record_consents
  FOR SELECT
  TO authenticated
  USING (
    patient_id = auth.uid()
    OR facility_id = public.current_user_clinic_facility_id()
    OR public.is_current_user_super_admin()
  );

COMMENT ON TABLE public.clinic_record_consents IS
  'QA-192 / CLN-03: a patient''s consent for a clinic to open their records. Approved in the patient app (in_app) or with the code shown at reception (reception_code); valid for one year unless revoked. Written only by SECURITY DEFINER functions.';

CREATE OR REPLACE FUNCTION public.clinic_has_record_consent(p_facility_id uuid, p_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.clinic_record_consents c
    WHERE c.facility_id = p_facility_id
      AND c.patient_id = p_patient_id
      AND c.status = 'approved'
      AND (c.expires_at IS NULL OR c.expires_at > now())
  );
$$;

REVOKE ALL ON FUNCTION public.clinic_has_record_consent(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_has_record_consent(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_has_record_consent(uuid, uuid) TO authenticated;

-- Clinic asks a patient for record access. Returns the request id and a one-time reception code
-- (valid 15 minutes; only its hash is stored) that the patient can scan or type in the app.
CREATE OR REPLACE FUNCTION public.clinic_request_record_consent(p_patient_id uuid)
RETURNS TABLE(consent_id uuid, status public.clinic_record_consent_status, reception_code text, reception_code_expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_row public.clinic_record_consents%ROWTYPE;
  v_code text;
  v_clinic_name text;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to request record access.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = p_patient_id AND up.role = 'patient' AND up.merged_into_user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Patient not found.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.clinic_record_consents c
  SET status = 'revoked', revoked_at = now()
  WHERE c.facility_id = v_facility_id AND c.patient_id = p_patient_id
    AND c.status = 'approved' AND c.expires_at IS NOT NULL AND c.expires_at <= now();

  SELECT * INTO v_row FROM public.clinic_record_consents c
  WHERE c.facility_id = v_facility_id AND c.patient_id = p_patient_id AND c.status IN ('pending', 'approved')
  FOR UPDATE;

  IF FOUND AND v_row.status = 'approved' THEN
    RETURN QUERY SELECT v_row.id, v_row.status, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  IF FOUND THEN
    UPDATE public.clinic_record_consents c
    SET reception_code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
        reception_code_expires_at = now() + interval '15 minutes',
        requested_by = auth.uid(),
        requested_at = now()
    WHERE c.id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.clinic_record_consents (
      facility_id, patient_id, requested_by, reception_code_hash, reception_code_expires_at
    )
    VALUES (
      v_facility_id, p_patient_id, auth.uid(),
      encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), now() + interval '15 minutes'
    )
    RETURNING * INTO v_row;

    SELECT NULLIF(btrim(coalesce(f.name_en, f.name)), '') INTO v_clinic_name
    FROM public.facilities f WHERE f.id = v_facility_id;

    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      p_patient_id,
      'system',
      'Clinic asks to open your records',
      COALESCE(v_clinic_name, 'A clinic') || ' asks for access to your health records. Approve or decline in CeenAiX.',
      '/patient/clinic-access'
    );
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (auth.uid(), 'create', 'clinic_record_consents', v_row.id,
          jsonb_build_object('facility_id', v_facility_id, 'patient_id', p_patient_id, 'status', v_row.status));

  RETURN QUERY SELECT v_row.id, v_row.status, v_code, v_row.reception_code_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_request_record_consent(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_request_record_consent(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_request_record_consent(uuid) TO authenticated;

-- Patient approves / declines a request (from the notification), approves with the reception
-- code, or revokes an approval.
CREATE OR REPLACE FUNCTION public.patient_decide_record_consent(
  p_consent_id uuid DEFAULT NULL,
  p_decision text DEFAULT 'approve',
  p_reception_code text DEFAULT NULL
)
RETURNS public.clinic_record_consent_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.clinic_record_consents%ROWTYPE;
  v_code text := upper(regexp_replace(coalesce(p_reception_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_next public.clinic_record_consent_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to answer this request.' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approve', 'decline', 'revoke') THEN
    RAISE EXCEPTION 'Unknown decision.' USING ERRCODE = '22023';
  END IF;

  IF v_code <> '' THEN
    SELECT * INTO v_row FROM public.clinic_record_consents c
    WHERE c.reception_code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex')
      AND c.patient_id = auth.uid()
      AND c.status = 'pending'
      AND c.reception_code_expires_at > now()
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This code is not valid or has expired. Ask the reception for a new one.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    SELECT * INTO v_row FROM public.clinic_record_consents c
    WHERE c.id = p_consent_id AND c.patient_id = auth.uid()
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Request not found.' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF p_decision = 'revoke' THEN
    IF v_row.status <> 'approved' THEN
      RAISE EXCEPTION 'Only an approved access can be withdrawn.' USING ERRCODE = '22023';
    END IF;
    v_next := 'revoked';
  ELSE
    IF v_row.status <> 'pending' THEN
      RAISE EXCEPTION 'This request was already answered.' USING ERRCODE = '22023';
    END IF;
    v_next := CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'declined' END;
  END IF;

  UPDATE public.clinic_record_consents c
  SET status = v_next,
      approval_method = CASE WHEN v_next = 'approved' THEN CASE WHEN v_code <> '' THEN 'reception_code' ELSE 'in_app' END ELSE c.approval_method END,
      decided_at = CASE WHEN p_decision = 'revoke' THEN c.decided_at ELSE now() END,
      expires_at = CASE WHEN v_next = 'approved' THEN now() + interval '1 year' ELSE c.expires_at END,
      revoked_at = CASE WHEN v_next = 'revoked' THEN now() ELSE c.revoked_at END,
      reception_code_hash = NULL,
      reception_code_expires_at = NULL
  WHERE c.id = v_row.id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), 'update', 'clinic_record_consents', v_row.id,
          jsonb_build_object('status', v_row.status),
          jsonb_build_object('status', v_next, 'method', CASE WHEN v_code <> '' THEN 'reception_code' ELSE 'in_app' END));

  RETURN v_next;
END;
$$;

REVOKE ALL ON FUNCTION public.patient_decide_record_consent(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_decide_record_consent(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_decide_record_consent(uuid, text, text) TO authenticated;

-- Patient's list of clinic access requests, with the clinic name.
CREATE OR REPLACE FUNCTION public.patient_record_consents()
RETURNS TABLE(
  id uuid, facility_id uuid, clinic_name text, status public.clinic_record_consent_status,
  requested_at timestamptz, decided_at timestamptz, expires_at timestamptz, approval_method text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.id, c.facility_id, coalesce(NULLIF(btrim(f.name_en), ''), f.name), c.status,
         c.requested_at, c.decided_at, c.expires_at, c.approval_method
  FROM public.clinic_record_consents c
  JOIN public.facilities f ON f.id = c.facility_id
  WHERE c.patient_id = auth.uid()
  ORDER BY (c.status = 'pending') DESC, c.requested_at DESC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.patient_record_consents() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_record_consents() FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_record_consents() TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Walk-in lookup
-- ---------------------------------------------------------------------------

-- Always returns one row so the attempt stays logged (an error would roll the log back):
-- outcome matched / no_match / invalid / ambiguous / rate_limited; patient fields only when matched.
CREATE OR REPLACE FUNCTION public.clinic_lookup_patient_by_emirates_id(p_emirates_id text)
RETURNS TABLE(
  outcome text, patient_id uuid, full_name text, birth_year integer, is_provisional boolean,
  emirates_id_verified boolean, has_record_consent boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_eid text := public.normalize_emirates_id(p_emirates_id);
  v_count integer;
  v_verified integer;
  v_hit public.user_profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL OR NOT public.clinic_member_can_manage() THEN
    RAISE EXCEPTION 'Not authorized to look up patients.' USING ERRCODE = '42501';
  END IF;

  IF public.clinic_patient_lookup_limited(v_facility_id) THEN
    PERFORM public.log_clinic_patient_lookup(v_facility_id, 'rate_limited');
    RETURN QUERY SELECT 'rate_limited'::text, NULL::uuid, NULL::text, NULL::integer, NULL::boolean, NULL::boolean, NULL::boolean;
    RETURN;
  END IF;

  IF v_eid IS NULL THEN
    PERFORM public.log_clinic_patient_lookup(v_facility_id, 'invalid');
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::text, NULL::integer, NULL::boolean, NULL::boolean, NULL::boolean;
    RETURN;
  END IF;

  SELECT count(*), count(*) FILTER (WHERE up.emirates_id_verified_at IS NOT NULL)
  INTO v_count, v_verified
  FROM public.user_profiles up
  WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
    AND up.role = 'patient'
    AND up.merged_into_user_id IS NULL;

  IF v_count = 0 THEN
    PERFORM public.log_clinic_patient_lookup(v_facility_id, 'no_match');
    RETURN QUERY SELECT 'no_match'::text, NULL::uuid, NULL::text, NULL::integer, NULL::boolean, NULL::boolean, NULL::boolean;
    RETURN;
  END IF;

  -- The same ID typed by more than one account: use the verified one if there is exactly one,
  -- otherwise refuse instead of guessing.
  IF v_count > 1 AND v_verified <> 1 THEN
    PERFORM public.log_clinic_patient_lookup(v_facility_id, 'ambiguous');
    RETURN QUERY SELECT 'ambiguous'::text, NULL::uuid, NULL::text, NULL::integer, NULL::boolean, NULL::boolean, NULL::boolean;
    RETURN;
  END IF;

  SELECT up.* INTO v_hit
  FROM public.user_profiles up
  WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
    AND up.role = 'patient'
    AND up.merged_into_user_id IS NULL
    AND (v_count = 1 OR up.emirates_id_verified_at IS NOT NULL)
  LIMIT 1;

  PERFORM public.log_clinic_patient_lookup(v_facility_id, 'matched', v_hit.user_id);

  RETURN QUERY SELECT
    'matched'::text, v_hit.user_id, v_hit.full_name, extract(year FROM v_hit.date_of_birth)::integer,
    v_hit.is_provisional, v_hit.emirates_id_verified_at IS NOT NULL,
    public.clinic_has_record_consent(v_facility_id, v_hit.user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_lookup_patient_by_emirates_id(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_lookup_patient_by_emirates_id(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_lookup_patient_by_emirates_id(text) TO authenticated;

COMMENT ON FUNCTION public.clinic_lookup_patient_by_emirates_id(text) IS
  'QA-192 / CLN-03: exact full Emirates ID lookup for clinic admins / managers. Returns the outcome and, when matched, name, birth year (masked date of birth) and consent state; every attempt is logged and rate-limited.';

-- ---------------------------------------------------------------------------
-- 5. Provisional patients
-- ---------------------------------------------------------------------------

-- Checks done by the Edge Function with the clinic member's own session before it creates the
-- sign-in account: allowed, not rate-limited, valid ID and no existing patient with it.
CREATE OR REPLACE FUNCTION public.clinic_walk_in_precheck(p_emirates_id text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_eid text := public.normalize_emirates_id(p_emirates_id);
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL OR NOT public.clinic_member_can_manage() THEN
    RAISE EXCEPTION 'Not authorized to register patients.' USING ERRCODE = '42501';
  END IF;
  IF public.clinic_patient_lookup_limited(v_facility_id) THEN
    RAISE EXCEPTION 'Too many lookups. Please wait a few minutes.' USING ERRCODE = 'PT429';
  END IF;
  IF v_eid IS NULL THEN
    RAISE EXCEPTION 'Enter the full 15-digit Emirates ID (784-XXXX-XXXXXXX-X).' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
      AND up.role = 'patient' AND up.merged_into_user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'A patient with this Emirates ID already exists. Look them up instead.' USING ERRCODE = '23505';
  END IF;
  RETURN v_facility_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_walk_in_precheck(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_walk_in_precheck(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_walk_in_precheck(text) TO authenticated;

-- Service role only (Edge Function clinic-walk-in-patient), after it created the auth user.
CREATE OR REPLACE FUNCTION public.create_provisional_patient_profile(
  p_user_id uuid,
  p_facility_id uuid,
  p_staff_user_id uuid,
  p_emirates_id text,
  p_full_name text,
  p_date_of_birth date DEFAULT NULL,
  p_gender text DEFAULT NULL,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_eid text := public.normalize_emirates_id(p_emirates_id);
  v_name text := NULLIF(left(btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g')), 120), '');
BEGIN
  IF v_eid IS NULL THEN
    RAISE EXCEPTION 'Enter the full 15-digit Emirates ID (784-XXXX-XXXXXXX-X).' USING ERRCODE = '22023';
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Enter the patient''s full name.' USING ERRCODE = '22023';
  END IF;
  IF p_date_of_birth IS NOT NULL AND (p_date_of_birth > current_date OR p_date_of_birth < date '1900-01-01') THEN
    RAISE EXCEPTION 'Enter a valid date of birth.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clinic_portal_members m
    WHERE m.user_id = p_staff_user_id AND m.facility_id = p_facility_id AND m.is_active
      AND m.portal_role IN ('clinic_admin', 'clinic_manager')
  ) THEN
    RAISE EXCEPTION 'Not authorized to register patients.' USING ERRCODE = '42501';
  END IF;
  -- Two staff registering the same ID at once: only one wins.
  PERFORM pg_advisory_xact_lock(hashtextextended('walk-in-eid:' || v_eid, 0));
  IF EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
      AND up.role = 'patient' AND up.merged_into_user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'A patient with this Emirates ID already exists. Look them up instead.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.user_profiles (
    user_id, role, full_name, first_name, last_name, date_of_birth, gender, emirates_id, phone,
    is_provisional, provisional_facility_id
  )
  VALUES (
    p_user_id, 'patient', v_name, split_part(v_name, ' ', 1),
    NULLIF(btrim(substr(v_name, char_length(split_part(v_name, ' ', 1)) + 1)), ''),
    p_date_of_birth, NULLIF(btrim(coalesce(p_gender, '')), ''), v_eid,
    NULLIF(btrim(coalesce(p_phone, '')), ''), true, p_facility_id
  );

  INSERT INTO public.clinic_patient_lookups (facility_id, staff_user_id, outcome, matched_patient_id)
  VALUES (p_facility_id, p_staff_user_id, 'provisional_created', p_user_id);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (p_staff_user_id, 'create', 'user_profiles', p_user_id,
          jsonb_build_object('provisional', true, 'facility_id', p_facility_id));

  RETURN p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_provisional_patient_profile(uuid, uuid, uuid, text, text, date, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_provisional_patient_profile(uuid, uuid, uuid, text, text, date, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.create_provisional_patient_profile(uuid, uuid, uuid, text, text, date, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_provisional_patient_profile(uuid, uuid, uuid, text, text, date, text, text) TO service_role;

-- Service role only (UAE Pass sign-in, CLN-02): records a verified Emirates ID on an account and
-- merges a provisional patient with the same ID into it: every patient_id column, notifications,
-- conversations and clinic consents move to the verified account; the provisional profile is
-- kept (merged_into_user_id) for the audit trail. Rows that cannot move because the verified
-- account already has an equivalent row stay with the provisional profile and are reported.
CREATE OR REPLACE FUNCTION public.apply_verified_emirates_id(p_user_id uuid, p_emirates_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_eid text := public.normalize_emirates_id(p_emirates_id);
  v_provisional uuid;
  v_table record;
  v_moved jsonb := '{}'::jsonb;
  v_skipped text[] := '{}';
  v_count integer;
BEGIN
  IF v_eid IS NULL THEN
    RAISE EXCEPTION 'Not a valid Emirates ID.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'Profile not found.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('walk-in-eid:' || v_eid, 0));

  -- Another verified account already holds this ID: never take it over.
  IF EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
      AND up.user_id <> p_user_id
      AND up.emirates_id_verified_at IS NOT NULL
      AND up.merged_into_user_id IS NULL
  ) THEN
    RAISE EXCEPTION 'This Emirates ID is already verified on another account.' USING ERRCODE = '23505';
  END IF;

  SELECT up.user_id INTO v_provisional
  FROM public.user_profiles up
  WHERE public.normalize_emirates_id(up.emirates_id) = v_eid
    AND up.user_id <> p_user_id
    AND up.is_provisional
    AND up.merged_into_user_id IS NULL
  ORDER BY up.created_at
  LIMIT 1;

  IF v_provisional IS NULL THEN
    UPDATE public.user_profiles
    SET emirates_id = v_eid, emirates_id_verified_at = now(), is_provisional = false
    WHERE user_id = p_user_id;
    RETURN jsonb_build_object('merged_from', NULL);
  END IF;

  FOR v_table IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' AND c.column_name = 'patient_id' AND c.data_type = 'uuid'
    ORDER BY c.table_name
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.%I SET patient_id = $1 WHERE patient_id = $2', v_table.table_name)
        USING p_user_id, v_provisional;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      IF v_count > 0 THEN
        v_moved := v_moved || jsonb_build_object(v_table.table_name, v_count);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped || (v_table.table_name || ' (' || SQLSTATE || ')');
    END;
  END LOOP;

  UPDATE public.notifications SET user_id = p_user_id WHERE user_id = v_provisional;

  UPDATE public.conversations
  SET participant_ids = (
    SELECT jsonb_agg(DISTINCT CASE WHEN e = v_provisional::text THEN p_user_id::text ELSE e END)
    FROM jsonb_array_elements_text(participant_ids) e
  )
  WHERE participant_ids ? v_provisional::text;

  -- Clinic threads (20261201000004_clinic_shared_inbox) name the outside person directly.
  UPDATE public.conversations SET counterparty_user_id = p_user_id WHERE counterparty_user_id = v_provisional;

  UPDATE public.user_profiles target
  SET date_of_birth = coalesce(target.date_of_birth, prov.date_of_birth),
      gender = coalesce(target.gender, prov.gender)
  FROM public.user_profiles prov
  WHERE target.user_id = p_user_id AND prov.user_id = v_provisional;

  UPDATE public.user_profiles
  SET merged_into_user_id = p_user_id
  WHERE user_id = v_provisional;

  -- Verify only after the provisional rows have moved: AFTER UPDATE triggers on the verification
  -- (e.g. NABIDH unblocking) must see the merged records.
  UPDATE public.user_profiles
  SET emirates_id = v_eid, emirates_id_verified_at = now(), is_provisional = false
  WHERE user_id = p_user_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (p_user_id, 'update', 'user_profiles', v_provisional,
          jsonb_build_object('provisional', true),
          jsonb_build_object('merged_into_user_id', p_user_id, 'moved', v_moved, 'skipped', to_jsonb(v_skipped)));

  RETURN jsonb_build_object('merged_from', v_provisional, 'moved', v_moved, 'skipped', to_jsonb(v_skipped));
END;
$$;

REVOKE ALL ON FUNCTION public.apply_verified_emirates_id(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_verified_emirates_id(uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.apply_verified_emirates_id(uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.apply_verified_emirates_id(uuid, text) TO service_role;

-- UAE Pass sign-in (CLN-02): the account that verified this Emirates ID, if any.
CREATE OR REPLACE FUNCTION public.find_user_by_verified_emirates_id(p_emirates_id text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT up.user_id
  FROM public.user_profiles up
  WHERE public.normalize_emirates_id(up.emirates_id) = public.normalize_emirates_id(p_emirates_id)
    AND up.emirates_id_verified_at IS NOT NULL
    AND up.merged_into_user_id IS NULL
    AND NOT up.is_provisional
  ORDER BY up.emirates_id_verified_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_user_by_verified_emirates_id(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.find_user_by_verified_emirates_id(text) FROM anon;
REVOKE ALL ON FUNCTION public.find_user_by_verified_emirates_id(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.find_user_by_verified_emirates_id(text) TO service_role;
