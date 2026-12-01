-- QA-231 (product decision, Slack #aryaix_ceenaix 2026-11-30): NABIDH submission per clinic
-- (CHECKLIST CLN-07, CLN-08).
--
--   * The clinic is the submitting facility: facility_nabidh_settings holds its NABIDH facility code,
--     on/off switch, alert settings and the Vault id of its NABIDH client credentials. Clients never
--     read the Vault id (column grants); they see has_credentials through clinic_nabidh_overview().
--   * Encounter close = appointment status set to 'completed'. A trigger adds one nabidh_submissions
--     row per completed appointment at a clinic with NABIDH turned on: 'queued', or 'blocked' when
--     the patient's Emirates ID is not verified or the patient is provisional. Verifying the
--     Emirates ID moves the patient's blocked rows back to the queue. Appointments completed while
--     NABIDH was off are not added later.
--   * user_profiles.emirates_id_verified_at / is_provisional (also added by the UAE Pass branch with
--     the same definition). Only server-side code (SECURITY DEFINER functions, service role) or a
--     super admin can set them; changing the Emirates ID clears the verification unless the same
--     update records a new one.
--   * Worker RPCs for the nabidh-submit edge function (service role only):
--     nabidh_claim_due_submissions(limit) and nabidh_record_submission_result(...). Outcomes:
--     sent / accepted; failed = retry with backoff (5 min * 2^attempts, max 12 h), 'failed' status
--     after max_attempts; rejected = 'failed' at once (NABIDH refused the message or it could not be
--     built); not_configured = stays queued, retried in 1 h, not counted as an attempt. Nothing is
--     marked sent without a real response from NABIDH.
--   * set_facility_nabidh_credentials / get_facility_nabidh_credentials (service role only) keep the
--     client id and secret in Supabase Vault.
--   * nabidh_raise_clinic_alerts(): hourly (pg_cron where available) notifies clinic admins and
--     managers about failed submissions, encounters blocked by an unverified Emirates ID, encounters
--     not sent after unsent_after_hours (default 48) and a DHA facility licence or NABIDH
--     credentials that expire within 30 days. The same title is not sent to a user twice in 24 h.
--   * Clinic RPCs: clinic_nabidh_overview(), clinic_update_nabidh_settings(...) (clinic admin),
--     clinic_retry_nabidh_submission(id) (clinic admin or manager).
--
-- Scheduling the worker (see docs/runbooks/nabidh-clinic-submissions.md): call the nabidh-submit
-- edge function every few minutes with the service role key or NABIDH_WORKER_SECRET, from pg_cron +
-- pg_net or an external scheduler. Without NABIDH_BASE_URL and clinic credentials every submission
-- stays queued with a "not configured" error.
-- No DROP of tables or columns. Safe to run more than once.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'nabidh_submission_status'
  ) THEN
    CREATE TYPE public.nabidh_submission_status AS ENUM ('queued', 'blocked', 'sent', 'accepted', 'failed');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Verified Emirates ID
-- ---------------------------------------------------------------------------

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS emirates_id_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_provisional boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.guard_user_profile_emirates_id_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- current_user is 'authenticated' only for direct client writes (SECURITY DEFINER functions run
  -- as their owner), so this must stay SECURITY INVOKER.
  IF current_user = 'authenticated' AND NOT public.is_current_user_super_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.emirates_id_verified_at := NULL;
    ELSE
      NEW.emirates_id_verified_at := OLD.emirates_id_verified_at;
      NEW.is_provisional := OLD.is_provisional;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.emirates_id IS DISTINCT FROM OLD.emirates_id
     AND NEW.emirates_id_verified_at IS NOT DISTINCT FROM OLD.emirates_id_verified_at THEN
    NEW.emirates_id_verified_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_user_profile_emirates_id_verification() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_user_profile_emirates_id_verification() FROM anon;

CREATE OR REPLACE TRIGGER trg_user_profiles_guard_emirates_id_verification
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_emirates_id_verification();

