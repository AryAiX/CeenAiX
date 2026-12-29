-- QA-619 (Q9, B-L03 second part): correcting a released lab result.
--
-- QA-416 locked results once an order is released or reviewed, and left "how to amend a released
-- result" open. Manager decision (Parnia, 24 Dec 2026): a corrected result is a new version, marked
-- "corrected", with the date and time, the reason and the name of who corrected it. The original
-- stays unchanged and can still be read. Only a lab supervisor may correct, and their licence number
-- is recorded. The doctor and the patient are told. A critical new value starts the critical-result
-- flow (the existing trigger on lab_order_items adds a new pending critical value; with Q5 the doctor
-- is alerted, reminded and the result escalated).
--
-- 1. public.lab_result_versions: every version of a corrected result. Version 1 ("original") is
--    copied from the result the first time it is corrected; each correction adds a version
--    ("corrected") with who, when, reason and licence number. Rows can't be changed afterwards.
--    Read by the order's lab, the ordering doctor, the patient once the results are released, and
--    super admins. Written only by lab_correct_result.
-- 2. lab_order_items.corrected_at / corrected_by / corrected_by_name / correction_reason /
--    correction_licence: the latest correction, for the result lists.
-- 3. lab_current_user_is_supervisor(lab): an active member of that lab whose role is supervisor,
--    pathologist, director or manager.
-- 4. lab_correct_result(item, value, unit, flag, reason, licence): supervisors of the order's lab
--    only (42501); released or reviewed orders only (P0001); value (120), reason (500) and licence
--    (50) required (22023); flag N / H / L / HH / LL or Auto from the reference range, as when the
--    result was entered. Audited. Notifies the ordering doctor and the patient ("Lab result
--    corrected", order code only).
-- 5. The QA-416 lock lets only this function change a released result (a transaction-local
--    setting that app users can't set).
--
-- New table, columns, functions and triggers, and CREATE OR REPLACE of the QA-416 lock: safe to
-- run twice, no DROP.

ALTER TABLE public.lab_order_items
  ADD COLUMN IF NOT EXISTS corrected_at timestamptz,
  ADD COLUMN IF NOT EXISTS corrected_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS corrected_by_name text,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS correction_licence text;

CREATE TABLE IF NOT EXISTS public.lab_result_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_order_item_id uuid NOT NULL REFERENCES public.lab_order_items(id) ON DELETE CASCADE,
  version_no integer NOT NULL,
  kind text NOT NULL,
  result_value text,
  result_unit text,
  numeric_value numeric,
  flag text,
  status_category text,
  is_abnormal boolean,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_by_name text,
  licence_number text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_result_versions_kind_chk CHECK (kind IN ('original', 'corrected')),
  CONSTRAINT lab_result_versions_item_version_unique UNIQUE (lab_order_item_id, version_no)
);

ALTER TABLE public.lab_result_versions ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.lab_result_versions FROM anon, authenticated;
GRANT SELECT ON public.lab_result_versions TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'lab_result_versions_read' AND polrelid = 'public.lab_result_versions'::regclass) THEN
    CREATE POLICY lab_result_versions_read ON public.lab_result_versions
      FOR SELECT TO authenticated
      USING (
        public.is_current_user_super_admin()
        OR EXISTS (
          SELECT 1
            FROM public.lab_order_items i
            JOIN public.lab_orders lo ON lo.id = i.lab_order_id
           WHERE i.id = lab_result_versions.lab_order_item_id
             AND NOT lo.is_deleted
             AND (
               (lo.assigned_lab_id IS NOT NULL AND public.is_current_user_in_lab(lo.assigned_lab_id))
               OR lo.doctor_id = auth.uid()
               OR (lo.patient_id = auth.uid() AND lo.results_released_at IS NOT NULL)
             )
        )
      );
  END IF;
END
$$;

-- Versions are a record: they can't be changed, and only a database job may delete them.
CREATE OR REPLACE FUNCTION public.fn_lab_result_versions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Result versions can''t be changed.' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_lab_result_versions_immutable' AND tgrelid = 'public.lab_result_versions'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_result_versions_immutable
      BEFORE UPDATE OR DELETE ON public.lab_result_versions
      FOR EACH ROW EXECUTE FUNCTION public.fn_lab_result_versions_immutable();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.lab_current_user_is_supervisor(p_lab_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lab_staff s
      JOIN public.lab_profiles lp ON lp.id = s.lab_id AND lp.is_active
     WHERE s.user_id = auth.uid()
       AND s.lab_id = p_lab_id
       AND s.is_active
       AND lower(btrim(s.role_label)) IN (
         'supervisor', 'lab_supervisor', 'lab supervisor', 'pathologist', 'director',
         'lab_director', 'lab director', 'manager', 'lab_manager', 'lab manager'
       )
  );
