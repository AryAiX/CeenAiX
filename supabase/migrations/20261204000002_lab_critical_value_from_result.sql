-- QA-386: a real critical result never reached the lab dashboard.
--
-- Before: lab_portal_critical_values only held seeded rows (patient name, test
-- and value typed in by a setup migration). Saving a critical result
-- (status_category = 'critical', or flag HH / LL) on a lab order item created
-- nothing, so the "Critical values — doctor not told yet" banner never showed it.
--
-- Now: when a lab order item becomes critical, or its critical value changes,
-- the database adds a pending critical value for the order's laboratory, linked
-- to the item. While it is still pending, a new value updates that row instead of
-- adding another one. Once notified (QA-383), a later change adds a new pending row.
--
-- Rows written before this migration are not touched (no backfill), so old
-- results don't suddenly appear as "not told yet".
--
-- New column, index, function and trigger only: safe to run twice, no DROP.
-- The trigger function is SECURITY DEFINER and not callable by app users.

ALTER TABLE public.lab_portal_critical_values
  ADD COLUMN IF NOT EXISTS lab_order_item_id uuid REFERENCES public.lab_order_items(id) ON DELETE SET NULL;

-- At most one pending critical value per result.
CREATE UNIQUE INDEX IF NOT EXISTS lab_portal_critical_values_pending_item_uniq
  ON public.lab_portal_critical_values (lab_order_item_id)
  WHERE lab_order_item_id IS NOT NULL AND status = 'pending';

CREATE OR REPLACE FUNCTION public.lab_order_item_is_critical(p_status_category text, p_flag text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(p_status_category = 'critical', false) OR coalesce(p_flag IN ('HH', 'LL'), false);
$$;

CREATE OR REPLACE FUNCTION public.lab_record_critical_value_from_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_lab_id uuid;
  v_patient_name text;
  v_value_label text;
BEGIN
  IF NOT public.lab_order_item_is_critical(NEW.status_category, NEW.flag) THEN
    RETURN NEW;
  END IF;

  IF NULLIF(btrim(coalesce(NEW.result_value, '')), '') IS NULL THEN
    RETURN NEW;
  END IF;

  -- Only a new critical result, or a changed one.
  IF TG_OP = 'UPDATE'
     AND public.lab_order_item_is_critical(OLD.status_category, OLD.flag)
     AND OLD.result_value IS NOT DISTINCT FROM NEW.result_value
     AND OLD.result_unit IS NOT DISTINCT FROM NEW.result_unit
     AND OLD.flag IS NOT DISTINCT FROM NEW.flag THEN
    RETURN NEW;
  END IF;

  SELECT
    lo.assigned_lab_id,
    coalesce(NULLIF(btrim(lo.patient_display_name), ''), NULLIF(btrim(up.full_name), ''), 'Patient')
  INTO v_lab_id, v_patient_name
  FROM public.lab_orders lo
  LEFT JOIN public.user_profiles up ON up.user_id = lo.patient_id
  WHERE lo.id = NEW.lab_order_id
    AND coalesce(lo.is_deleted, false) = false;

  IF v_lab_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_value_label := btrim(concat_ws(' ',
    btrim(NEW.result_value),
    NULLIF(btrim(coalesce(NEW.result_unit, '')), ''),
    CASE NEW.flag WHEN 'HH' THEN '↑↑' WHEN 'LL' THEN '↓↓' ELSE NULL END
  ));

  INSERT INTO public.lab_portal_critical_values (
    lab_id, lab_order_item_id, patient_name, test_name, value_label, status, observed_at
  )
  VALUES (
    v_lab_id, NEW.id, v_patient_name, coalesce(NULLIF(btrim(NEW.test_name), ''), 'Test'), v_value_label,
    'pending', coalesce(NEW.resulted_at, now())
  )
  ON CONFLICT (lab_order_item_id) WHERE lab_order_item_id IS NOT NULL AND status = 'pending'
  DO UPDATE SET
    value_label = EXCLUDED.value_label,
    test_name = EXCLUDED.test_name;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_record_critical_value_from_item() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_record_critical_value_from_item() FROM anon;
REVOKE ALL ON FUNCTION public.lab_record_critical_value_from_item() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_order_items_record_critical_value'
      AND tgrelid = 'public.lab_order_items'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_order_items_record_critical_value
      AFTER INSERT OR UPDATE OF result_value, result_unit, flag, status_category
      ON public.lab_order_items
      FOR EACH ROW
      EXECUTE FUNCTION public.lab_record_critical_value_from_item();
  END IF;
END
$$;
