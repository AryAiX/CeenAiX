-- QA-416: results could be changed after they were released.
--
-- Before: nothing stopped a change to a result (value, unit, flag, category,
-- abnormal, reference range) once the order was released to the patient or
-- reviewed by the doctor. The lab Results page kept released orders, and lab
-- staff (lab_staff_update_lab_items) and the ordering doctor
-- (doctors_manage_lab_items) can also update lab_order_items directly. The
-- patient and doctor then saw a different result, with no notice and no record.
--
-- Now: a BEFORE UPDATE trigger on lab_order_items refuses a change to a result
-- column when the order is released (results_released_at set) or reviewed, or the
-- test itself is reviewed ("Results of a released order can't be changed.").
-- Covers every path (both save functions and direct updates). Status changes
-- (the doctor's review) are not affected. Database jobs and migrations
-- (no signed-in user) are not blocked.
-- How to amend a released result is an open question (Removed for now).
--
-- New function and trigger only: safe to run twice, no DROP.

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

  IF NEW.result_value IS NOT DISTINCT FROM OLD.result_value
     AND NEW.result_unit IS NOT DISTINCT FROM OLD.result_unit
     AND NEW.numeric_value IS NOT DISTINCT FROM OLD.numeric_value
     AND NEW.flag IS NOT DISTINCT FROM OLD.flag
     AND NEW.status_category IS NOT DISTINCT FROM OLD.status_category
     AND NEW.is_abnormal IS NOT DISTINCT FROM OLD.is_abnormal
     AND NEW.reference_range IS NOT DISTINCT FROM OLD.reference_range
     AND NEW.reference_text IS NOT DISTINCT FROM OLD.reference_text
     AND NEW.reference_min IS NOT DISTINCT FROM OLD.reference_min
     AND NEW.reference_max IS NOT DISTINCT FROM OLD.reference_max THEN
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

REVOKE ALL ON FUNCTION public.lab_order_items_lock_released_results() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_order_items_lock_released_results() FROM anon;
REVOKE ALL ON FUNCTION public.lab_order_items_lock_released_results() FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_order_items_lock_released_results'
      AND tgrelid = 'public.lab_order_items'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_order_items_lock_released_results
      BEFORE UPDATE ON public.lab_order_items
      FOR EACH ROW
      EXECUTE FUNCTION public.lab_order_items_lock_released_results();
  END IF;
END
$$;