$$;

REVOKE ALL ON FUNCTION public.lab_current_user_is_supervisor(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_current_user_is_supervisor(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_current_user_is_supervisor(uuid) TO authenticated;

-- QA-416 lock, unchanged except that lab_correct_result may change a released result.
CREATE OR REPLACE FUNCTION public.lab_order_items_lock_released_results()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- QA-619: set only inside lab_correct_result, for its own transaction.
  IF current_setting('ceenaix.lab_result_correction', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.result_value IS NOT DISTINCT FROM OLD.result_value
     AND NEW.result_unit IS NOT DISTINCT FROM OLD.result_unit
     AND NEW.numeric_value IS NOT DISTINCT FROM OLD.numeric_value
     AND NEW.flag IS NOT DISTINCT FROM OLD.flag
     AND NEW.status_category IS NOT DISTINCT FROM OLD.status_category
     AND NEW.is_abnormal IS NOT DISTINCT FROM OLD.is_abnormal
     AND NEW.reference_range IS NOT DISTINCT FROM OLD.reference_range
     AND NEW.reference_text IS NOT DISTINCT FROM OLD.reference_text
     AND NEW.reference_min IS NOT DISTINCT FROM OLD.reference_min
     AND NEW.reference_max IS NOT DISTINCT FROM OLD.reference_max
     AND NEW.corrected_at IS NOT DISTINCT FROM OLD.corrected_at
     AND NEW.corrected_by IS NOT DISTINCT FROM OLD.corrected_by
     AND NEW.corrected_by_name IS NOT DISTINCT FROM OLD.corrected_by_name
     AND NEW.correction_reason IS NOT DISTINCT FROM OLD.correction_reason
     AND NEW.correction_licence IS NOT DISTINCT FROM OLD.correction_licence THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'reviewed'::lab_order_status OR EXISTS (
    SELECT 1
    FROM public.lab_orders lo
    WHERE lo.id = OLD.lab_order_id
      AND (lo.results_released_at IS NOT NULL OR lo.status = 'reviewed'::lab_order_status)
  ) THEN
    RAISE EXCEPTION 'Results of a released order can''t be changed.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_correct_result(
  p_item_id uuid,
  p_result_value text,
  p_result_unit text,
  p_flag text,
  p_reason text,
  p_licence_number text
)
RETURNS public.lab_order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_item public.lab_order_items%ROWTYPE;
  v_order public.lab_orders%ROWTYPE;
  v_value text := NULLIF(btrim(coalesce(p_result_value, '')), '');
  v_unit text := NULLIF(btrim(coalesce(p_result_unit, '')), '');
  v_flag text := NULLIF(upper(btrim(coalesce(p_flag, ''))), '');
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_licence text := NULLIF(btrim(coalesce(p_licence_number, '')), '');
  v_number numeric;
  v_min numeric;
  v_max numeric;
  v_category text;
  v_name text;
  v_next integer;
  v_code text;
  v_saved public.lab_order_items%ROWTYPE;
BEGIN
  SELECT * INTO v_item FROM public.lab_order_items WHERE id = p_item_id FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO v_order FROM public.lab_orders WHERE id = v_item.lab_order_id AND NOT is_deleted;
  END IF;
  IF v_order.id IS NULL OR v_order.assigned_lab_id IS NULL
     OR public.lab_current_user_is_supervisor(v_order.assigned_lab_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only a supervisor of this lab can correct a released result.' USING ERRCODE = '42501';
  END IF;
  IF v_order.results_released_at IS NULL AND v_order.status <> 'reviewed'::lab_order_status
     AND v_item.status <> 'reviewed'::lab_order_status THEN
    RAISE EXCEPTION 'Only a released result is corrected; change this one in Results entry.' USING ERRCODE = 'P0001';
  END IF;
  IF v_value IS NULL OR char_length(v_value) > 120 THEN
    RAISE EXCEPTION 'Enter the corrected value (120 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF v_unit IS NOT NULL AND char_length(v_unit) > 40 THEN
    RAISE EXCEPTION 'The unit is too long (40 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF v_flag IS NOT NULL AND v_flag NOT IN ('N', 'H', 'L', 'HH', 'LL') THEN
    RAISE EXCEPTION 'Unknown result flag.' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Give the reason for the correction (500 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF v_licence IS NULL OR char_length(v_licence) > 50 THEN
    RAISE EXCEPTION 'Enter your licence number (50 characters at most).' USING ERRCODE = '22023';
  END IF;

  IF v_value ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' THEN
    v_number := v_value::numeric;
  END IF;
  v_min := coalesce(v_item.reference_min,
    CASE WHEN btrim(coalesce(v_item.reference_min_value, '')) ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
      THEN btrim(v_item.reference_min_value)::numeric END);
  v_max := coalesce(v_item.reference_max,
    CASE WHEN btrim(coalesce(v_item.reference_max_value, '')) ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
      THEN btrim(v_item.reference_max_value)::numeric END);
  IF v_flag IS NULL AND v_number IS NOT NULL AND (v_min IS NOT NULL OR v_max IS NOT NULL) THEN
    v_flag := CASE
      WHEN v_max IS NOT NULL AND v_number > v_max THEN 'H'
      WHEN v_min IS NOT NULL AND v_number < v_min THEN 'L'
      ELSE 'N'
    END;
  END IF;
  v_category := CASE v_flag
    WHEN 'N' THEN 'normal' WHEN 'H' THEN 'elevated' WHEN 'L' THEN 'low'
    WHEN 'HH' THEN 'critical' WHEN 'LL' THEN 'critical' ELSE NULL END;

  IF v_value IS NOT DISTINCT FROM v_item.result_value
     AND v_unit IS NOT DISTINCT FROM v_item.result_unit
     AND v_flag IS NOT DISTINCT FROM v_item.flag THEN
    RAISE EXCEPTION 'The corrected result is the same as the current one.' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(NULLIF(btrim(full_name), ''), 'Lab supervisor') INTO v_name FROM public.user_profiles WHERE user_id = auth.uid();
  v_name := coalesce(v_name, 'Lab supervisor');

  -- The first correction keeps the original as version 1.
  IF NOT EXISTS (SELECT 1 FROM public.lab_result_versions WHERE lab_order_item_id = v_item.id) THEN
    INSERT INTO public.lab_result_versions (
      lab_order_item_id, version_no, kind, result_value, result_unit, numeric_value, flag, status_category,
      is_abnormal, recorded_at
    ) VALUES (
      v_item.id, 1, 'original', v_item.result_value, v_item.result_unit, v_item.numeric_value, v_item.flag,
      v_item.status_category, v_item.is_abnormal, coalesce(v_item.resulted_at, v_item.updated_at, now())
    );
  END IF;
  SELECT coalesce(max(version_no), 0) + 1 INTO v_next FROM public.lab_result_versions WHERE lab_order_item_id = v_item.id;
  INSERT INTO public.lab_result_versions (
    lab_order_item_id, version_no, kind, result_value, result_unit, numeric_value, flag, status_category,
    is_abnormal, recorded_at, recorded_by, recorded_by_name, licence_number, reason
  ) VALUES (
    v_item.id, v_next, 'corrected', v_value, v_unit, v_number, v_flag, v_category,
    v_flag IS NOT NULL AND v_flag <> 'N', now(), auth.uid(), v_name, v_licence, v_reason
  );

  PERFORM set_config('ceenaix.lab_result_correction', 'on', true);
  UPDATE public.lab_order_items
     SET result_value = v_value,
         result_unit = v_unit,
         numeric_value = v_number,
         flag = v_flag,
         status_category = v_category,
         is_abnormal = v_flag IS NOT NULL AND v_flag <> 'N',
         corrected_at = now(),
         corrected_by = auth.uid(),
         corrected_by_name = v_name,
         correction_reason = v_reason,
         correction_licence = v_licence,
         updated_at = now()
   WHERE id = v_item.id
  RETURNING * INTO v_saved;
  PERFORM set_config('ceenaix.lab_result_correction', 'off', true);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(), 'update', 'lab_order_items', v_item.id,
    jsonb_build_object('result_value', v_item.result_value, 'result_unit', v_item.result_unit, 'flag', v_item.flag),
    jsonb_build_object('event', 'result_corrected', 'version', v_next, 'result_value', v_value, 'result_unit', v_unit,
      'flag', v_flag, 'reason', v_reason, 'licence_number', v_licence)
  );

  -- The doctor and the patient are told (order code only).
  v_code := coalesce(NULLIF(btrim(v_order.lab_order_code), ''), upper(left(v_order.id::text, 8)));
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT u.user_id, 'lab_result'::public.notification_type, 'Lab result corrected',
         'A result on order ' || v_code || ' was corrected by the lab. Open it to see the new value and the reason.',
         u.url
    FROM (VALUES (v_order.doctor_id, '/doctor/lab-orders'), (v_order.patient_id, '/patient/lab-results')) AS u(user_id, url)
   WHERE u.user_id IS NOT NULL
     AND (u.user_id = v_order.doctor_id OR v_order.results_released_at IS NOT NULL);

  RETURN v_saved;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_correct_result(uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_correct_result(uuid, text, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_correct_result(uuid, text, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
