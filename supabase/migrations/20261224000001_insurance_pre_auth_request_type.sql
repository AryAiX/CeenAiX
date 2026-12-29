-- QA-616 (Q5, B-I07 / B-I08): pre-authorization response deadlines by request type, and an
-- "overdue" notice for the insurance team.
--
-- Manager decision (Parnia, 24 Dec 2026): Dubai's claims rules (DHIC Claims Management Policy
-- Directive PD-05-2025, effective 16 Nov 2025) set elective outpatient 6 hours, elective inpatient
-- 24 hours and emergency immediately. So a pre-auth gets a request type and its deadline follows
-- from it. An insurer may set a stricter target, never a looser one. The values are to be checked
-- against the original directive before release; until then the app shows them as targets and
-- never as "DHA requires".
--
-- 1. insurance_pre_authorizations.request_type: outpatient / inpatient / emergency (NULL = not set
--    yet; rows from before this migration keep their saved due time).
-- 2. insurance_payer_profiles.preauth_target_outpatient_minutes (1–360) and
--    preauth_target_inpatient_minutes (1–1,440): the insurer's own stricter targets (NULL = 6 h / 24 h).
-- 3. insurance_pre_auth_target_minutes(org, type): emergency 0, outpatient min(360, insurer),
--    inpatient min(1440, insurer).
-- 4. Trigger trg_insurance_pre_auth_due: when a pre-auth has a type, sla_due_at = requested_at +
--    target, worked out on insert and when the type or the request time changes. Any other change
--    keeps the due time, so nobody can loosen it by hand.
-- 5. insurance_set_pre_auth_request_type(pre_auth, type): staff of that insurer, open pre-auths
--    only; audited.
-- 6. insurance_set_pre_auth_targets(org, outpatient_minutes, inpatient_minutes): staff of that
--    insurer; NULL = the standard target; never looser than the standard; audited. New targets
--    apply to requests received from then on (open requests keep their deadline).
-- 7. Overdue notice (B-I08): insurance_notify_overdue_pre_auths() notifies the insurer's members
--    once when an open pre-auth passes its deadline ("Pre-authorization overdue"), every 5 minutes
--    with pg_cron where the database has it. Pre-auths already overdue when this runs are marked as
--    notified, so the first run doesn't send a flood of old notices.
--
-- New columns, functions and a trigger only: safe to run twice, no DROP.

ALTER TABLE public.insurance_pre_authorizations
  ADD COLUMN IF NOT EXISTS request_type text,
  ADD COLUMN IF NOT EXISTS overdue_notified_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_pre_authorizations_request_type_chk'
      AND conrelid = 'public.insurance_pre_authorizations'::regclass
  ) THEN
    ALTER TABLE public.insurance_pre_authorizations
      ADD CONSTRAINT insurance_pre_authorizations_request_type_chk
      CHECK (request_type IS NULL OR request_type IN ('outpatient', 'inpatient', 'emergency'));
  END IF;
END
$$;

