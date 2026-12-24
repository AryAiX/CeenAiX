-- QA-618 (Q5, B-D06): critical lab results reach the doctor, with reminders, escalation and a
-- recorded acknowledgement.
--
-- Manager decision (Parnia, 24 Dec 2026): alert the ordering doctor at once, remind at 15 and 30
-- minutes, and at 60 minutes escalate to the lab supervisor and the clinic. Record who acknowledged
-- the result and when; opening the result is not acknowledging it. The minutes are shown as "your
-- target" (not as a rule).
--
-- Before: a critical result only appeared in the lab portal ("doctor not told yet"); the lab phoned
-- the doctor and recorded it (QA-383). Nothing reached the doctor in the app, and nothing recorded
-- that the doctor had acknowledged it.
--
-- 1. lab_portal_critical_values gets doctor_id and facility_id (the ordering doctor, and the clinic
--    of the visit when the order came from one), doctor_alerted_at, reminded_15_at, reminded_30_at,
--    escalated_at, acknowledged_at and acknowledged_by. Filled by trigger for new critical values;
--    rows from before this migration get no alerts (so old results don't send a flood).
-- 2. The doctor is notified at once (title "Critical lab result"). Notices carry the order code
--    only: no patient, test or value in the text.
-- 3. lab_escalate_critical_results(), every minute with pg_cron where the database has it:
--    a reminder to the doctor at 15 and at 30 minutes, then at 60 minutes "Critical result not
--    acknowledged" to the lab's supervisors (staff whose role is supervisor, pathologist, director
--    or manager; all active lab staff if there is none) and to the clinic's portal members (the
--    visit's clinic, or the clinics the doctor works at). Each step at most once per result.
-- 4. doctor_acknowledge_critical_result(lab_order_item): only the ordering doctor; records
--    acknowledged_at / acknowledged_by once; audited. Further reminders stop. The doctor now knows,
--    so a value the lab had not marked as told yet is marked as told too (the lab's banner clears
--    and the results can be released, QA-396).
-- 5. The ordering doctor can read the critical values of their own orders (new SELECT policy).
--
-- New columns, functions, a policy and a trigger only: safe to run twice, no DROP.

ALTER TABLE public.lab_portal_critical_values
  ADD COLUMN IF NOT EXISTS doctor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS facility_id uuid REFERENCES public.facilities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS doctor_alerted_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminded_15_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminded_30_at timestamptz,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS acknowledged_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lab_critical_values_unacknowledged
  ON public.lab_portal_critical_values (doctor_alerted_at)
  WHERE acknowledged_at IS NULL AND escalated_at IS NULL AND doctor_alerted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lab_critical_values_doctor
  ON public.lab_portal_critical_values (doctor_id)
  WHERE doctor_id IS NOT NULL;