CREATE OR REPLACE FUNCTION public.nabidh_patient_eid_verified(p_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce((
    SELECT nullif(btrim(coalesce(up.emirates_id, '')), '') IS NOT NULL
       AND up.emirates_id_verified_at IS NOT NULL
       AND NOT up.is_provisional
    FROM public.user_profiles up
    WHERE up.user_id = p_patient_id
    LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION public.nabidh_patient_eid_verified(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_patient_eid_verified(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_patient_eid_verified(uuid) FROM authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.facility_nabidh_settings (
  facility_id uuid PRIMARY KEY REFERENCES public.facilities(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  nabidh_facility_code text,
  credentials_secret_id uuid,
  credentials_expiry date,
  alert_failed boolean NOT NULL DEFAULT true,
  alert_blocked boolean NOT NULL DEFAULT true,
  alert_unsent boolean NOT NULL DEFAULT true,
  unsent_after_hours integer NOT NULL DEFAULT 48,
  alert_expiry boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT facility_nabidh_settings_unsent_hours_chk CHECK (unsent_after_hours BETWEEN 1 AND 720),
  CONSTRAINT facility_nabidh_settings_code_chk CHECK (
    nabidh_facility_code IS NULL OR char_length(nabidh_facility_code) BETWEEN 1 AND 64
  ),
  CONSTRAINT facility_nabidh_settings_enabled_needs_code_chk CHECK (
    NOT enabled OR nabidh_facility_code IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_facility_nabidh_settings_updated_by ON public.facility_nabidh_settings (updated_by);

ALTER TABLE public.facility_nabidh_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.nabidh_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES public.facilities(id),
  appointment_id uuid NOT NULL UNIQUE REFERENCES public.appointments(id),
  patient_id uuid NOT NULL REFERENCES auth.users(id),
  doctor_id uuid NOT NULL REFERENCES auth.users(id),
  status public.nabidh_submission_status NOT NULL DEFAULT 'queued',
  blocked_reason text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 8,
  next_attempt_at timestamptz,
  last_outcome text,
  last_error text,
  nabidh_message_id text,
  payload jsonb,
  encounter_closed_at timestamptz NOT NULL DEFAULT now(),
  queued_at timestamptz,
  sent_at timestamptz,
  accepted_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nabidh_submissions_attempts_chk CHECK (attempts >= 0 AND max_attempts >= 1),
  CONSTRAINT nabidh_submissions_blocked_reason_chk CHECK (
    blocked_reason IS NULL OR blocked_reason IN ('unverified_emirates_id')
  ),
  CONSTRAINT nabidh_submissions_last_outcome_chk CHECK (
    last_outcome IS NULL OR last_outcome IN ('sent', 'accepted', 'failed', 'rejected', 'not_configured')
  )
);

CREATE INDEX IF NOT EXISTS idx_nabidh_submissions_facility_status ON public.nabidh_submissions (facility_id, status);
CREATE INDEX IF NOT EXISTS idx_nabidh_submissions_patient ON public.nabidh_submissions (patient_id);
CREATE INDEX IF NOT EXISTS idx_nabidh_submissions_doctor ON public.nabidh_submissions (doctor_id);
CREATE INDEX IF NOT EXISTS idx_nabidh_submissions_due ON public.nabidh_submissions (next_attempt_at)
  WHERE status = 'queued';

ALTER TABLE public.nabidh_submissions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.nabidh_stamp_settings_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_stamp_settings_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_stamp_settings_update() FROM anon;

CREATE OR REPLACE TRIGGER trg_facility_nabidh_settings_stamp
  BEFORE INSERT OR UPDATE ON public.facility_nabidh_settings
  FOR EACH ROW EXECUTE FUNCTION public.nabidh_stamp_settings_update();

CREATE OR REPLACE TRIGGER trg_nabidh_submissions_updated_at
  BEFORE UPDATE ON public.nabidh_submissions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- Clients: no access to the Vault id; writes only to the clinic's own non-credential settings.
REVOKE ALL ON public.facility_nabidh_settings FROM anon, authenticated;
GRANT SELECT (
  facility_id, enabled, nabidh_facility_code, credentials_expiry, alert_failed, alert_blocked,
  alert_unsent, unsent_after_hours, alert_expiry, updated_by, created_at, updated_at
) ON public.facility_nabidh_settings TO authenticated;
GRANT INSERT (
  facility_id, enabled, nabidh_facility_code, alert_failed, alert_blocked, alert_unsent,
  unsent_after_hours, alert_expiry
) ON public.facility_nabidh_settings TO authenticated;
GRANT UPDATE (
  enabled, nabidh_facility_code, alert_failed, alert_blocked, alert_unsent, unsent_after_hours,
  alert_expiry
) ON public.facility_nabidh_settings TO authenticated;

REVOKE ALL ON public.nabidh_submissions FROM anon, authenticated;
GRANT SELECT (
  id, facility_id, appointment_id, patient_id, doctor_id, status, blocked_reason, attempts,
  max_attempts, next_attempt_at, last_outcome, last_error, nabidh_message_id, encounter_closed_at,
  queued_at, sent_at, accepted_at, failed_at, created_at, updated_at
) ON public.nabidh_submissions TO authenticated;

DROP POLICY IF EXISTS "facility_nabidh_settings_clinic_member_read" ON public.facility_nabidh_settings;
CREATE POLICY "facility_nabidh_settings_clinic_member_read"
  ON public.facility_nabidh_settings
  FOR SELECT
  TO authenticated
  USING (
    public.is_current_user_super_admin()
    OR facility_id = public.current_user_clinic_facility_id()
  );

DROP POLICY IF EXISTS "facility_nabidh_settings_clinic_admin_insert" ON public.facility_nabidh_settings;
CREATE POLICY "facility_nabidh_settings_clinic_admin_insert"
  ON public.facility_nabidh_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_current_user_super_admin()
    OR (facility_id = public.current_user_clinic_facility_id() AND public.clinic_member_is_admin())
  );

DROP POLICY IF EXISTS "facility_nabidh_settings_clinic_admin_update" ON public.facility_nabidh_settings;
CREATE POLICY "facility_nabidh_settings_clinic_admin_update"
  ON public.facility_nabidh_settings
  FOR UPDATE
  TO authenticated
  USING (
    public.is_current_user_super_admin()
    OR (facility_id = public.current_user_clinic_facility_id() AND public.clinic_member_is_admin())
  )
  WITH CHECK (
    public.is_current_user_super_admin()
    OR (facility_id = public.current_user_clinic_facility_id() AND public.clinic_member_is_admin())
  );

DROP POLICY IF EXISTS "nabidh_submissions_clinic_member_read" ON public.nabidh_submissions;
CREATE POLICY "nabidh_submissions_clinic_member_read"
  ON public.nabidh_submissions
  FOR SELECT
  TO authenticated
  USING (
    public.is_current_user_super_admin()
    OR facility_id = public.current_user_clinic_facility_id()
  );

COMMENT ON TABLE public.facility_nabidh_settings IS
  'QA-231: per-clinic NABIDH submitting-facility settings. credentials_secret_id is a Supabase Vault id, never granted to clients.';
COMMENT ON TABLE public.nabidh_submissions IS
  'QA-231: one NABIDH submission per completed clinic appointment (encounter), with status, retries and alerts. Written only by triggers, the worker and SECURITY DEFINER functions.';

-- ---------------------------------------------------------------------------
-- Encounter close -> queue
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.nabidh_queue_completed_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_verified boolean;
BEGIN
  IF NEW.status <> 'completed' OR NEW.facility_id IS NULL OR NEW.is_deleted THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.facility_nabidh_settings s
    WHERE s.facility_id = NEW.facility_id AND s.enabled
  ) THEN
    RETURN NEW;
  END IF;

  v_verified := public.nabidh_patient_eid_verified(NEW.patient_id);

  INSERT INTO public.nabidh_submissions (
    facility_id, appointment_id, patient_id, doctor_id, status, blocked_reason,
    next_attempt_at, queued_at, encounter_closed_at
  )
  VALUES (
    NEW.facility_id, NEW.id, NEW.patient_id, NEW.doctor_id,
    CASE WHEN v_verified THEN 'queued' ELSE 'blocked' END::public.nabidh_submission_status,
    CASE WHEN v_verified THEN NULL ELSE 'unverified_emirates_id' END,
    CASE WHEN v_verified THEN now() END,
    CASE WHEN v_verified THEN now() END,
    now()
  )
  ON CONFLICT (appointment_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_queue_completed_appointment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_queue_completed_appointment() FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_queue_completed_appointment() FROM authenticated;

CREATE OR REPLACE TRIGGER trg_appointments_nabidh_queue_on_update
  AFTER UPDATE OF status ON public.appointments
  FOR EACH ROW
  WHEN (NEW.status = 'completed')
  EXECUTE FUNCTION public.nabidh_queue_completed_appointment();

CREATE OR REPLACE TRIGGER trg_appointments_nabidh_queue_on_insert
  AFTER INSERT ON public.appointments
  FOR EACH ROW
  WHEN (NEW.status = 'completed')
  EXECUTE FUNCTION public.nabidh_queue_completed_appointment();

-- Emirates ID verified -> blocked encounters go back to the queue.
CREATE OR REPLACE FUNCTION public.nabidh_unblock_verified_patient()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF nullif(btrim(coalesce(NEW.emirates_id, '')), '') IS NULL
     OR NEW.emirates_id_verified_at IS NULL
     OR NEW.is_provisional THEN
    RETURN NEW;
  END IF;

  UPDATE public.nabidh_submissions s
  SET status = 'queued',
      blocked_reason = NULL,
      next_attempt_at = now(),
      queued_at = now()
  WHERE s.status = 'blocked'
    AND (
      s.patient_id = NEW.user_id
      OR EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.id = s.appointment_id AND a.patient_id = NEW.user_id
      )
    );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_unblock_verified_patient() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_unblock_verified_patient() FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_unblock_verified_patient() FROM authenticated;

CREATE OR REPLACE TRIGGER trg_user_profiles_nabidh_unblock
  AFTER UPDATE OF emirates_id_verified_at, is_provisional, emirates_id ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.nabidh_unblock_verified_patient();

-- ---------------------------------------------------------------------------
-- Worker (nabidh-submit edge function, service role only)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.nabidh_claim_due_submissions(p_limit integer DEFAULT 20)
RETURNS TABLE (
  submission_id uuid,
  facility_id uuid,
  appointment_id uuid,
  attempts integer,
  nabidh_facility_code text,
  facility_name text,
  facility_license_number text,
  patient_id uuid,
  patient_emirates_id text,
  patient_full_name text,
  patient_first_name text,
  patient_last_name text,
  patient_date_of_birth date,
  patient_gender text,
  doctor_id uuid,
  doctor_full_name text,
  doctor_license_number text,
  appointment_type text,
  scheduled_at timestamptz,
  duration_minutes integer,
  encounter_closed_at timestamptz,
  chief_complaint text,
  note_subjective text,
  note_objective text,
  note_assessment text,
  note_plan text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_ids uuid[];
BEGIN
  SELECT coalesce(array_agg(d.id), '{}')
  INTO v_ids
  FROM (
    SELECT s.id
    FROM public.nabidh_submissions s
    JOIN public.facility_nabidh_settings fs ON fs.facility_id = s.facility_id AND fs.enabled
    WHERE s.status = 'queued'
      AND s.next_attempt_at <= now()
    ORDER BY s.next_attempt_at
    LIMIT v_limit
    FOR UPDATE OF s SKIP LOCKED
  ) d;

  IF cardinality(v_ids) = 0 THEN
    RETURN;
  END IF;

  -- The patient may have changed (provisional merge) or lost verification since the visit closed.
  UPDATE public.nabidh_submissions s
  SET patient_id = a.patient_id
  FROM public.appointments a
  WHERE s.id = ANY (v_ids) AND a.id = s.appointment_id AND s.patient_id <> a.patient_id;

  UPDATE public.nabidh_submissions s
  SET status = 'blocked',
      blocked_reason = 'unverified_emirates_id',
      next_attempt_at = NULL
  WHERE s.id = ANY (v_ids)
    AND NOT public.nabidh_patient_eid_verified(s.patient_id);

  -- Lease: a worker that dies mid-send leaves the row to be picked up again after 10 minutes.
  UPDATE public.nabidh_submissions s
  SET next_attempt_at = now() + interval '10 minutes'
  WHERE s.id = ANY (v_ids) AND s.status = 'queued';

  RETURN QUERY
  SELECT
    s.id,
    s.facility_id,
    s.appointment_id,
    s.attempts,
    fs.nabidh_facility_code,
    coalesce(f.name_en, f.name),
    f.license_number,
    s.patient_id,
    pp.emirates_id,
    pp.full_name,
    pp.first_name,
    pp.last_name,
    pp.date_of_birth,
    pp.gender,
    a.doctor_id,
    dp.full_name,
    dr.license_number,
    a.type::text,
    a.scheduled_at,
    a.duration_minutes,
    s.encounter_closed_at,
    a.chief_complaint,
    cn.subjective,
    cn.objective,
    cn.assessment,
    cn.plan
  FROM public.nabidh_submissions s
  JOIN public.facility_nabidh_settings fs ON fs.facility_id = s.facility_id
  JOIN public.facilities f ON f.id = s.facility_id
  JOIN public.appointments a ON a.id = s.appointment_id
  LEFT JOIN public.user_profiles pp ON pp.user_id = s.patient_id
  LEFT JOIN public.user_profiles dp ON dp.user_id = a.doctor_id
  LEFT JOIN public.doctor_profiles dr ON dr.user_id = a.doctor_id
  LEFT JOIN LATERAL (
    SELECT n.subjective, n.objective, n.assessment, n.plan
    FROM public.consultation_notes n
    WHERE n.appointment_id = s.appointment_id AND NOT n.is_deleted
    ORDER BY n.updated_at DESC
    LIMIT 1
  ) cn ON true
  WHERE s.id = ANY (v_ids) AND s.status = 'queued'
  ORDER BY s.next_attempt_at, s.id;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_claim_due_submissions(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_claim_due_submissions(integer) FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_claim_due_submissions(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.nabidh_claim_due_submissions(integer) TO service_role;

COMMENT ON FUNCTION public.nabidh_claim_due_submissions(integer) IS
  'QA-231 worker: claims due queued NABIDH submissions (10-minute lease) with the data needed for the FHIR bundle; re-blocks patients whose Emirates ID is no longer verified.';

CREATE OR REPLACE FUNCTION public.nabidh_record_submission_result(
  p_id uuid,
  p_outcome text,
  p_message_id text DEFAULT NULL,
  p_error text DEFAULT NULL,
  p_payload jsonb DEFAULT NULL
)
RETURNS public.nabidh_submission_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.nabidh_submissions%ROWTYPE;
  v_error text := left(nullif(btrim(coalesce(p_error, '')), ''), 2000);
  v_message_id text := left(nullif(btrim(coalesce(p_message_id, '')), ''), 200);
  v_attempts integer;
BEGIN
  IF p_outcome NOT IN ('sent', 'accepted', 'failed', 'rejected', 'not_configured') THEN
    RAISE EXCEPTION 'Unknown NABIDH outcome: %', p_outcome USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.nabidh_submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NABIDH submission not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Only a queued row is being sent; a sent row may still be confirmed (accepted) or refused later.
  IF NOT (
    v_row.status = 'queued'
    OR (v_row.status = 'sent' AND p_outcome IN ('accepted', 'rejected'))
  ) THEN
    RETURN v_row.status;
  END IF;

  IF p_outcome = 'not_configured' THEN
    UPDATE public.nabidh_submissions
    SET last_outcome = 'not_configured',
        last_error = coalesce(v_error, 'NABIDH is not configured for this clinic.'),
        next_attempt_at = now() + interval '1 hour'
    WHERE id = p_id;
    RETURN 'queued';
  END IF;

  v_attempts := v_row.attempts + CASE WHEN v_row.status = 'queued' THEN 1 ELSE 0 END;

  IF p_outcome IN ('sent', 'accepted') THEN
    UPDATE public.nabidh_submissions
    SET status = p_outcome::public.nabidh_submission_status,
        attempts = v_attempts,
        last_outcome = p_outcome,
        last_error = NULL,
        nabidh_message_id = coalesce(v_message_id, nabidh_message_id),
        payload = coalesce(p_payload, payload),
        next_attempt_at = NULL,
        sent_at = coalesce(sent_at, now()),
        accepted_at = CASE WHEN p_outcome = 'accepted' THEN now() ELSE accepted_at END
    WHERE id = p_id;
    RETURN p_outcome::public.nabidh_submission_status;
  END IF;

  IF p_outcome = 'rejected' OR v_attempts >= v_row.max_attempts THEN
    UPDATE public.nabidh_submissions
    SET status = 'failed',
        attempts = v_attempts,
        last_outcome = p_outcome,
        last_error = coalesce(v_error, 'NABIDH submission failed.'),
        next_attempt_at = NULL,
        failed_at = now()
    WHERE id = p_id;
    RETURN 'failed';
  END IF;

  UPDATE public.nabidh_submissions
  SET attempts = v_attempts,
      last_outcome = 'failed',
      last_error = coalesce(v_error, 'NABIDH submission failed.'),
      next_attempt_at = now() + least(
        interval '5 minutes' * power(2, least(v_row.attempts, 12)),
        interval '12 hours'
      )
  WHERE id = p_id;
  RETURN 'queued';
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_record_submission_result(uuid, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_record_submission_result(uuid, text, text, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_record_submission_result(uuid, text, text, text, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.nabidh_record_submission_result(uuid, text, text, text, jsonb) TO service_role;

COMMENT ON FUNCTION public.nabidh_record_submission_result(uuid, text, text, text, jsonb) IS
  'QA-231 worker: records a NABIDH attempt. sent/accepted; failed = retry with backoff until max_attempts; rejected = failed now; not_configured = stays queued, retried in 1 hour, not counted.';

-- ---------------------------------------------------------------------------
-- Credentials (Supabase Vault, service role only)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_facility_nabidh_credentials(
  p_facility_id uuid,
  p_client_id text,
  p_client_secret text,
  p_expiry date,
  p_updated_by uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_client_id text := btrim(coalesce(p_client_id, ''));
  v_client_secret text := coalesce(p_client_secret, '');
  v_name text := 'nabidh_credentials_' || p_facility_id::text;
  v_secret text;
  v_secret_id uuid;
BEGIN
  IF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NULL
     OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault is not available in this database; NABIDH credentials cannot be stored.'
      USING ERRCODE = '0A000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.facilities WHERE id = p_facility_id AND NOT is_deleted) THEN
    RAISE EXCEPTION 'Clinic not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_client_id = '' OR char_length(v_client_id) > 200 THEN
    RAISE EXCEPTION 'Enter the NABIDH client ID (at most 200 characters).' USING ERRCODE = '22023';
  END IF;
  IF btrim(v_client_secret) = '' OR char_length(v_client_secret) > 1000 THEN
    RAISE EXCEPTION 'Enter the NABIDH client secret (at most 1000 characters).' USING ERRCODE = '22023';
  END IF;
  IF p_expiry IS NULL OR p_expiry < (now() AT TIME ZONE 'Asia/Dubai')::date THEN
    RAISE EXCEPTION 'Enter a credentials expiry date that has not passed.' USING ERRCODE = '22023';
  END IF;

  v_secret := jsonb_build_object('client_id', v_client_id, 'client_secret', v_client_secret)::text;

  SELECT s.credentials_secret_id INTO v_secret_id
  FROM public.facility_nabidh_settings s
  WHERE s.facility_id = p_facility_id;

  IF v_secret_id IS NULL OR NOT EXISTS (SELECT 1 FROM vault.secrets WHERE id = v_secret_id) THEN
    SELECT id INTO v_secret_id FROM vault.secrets WHERE name = v_name;
  END IF;

  IF v_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(v_secret, v_name, 'NABIDH client credentials for clinic ' || p_facility_id::text);
  ELSE
    PERFORM vault.update_secret(v_secret_id, v_secret, v_name);
  END IF;

  INSERT INTO public.facility_nabidh_settings (facility_id, credentials_secret_id, credentials_expiry, updated_by)
  VALUES (p_facility_id, v_secret_id, p_expiry, p_updated_by)
  ON CONFLICT (facility_id) DO UPDATE
  SET credentials_secret_id = EXCLUDED.credentials_secret_id,
      credentials_expiry = EXCLUDED.credentials_expiry,
      updated_by = coalesce(EXCLUDED.updated_by, facility_nabidh_settings.updated_by);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (p_updated_by, 'update', 'facility_nabidh_settings', p_facility_id, NULL,
          jsonb_build_object('credentials', 'replaced', 'credentials_expiry', p_expiry));
END;
$$;

REVOKE ALL ON FUNCTION public.set_facility_nabidh_credentials(uuid, text, text, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_facility_nabidh_credentials(uuid, text, text, date, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.set_facility_nabidh_credentials(uuid, text, text, date, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.set_facility_nabidh_credentials(uuid, text, text, date, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_facility_nabidh_credentials(p_facility_id uuid)
RETURNS TABLE (client_id text, client_secret text, credentials_expiry date)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_secret_id uuid;
  v_expiry date;
  v_secret jsonb;
BEGIN
  SELECT s.credentials_secret_id, s.credentials_expiry INTO v_secret_id, v_expiry
  FROM public.facility_nabidh_settings s
  WHERE s.facility_id = p_facility_id;

  IF v_secret_id IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN;
  END IF;

  SELECT ds.decrypted_secret::jsonb INTO v_secret
  FROM vault.decrypted_secrets ds
  WHERE ds.id = v_secret_id;

  IF v_secret IS NULL THEN
    RETURN;
  END IF;

  client_id := v_secret ->> 'client_id';
  client_secret := v_secret ->> 'client_secret';
  credentials_expiry := v_expiry;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.get_facility_nabidh_credentials(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_facility_nabidh_credentials(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.get_facility_nabidh_credentials(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_facility_nabidh_credentials(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.nabidh_notify_clinic_managers(p_facility_id uuid, p_title text, p_body text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT m.user_id, 'alert', p_title, p_body, '/clinic/settings'
  FROM public.clinic_portal_members m
  WHERE m.facility_id = p_facility_id
    AND m.is_active
    AND m.portal_role IN ('clinic_admin', 'clinic_manager')
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = m.user_id
        AND n.title = p_title
        AND n.created_at > now() - interval '24 hours'
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_notify_clinic_managers(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_notify_clinic_managers(uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_notify_clinic_managers(uuid, text, text) FROM authenticated;

CREATE OR REPLACE FUNCTION public.nabidh_raise_clinic_alerts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_fac record;
  v_n integer;
  v_total integer := 0;
BEGIN
  FOR v_fac IN
    SELECT s.*, f.license_expiry AS facility_license_expiry
    FROM public.facility_nabidh_settings s
    JOIN public.facilities f ON f.id = s.facility_id
    WHERE s.enabled AND NOT f.is_deleted
  LOOP
    IF v_fac.alert_failed THEN
      SELECT count(*) INTO v_n FROM public.nabidh_submissions
      WHERE facility_id = v_fac.facility_id AND status = 'failed';
      IF v_n > 0 THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'NABIDH submissions failed',
          format('%s completed visit(s) could not be sent to NABIDH. Open Settings to review and retry.', v_n));
      END IF;
    END IF;

    IF v_fac.alert_blocked THEN
      SELECT count(*) INTO v_n FROM public.nabidh_submissions
      WHERE facility_id = v_fac.facility_id AND status = 'blocked';
      IF v_n > 0 THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'NABIDH: Emirates ID not verified',
          format('%s completed visit(s) are waiting for the patient''s Emirates ID to be verified before they can be sent to NABIDH.', v_n));
      END IF;
    END IF;

    IF v_fac.alert_unsent THEN
      SELECT count(*) INTO v_n FROM public.nabidh_submissions
      WHERE facility_id = v_fac.facility_id
        AND status IN ('queued', 'blocked', 'failed')
        AND encounter_closed_at < now() - make_interval(hours => v_fac.unsent_after_hours);
      IF v_n > 0 THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'NABIDH: visits not sent',
          format('%s completed visit(s) have not been sent to NABIDH after %s hours.', v_n, v_fac.unsent_after_hours));
      END IF;
    END IF;

    IF v_fac.alert_expiry THEN
      IF v_fac.facility_license_expiry IS NOT NULL AND v_fac.facility_license_expiry < v_today THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'DHA facility licence has expired',
          format('Your DHA facility licence expired on %s. NABIDH submissions need a valid licence.', v_fac.facility_license_expiry));
      ELSIF v_fac.facility_license_expiry IS NOT NULL AND v_fac.facility_license_expiry <= v_today + 30 THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'DHA facility licence expires soon',
          format('Your DHA facility licence expires on %s.', v_fac.facility_license_expiry));
      END IF;

      IF v_fac.credentials_expiry IS NOT NULL AND v_fac.credentials_expiry < v_today THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'NABIDH credentials have expired',
          format('Your NABIDH credentials expired on %s. Enter new credentials in Settings.', v_fac.credentials_expiry));
      ELSIF v_fac.credentials_expiry IS NOT NULL AND v_fac.credentials_expiry <= v_today + 30 THEN
        v_total := v_total + public.nabidh_notify_clinic_managers(v_fac.facility_id,
          'NABIDH credentials expire soon',
          format('Your NABIDH credentials expire on %s. Enter new credentials in Settings before then.', v_fac.credentials_expiry));
      END IF;
    END IF;
  END LOOP;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.nabidh_raise_clinic_alerts() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nabidh_raise_clinic_alerts() FROM anon;
REVOKE ALL ON FUNCTION public.nabidh_raise_clinic_alerts() FROM authenticated;

COMMENT ON FUNCTION public.nabidh_raise_clinic_alerts() IS
  'QA-231: hourly; notifies clinic admins and managers of failed, blocked and unsent NABIDH submissions and expiring DHA licence / NABIDH credentials (same title at most once per user per 24 h).';

-- ---------------------------------------------------------------------------
-- Clinic portal
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clinic_nabidh_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_settings public.facility_nabidh_settings%ROWTYPE;
  v_has_settings boolean;
  v_facility record;
  v_counts jsonb;
  v_recent jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL THEN
    RAISE EXCEPTION 'Only active clinic staff can view NABIDH status.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings FROM public.facility_nabidh_settings WHERE facility_id = v_facility_id;
  v_has_settings := FOUND;

  SELECT license_number, license_expiry INTO v_facility FROM public.facilities WHERE id = v_facility_id;

  SELECT jsonb_build_object(
           'queued', count(*) FILTER (WHERE status = 'queued'),
           'blocked', count(*) FILTER (WHERE status = 'blocked'),
           'sent', count(*) FILTER (WHERE status = 'sent'),
           'accepted', count(*) FILTER (WHERE status = 'accepted'),
           'failed', count(*) FILTER (WHERE status = 'failed'))
  INTO v_counts
  FROM public.nabidh_submissions
  WHERE facility_id = v_facility_id;

  SELECT coalesce(jsonb_agg(r ORDER BY r.encounter_closed_at DESC), '[]'::jsonb)
  INTO v_recent
  FROM (
    SELECT s.id, s.appointment_id, coalesce(up.full_name, '') AS patient_name, s.status,
           s.blocked_reason, s.attempts, s.max_attempts, s.next_attempt_at, s.last_outcome,
           s.last_error, s.encounter_closed_at, s.sent_at, s.accepted_at, s.failed_at
    FROM public.nabidh_submissions s
    LEFT JOIN public.user_profiles up ON up.user_id = s.patient_id
    WHERE s.facility_id = v_facility_id
    ORDER BY s.encounter_closed_at DESC
    LIMIT 25
  ) r;

  RETURN jsonb_build_object(
    'facility_id', v_facility_id,
    'is_admin', public.clinic_member_is_admin(),
    'can_manage', public.clinic_member_can_manage(),
    'settings', CASE WHEN v_has_settings THEN jsonb_build_object(
      'enabled', v_settings.enabled,
      'nabidh_facility_code', v_settings.nabidh_facility_code,
      'alert_failed', v_settings.alert_failed,
      'alert_blocked', v_settings.alert_blocked,
      'alert_unsent', v_settings.alert_unsent,
      'unsent_after_hours', v_settings.unsent_after_hours,
      'alert_expiry', v_settings.alert_expiry,
      'updated_at', v_settings.updated_at
    ) END,
    'has_credentials', v_has_settings AND v_settings.credentials_secret_id IS NOT NULL,
    'credentials_expiry', v_settings.credentials_expiry,
    'facility_license_number', v_facility.license_number,
    'facility_license_expiry', v_facility.license_expiry,
    'counts', v_counts,
    'recent', v_recent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_nabidh_overview() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_nabidh_overview() FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_nabidh_overview() TO authenticated;

CREATE OR REPLACE FUNCTION public.clinic_update_nabidh_settings(
  p_enabled boolean,
  p_nabidh_facility_code text,
  p_alert_failed boolean,
  p_alert_blocked boolean,
  p_alert_unsent boolean,
  p_alert_expiry boolean,
  p_unsent_after_hours integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_code text := nullif(btrim(coalesce(p_nabidh_facility_code, '')), '');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL OR NOT public.clinic_member_is_admin() THEN
    RAISE EXCEPTION 'Only the clinic admin can change NABIDH settings.' USING ERRCODE = '42501';
  END IF;
  IF v_code IS NOT NULL AND v_code !~ '^[A-Za-z0-9._-]{1,64}$' THEN
    RAISE EXCEPTION 'The NABIDH facility code can only use letters, numbers, dots, dashes and underscores (at most 64).'
      USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_enabled, false) AND v_code IS NULL THEN
    RAISE EXCEPTION 'Enter the NABIDH facility code before turning NABIDH on.' USING ERRCODE = '22023';
  END IF;
  IF p_unsent_after_hours IS NULL OR p_unsent_after_hours NOT BETWEEN 1 AND 720 THEN
    RAISE EXCEPTION 'The unsent alert must be between 1 and 720 hours.' USING ERRCODE = '22023';
  END IF;

  SELECT to_jsonb(s) - 'credentials_secret_id' INTO v_old
  FROM public.facility_nabidh_settings s WHERE s.facility_id = v_facility_id;

  INSERT INTO public.facility_nabidh_settings (
    facility_id, enabled, nabidh_facility_code, alert_failed, alert_blocked, alert_unsent,
    alert_expiry, unsent_after_hours
  )
  VALUES (
    v_facility_id, coalesce(p_enabled, false), v_code, coalesce(p_alert_failed, true),
    coalesce(p_alert_blocked, true), coalesce(p_alert_unsent, true), coalesce(p_alert_expiry, true),
    p_unsent_after_hours
  )
  ON CONFLICT (facility_id) DO UPDATE
  SET enabled = EXCLUDED.enabled,
      nabidh_facility_code = EXCLUDED.nabidh_facility_code,
      alert_failed = EXCLUDED.alert_failed,
      alert_blocked = EXCLUDED.alert_blocked,
      alert_unsent = EXCLUDED.alert_unsent,
      alert_expiry = EXCLUDED.alert_expiry,
      unsent_after_hours = EXCLUDED.unsent_after_hours
  RETURNING to_jsonb(facility_nabidh_settings) - 'credentials_secret_id' INTO v_new;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), CASE WHEN v_old IS NULL THEN 'create' ELSE 'update' END::public.audit_action,
          'facility_nabidh_settings', v_facility_id, v_old, v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_update_nabidh_settings(boolean, text, boolean, boolean, boolean, boolean, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_update_nabidh_settings(boolean, text, boolean, boolean, boolean, boolean, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_update_nabidh_settings(boolean, text, boolean, boolean, boolean, boolean, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.clinic_retry_nabidh_submission(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility_id uuid := public.current_user_clinic_facility_id();
  v_row public.nabidh_submissions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_facility_id IS NULL OR NOT public.clinic_member_can_manage() THEN
    RAISE EXCEPTION 'Only the clinic admin or manager can retry NABIDH submissions.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.nabidh_submissions
  WHERE id = p_id AND facility_id = v_facility_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NABIDH submission not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status NOT IN ('failed', 'queued') THEN
    RAISE EXCEPTION 'Only failed or queued submissions can be retried.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.nabidh_submissions
  SET status = 'queued',
      next_attempt_at = now(),
      queued_at = coalesce(queued_at, now()),
      failed_at = NULL,
      max_attempts = greatest(max_attempts, attempts + 1)
  WHERE id = p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_retry_nabidh_submission(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_retry_nabidh_submission(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_retry_nabidh_submission(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Schedule alerts hourly
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); schedule public.nabidh_raise_clinic_alerts() hourly another way.', SQLERRM;
    RETURN;
  END;

  PERFORM cron.schedule('nabidh-raise-clinic-alerts', '15 * * * *', 'SELECT public.nabidh_raise_clinic_alerts();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule nabidh-raise-clinic-alerts (%); schedule public.nabidh_raise_clinic_alerts() hourly another way.', SQLERRM;
END $$;