ALTER TABLE public.insurance_payer_profiles
  ADD COLUMN IF NOT EXISTS preauth_target_outpatient_minutes integer,
  ADD COLUMN IF NOT EXISTS preauth_target_inpatient_minutes integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_payer_profiles_preauth_targets_chk'
      AND conrelid = 'public.insurance_payer_profiles'::regclass
  ) THEN
    ALTER TABLE public.insurance_payer_profiles
      ADD CONSTRAINT insurance_payer_profiles_preauth_targets_chk
      CHECK (
        (preauth_target_outpatient_minutes IS NULL OR preauth_target_outpatient_minutes BETWEEN 1 AND 360)
        AND (preauth_target_inpatient_minutes IS NULL OR preauth_target_inpatient_minutes BETWEEN 1 AND 1440)
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_insurance_preauth_open_due
  ON public.insurance_pre_authorizations (sla_due_at)
  WHERE status IN ('review', 'overdue') AND overdue_notified_at IS NULL;

CREATE OR REPLACE FUNCTION public.insurance_pre_auth_target_minutes(p_organization_id uuid, p_request_type text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_request_type
    WHEN 'emergency' THEN 0
    WHEN 'outpatient' THEN LEAST(360, coalesce((
      SELECT p.preauth_target_outpatient_minutes FROM public.insurance_payer_profiles p
       WHERE p.organization_id = p_organization_id), 360))
    WHEN 'inpatient' THEN LEAST(1440, coalesce((
      SELECT p.preauth_target_inpatient_minutes FROM public.insurance_payer_profiles p
       WHERE p.organization_id = p_organization_id), 1440))
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.insurance_pre_auth_target_minutes(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_pre_auth_target_minutes(uuid, text) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_insurance_pre_auth_due()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.request_type IS DISTINCT FROM OLD.request_type
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
    IF NEW.request_type IS NOT NULL THEN
      NEW.sla_due_at := NEW.requested_at
        + make_interval(mins => public.insurance_pre_auth_target_minutes(NEW.organization_id, NEW.request_type));
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.sla_due_at IS DISTINCT FROM OLD.sla_due_at THEN
      -- A new deadline gets its own overdue notice.
      NEW.overdue_notified_at := NULL;
    END IF;
  ELSIF NEW.request_type IS NOT NULL THEN
    -- With a type, the deadline only comes from the type.
    NEW.sla_due_at := OLD.sla_due_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_insurance_pre_auth_due() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_insurance_pre_auth_due() FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_insurance_pre_auth_due'
      AND tgrelid = 'public.insurance_pre_authorizations'::regclass
  ) THEN
    CREATE TRIGGER trg_insurance_pre_auth_due
      BEFORE INSERT OR UPDATE ON public.insurance_pre_authorizations
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_insurance_pre_auth_due();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.insurance_set_pre_auth_request_type(p_pre_auth_id uuid, p_request_type text)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.insurance_pre_authorizations%ROWTYPE;
  v_due timestamptz;
BEGIN
  SELECT * INTO v_row FROM public.insurance_pre_authorizations WHERE id = p_pre_auth_id FOR UPDATE;
  IF NOT FOUND OR public.is_current_user_ops_org(v_row.organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only staff of this insurer can set the request type.' USING ERRCODE = '42501';
  END IF;
  IF p_request_type IS NULL OR p_request_type NOT IN ('outpatient', 'inpatient', 'emergency') THEN
    RAISE EXCEPTION 'Unsupported request type: %', p_request_type USING ERRCODE = '22023';
  END IF;
  IF v_row.status NOT IN ('review', 'overdue') THEN
    RAISE EXCEPTION 'This pre-authorization has already been decided.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.insurance_pre_authorizations
     SET request_type = p_request_type, updated_at = now()
   WHERE id = p_pre_auth_id
  RETURNING sla_due_at INTO v_due;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(), 'update', 'insurance_pre_authorizations', p_pre_auth_id,
    jsonb_build_object('request_type', v_row.request_type, 'sla_due_at', v_row.sla_due_at),
    jsonb_build_object('event', 'request_type', 'request_type', p_request_type, 'sla_due_at', v_due)
  );
  RETURN v_due;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_set_pre_auth_request_type(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_set_pre_auth_request_type(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_set_pre_auth_request_type(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.insurance_set_pre_auth_request_type(uuid, text) IS
  'QA-616 (Q5): sets an open pre-auth''s request type; its deadline follows from the type (staff of that insurer; audited).';

CREATE OR REPLACE FUNCTION public.insurance_set_pre_auth_targets(
  p_organization_id uuid,
  p_outpatient_minutes integer,
  p_inpatient_minutes integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old record;
BEGIN
  IF public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only staff of this insurer can set its response targets.' USING ERRCODE = '42501';
  END IF;
  IF p_outpatient_minutes IS NOT NULL AND (p_outpatient_minutes < 1 OR p_outpatient_minutes > 360) THEN
    RAISE EXCEPTION 'The outpatient target must be between 1 minute and 6 hours.' USING ERRCODE = '22023';
  END IF;
  IF p_inpatient_minutes IS NOT NULL AND (p_inpatient_minutes < 1 OR p_inpatient_minutes > 1440) THEN
    RAISE EXCEPTION 'The inpatient target must be between 1 minute and 24 hours.' USING ERRCODE = '22023';
  END IF;

  SELECT preauth_target_outpatient_minutes AS outpatient, preauth_target_inpatient_minutes AS inpatient
    INTO v_old
    FROM public.insurance_payer_profiles
   WHERE organization_id = p_organization_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This insurer has no profile yet.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.insurance_payer_profiles
     SET preauth_target_outpatient_minutes = p_outpatient_minutes,
         preauth_target_inpatient_minutes = p_inpatient_minutes
   WHERE organization_id = p_organization_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(), 'update', 'insurance_payer_profiles', p_organization_id,
    jsonb_build_object('outpatient_minutes', v_old.outpatient, 'inpatient_minutes', v_old.inpatient),
    jsonb_build_object('event', 'pre_auth_targets', 'outpatient_minutes', p_outpatient_minutes, 'inpatient_minutes', p_inpatient_minutes)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_set_pre_auth_targets(uuid, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_set_pre_auth_targets(uuid, integer, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_set_pre_auth_targets(uuid, integer, integer) TO authenticated;

COMMENT ON FUNCTION public.insurance_set_pre_auth_targets(uuid, integer, integer) IS
  'QA-616 (Q5): the insurer''s own pre-auth response targets in minutes (NULL = 6 h outpatient / 24 h inpatient; never looser). Audited.';

CREATE OR REPLACE FUNCTION public.insurance_notify_overdue_pre_auths()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row record;
  v_count integer := 0;
BEGIN
  FOR v_row IN
    SELECT id, organization_id, external_ref
      FROM public.insurance_pre_authorizations
     WHERE status IN ('review', 'overdue')
       AND overdue_notified_at IS NULL
       AND sla_due_at < now()
     ORDER BY sla_due_at
     LIMIT 500
     FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.notify_insurance_members(
      v_row.organization_id,
      'system',
      'Pre-authorization overdue',
      format('Pre-authorization %s has passed its response target.', v_row.external_ref),
      '/insurance/preauth'
    );
    UPDATE public.insurance_pre_authorizations SET overdue_notified_at = now() WHERE id = v_row.id;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_notify_overdue_pre_auths() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_notify_overdue_pre_auths() FROM anon, authenticated;

-- Pre-auths already overdue now are not announced on the first run.
UPDATE public.insurance_pre_authorizations
   SET overdue_notified_at = now()
 WHERE overdue_notified_at IS NULL
   AND status IN ('review', 'overdue')
   AND sla_due_at < now();

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); run public.insurance_notify_overdue_pre_auths() every 5 minutes another way.', SQLERRM;
    RETURN;
  END;
  PERFORM cron.schedule('insurance-notify-overdue-pre-auths', '*/5 * * * *', 'SELECT public.insurance_notify_overdue_pre_auths();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule insurance-notify-overdue-pre-auths (%); run it every 5 minutes another way.', SQLERRM;
END
$$;

NOTIFY pgrst, 'reload schema';