-- The order code used in notices (never the patient, the test or the value).
CREATE OR REPLACE FUNCTION public.lab_critical_order_code(p_lab_order_item_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(NULLIF(btrim(lo.lab_order_code), ''), upper(left(lo.id::text, 8)))
    FROM public.lab_order_items i
    JOIN public.lab_orders lo ON lo.id = i.lab_order_id
   WHERE i.id = p_lab_order_item_id;
$$;

REVOKE ALL ON FUNCTION public.lab_critical_order_code(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_critical_order_code(uuid) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_lab_critical_value_route()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.lab_order_item_id IS NOT NULL AND NEW.doctor_id IS NULL THEN
    SELECT lo.doctor_id, a.facility_id
      INTO NEW.doctor_id, NEW.facility_id
      FROM public.lab_order_items i
      JOIN public.lab_orders lo ON lo.id = i.lab_order_id
      LEFT JOIN public.appointments a ON a.id = lo.appointment_id
     WHERE i.id = NEW.lab_order_item_id;
  END IF;
  IF NEW.doctor_id IS NOT NULL AND NEW.acknowledged_at IS NULL THEN
    NEW.doctor_alerted_at := coalesce(NEW.doctor_alerted_at, now());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_lab_critical_value_route() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_lab_critical_value_route() FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_lab_critical_value_alert_doctor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.doctor_id IS NOT NULL AND NEW.doctor_alerted_at IS NOT NULL AND NEW.acknowledged_at IS NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      NEW.doctor_id, 'alert', 'Critical lab result',
      'A critical lab result on order ' || coalesce(public.lab_critical_order_code(NEW.lab_order_item_id), '—')
        || ' needs your acknowledgement.',
      '/doctor/lab-orders'
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_lab_critical_value_alert_doctor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_lab_critical_value_alert_doctor() FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_critical_value_route'
      AND tgrelid = 'public.lab_portal_critical_values'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_critical_value_route
      BEFORE INSERT ON public.lab_portal_critical_values
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_lab_critical_value_route();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_critical_value_alert_doctor'
      AND tgrelid = 'public.lab_portal_critical_values'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_critical_value_alert_doctor
      AFTER INSERT ON public.lab_portal_critical_values
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_lab_critical_value_alert_doctor();
  END IF;
END
$$;

-- The ordering doctor reads the critical values of their own orders.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polname = 'lab_portal_critical_values_read_ordering_doctor'
      AND polrelid = 'public.lab_portal_critical_values'::regclass
  ) THEN
    CREATE POLICY lab_portal_critical_values_read_ordering_doctor
      ON public.lab_portal_critical_values
      FOR SELECT TO authenticated
      USING (doctor_id = auth.uid());
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.doctor_acknowledge_critical_result(p_lab_order_item_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_doctor uuid := auth.uid();
  v_ids uuid[];
  v_name text;
  v_now timestamptz := now();
BEGIN
  IF v_doctor IS NULL OR NOT EXISTS (
    SELECT 1
      FROM public.lab_order_items i
      JOIN public.lab_orders lo ON lo.id = i.lab_order_id
     WHERE i.id = p_lab_order_item_id
       AND lo.doctor_id = v_doctor
       AND NOT lo.is_deleted
  ) THEN
    RAISE EXCEPTION 'Only the doctor who ordered this test can acknowledge its result.' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(c.id) INTO v_ids
    FROM (
      SELECT id
        FROM public.lab_portal_critical_values
       WHERE lab_order_item_id = p_lab_order_item_id
         AND acknowledged_at IS NULL
       FOR UPDATE
    ) c;

  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'There is no critical result to acknowledge on this test.' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(NULLIF(btrim(up.full_name), ''), 'Ordering doctor') INTO v_name
    FROM public.user_profiles up WHERE up.user_id = v_doctor;

  -- The doctor now knows: a value the lab had not yet marked as told counts as told (QA-383 / QA-396).
  UPDATE public.lab_portal_critical_values
     SET acknowledged_at = v_now,
         acknowledged_by = v_doctor,
         status = 'notified',
         notified_at = CASE WHEN status = 'pending' THEN v_now ELSE notified_at END,
         notified_by = CASE WHEN status = 'pending' THEN v_doctor ELSE notified_by END,
         notified_to = CASE WHEN status = 'pending' THEN left(coalesce(v_name, 'Ordering doctor') || ' (acknowledged in the app)', 200) ELSE notified_to END,
         notified_in_minutes = CASE WHEN status = 'pending'
           THEN GREATEST(0, round(extract(epoch FROM (v_now - observed_at)) / 60))::integer
           ELSE notified_in_minutes END
   WHERE id = ANY (v_ids);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  SELECT v_doctor, 'update', 'lab_portal_critical_values', id,
         jsonb_build_object('acknowledged_at', NULL),
         jsonb_build_object('event', 'critical_acknowledged', 'acknowledged_at', v_now, 'lab_order_item_id', p_lab_order_item_id)
    FROM unnest(v_ids) AS id;

  RETURN v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.doctor_acknowledge_critical_result(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.doctor_acknowledge_critical_result(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.doctor_acknowledge_critical_result(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lab_escalate_critical_results()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row record;
  v_age interval;
  v_code text;
  v_sent integer := 0;
  v_count integer;
BEGIN
  FOR v_row IN
    SELECT *
      FROM public.lab_portal_critical_values
     WHERE acknowledged_at IS NULL
       AND escalated_at IS NULL
       AND doctor_alerted_at IS NOT NULL
       AND doctor_alerted_at <= now() - interval '15 minutes'
     ORDER BY doctor_alerted_at
     LIMIT 500
     FOR UPDATE SKIP LOCKED
  LOOP
    v_age := now() - v_row.doctor_alerted_at;
    v_code := coalesce(public.lab_critical_order_code(v_row.lab_order_item_id), '—');

    IF v_age >= interval '60 minutes' THEN
      -- Escalation: the lab's supervisors (or all its active staff if it has none) and the clinic.
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      SELECT DISTINCT s.user_id, 'alert'::public.notification_type, 'Critical result not acknowledged',
             'A critical lab result on order ' || v_code || ' has not been acknowledged by the doctor after 60 minutes.',
             '/lab/notifications'
        FROM public.lab_staff s
       WHERE s.lab_id = v_row.lab_id
         AND s.is_active
         AND (
           lower(btrim(s.role_label)) IN ('supervisor', 'lab_supervisor', 'lab supervisor', 'pathologist', 'director', 'lab_director', 'lab director', 'manager', 'lab_manager', 'lab manager')
           OR NOT EXISTS (
             SELECT 1 FROM public.lab_staff s2
              WHERE s2.lab_id = v_row.lab_id AND s2.is_active
                AND lower(btrim(s2.role_label)) IN ('supervisor', 'lab_supervisor', 'lab supervisor', 'pathologist', 'director', 'lab_director', 'lab director', 'manager', 'lab_manager', 'lab manager')
           )
         );
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_sent := v_sent + v_count;

      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      SELECT DISTINCT m.user_id, 'alert'::public.notification_type, 'Critical result not acknowledged',
             'A critical lab result on order ' || v_code || ' has not been acknowledged by the doctor after 60 minutes.',
             '/clinic/notifications'
        FROM public.clinic_portal_members m
       WHERE m.is_active
         AND (
           m.facility_id = v_row.facility_id
           OR (v_row.facility_id IS NULL AND m.facility_id IN (
             SELECT fs.facility_id FROM public.facility_staff fs
              WHERE fs.doctor_user_id = v_row.doctor_id AND fs.is_active
           ))
         );
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_sent := v_sent + v_count;

      UPDATE public.lab_portal_critical_values
         SET escalated_at = now(),
             reminded_15_at = coalesce(reminded_15_at, now()),
             reminded_30_at = coalesce(reminded_30_at, now())
       WHERE id = v_row.id;
    ELSIF (v_age >= interval '30 minutes' AND v_row.reminded_30_at IS NULL)
       OR (v_row.reminded_15_at IS NULL) THEN
      -- One reminder per step (a late run sends one, not two).
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      VALUES (
        v_row.doctor_id, 'alert', 'Critical lab result: reminder',
        'A critical lab result on order ' || v_code || ' is still waiting for your acknowledgement.',
        '/doctor/lab-orders'
      );
      v_sent := v_sent + 1;
      UPDATE public.lab_portal_critical_values
         SET reminded_15_at = coalesce(reminded_15_at, now()),
             reminded_30_at = CASE WHEN v_age >= interval '30 minutes' THEN now() ELSE reminded_30_at END
       WHERE id = v_row.id;
    END IF;
  END LOOP;
  RETURN v_sent;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_escalate_critical_results() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_escalate_critical_results() FROM anon, authenticated;

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron is not available (%); run public.lab_escalate_critical_results() every minute another way.', SQLERRM;
    RETURN;
  END;
  PERFORM cron.schedule('lab-escalate-critical-results', '* * * * *', 'SELECT public.lab_escalate_critical_results();');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not schedule lab-escalate-critical-results (%); run it every minute another way.', SQLERRM;
END
$$;

NOTIFY pgrst, 'reload schema';
