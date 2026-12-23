-- QA-608 (backlog B-L03): results record which instrument ran them.
--
-- QA-418 removed an instrument picker that was saved nowhere, and a fixed "QC PASS" line. Now
-- each test result can record the lab instrument it ran on, and the Results page shows that
-- instrument's latest QC run (and warns when QC failed today).
--
-- * lab_order_items.equipment_id: the instrument (lab_portal_equipment), NULL when not recorded.
-- * Trigger lab_order_items_check_equipment: when a signed-in user sets or changes it, the caller
--   must be staff of the order's lab, the instrument must be one of that lab's laboratory
--   instruments and online, and the order must not be released or reviewed. Clearing it follows
--   the same lab and release rules. (Direct table writes go through this too.)
-- * lab_record_item_result(item, value, unit, flag, p_equipment_id): saves the result as before
--   (the 4-argument version, unchanged) and then the instrument, in one transaction.
-- Changing a released result is not part of this (Part 3, question 9). No DROP. Safe to run twice.

ALTER TABLE public.lab_order_items
  ADD COLUMN IF NOT EXISTS equipment_id uuid REFERENCES public.lab_portal_equipment(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lab_order_items_equipment
  ON public.lab_order_items (equipment_id)
  WHERE equipment_id IS NOT NULL;

COMMENT ON COLUMN public.lab_order_items.equipment_id IS
  'QA-608 (B-L03): the lab instrument this result ran on (NULL = not recorded).';

CREATE OR REPLACE FUNCTION public.lab_order_items_check_equipment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_order public.lab_orders%ROWTYPE;
  v_equipment public.lab_portal_equipment%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.equipment_id IS NOT DISTINCT FROM OLD.equipment_id THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.equipment_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_order FROM public.lab_orders WHERE id = NEW.lab_order_id;
  IF NOT FOUND OR v_order.assigned_lab_id IS NULL OR NOT public.is_current_user_in_lab(v_order.assigned_lab_id) THEN
    RAISE EXCEPTION 'Only staff of the lab doing this test can record its instrument.' USING ERRCODE = '42501';
  END IF;
  IF v_order.results_released_at IS NOT NULL OR v_order.status = 'reviewed'::lab_order_status
     OR (TG_OP = 'UPDATE' AND OLD.status = 'reviewed'::lab_order_status) THEN
    RAISE EXCEPTION 'Results of a released order can''t be changed.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.equipment_id IS NOT NULL THEN
    SELECT * INTO v_equipment FROM public.lab_portal_equipment WHERE id = NEW.equipment_id;
    IF NOT FOUND OR v_equipment.lab_id <> v_order.assigned_lab_id OR v_equipment.department <> 'laboratory' THEN
      RAISE EXCEPTION 'Choose one of your lab''s instruments.' USING ERRCODE = 'P0001';
    END IF;
    IF v_equipment.status <> 'online' THEN
      RAISE EXCEPTION 'This instrument is not online. Choose an online instrument.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.lab_order_items_check_equipment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_order_items_check_equipment() FROM anon;
REVOKE ALL ON FUNCTION public.lab_order_items_check_equipment() FROM authenticated;

DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_lab_order_items_check_equipment'
      AND tgrelid = 'public.lab_order_items'::regclass
  ) THEN
    CREATE TRIGGER trg_lab_order_items_check_equipment
      BEFORE INSERT OR UPDATE OF equipment_id ON public.lab_order_items
      FOR EACH ROW EXECUTE FUNCTION public.lab_order_items_check_equipment();
  END IF;
END;
$do$;

CREATE OR REPLACE FUNCTION public.lab_record_item_result(
  target_item_id uuid,
  result_value text,
  result_unit text,
  result_flag text,
  p_equipment_id uuid
)
RETURNS public.lab_order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  saved public.lab_order_items%ROWTYPE;
BEGIN
  -- The result first, with every QA-415 / QA-416 rule (lab member, value, flag, release lock).
  saved := public.lab_record_item_result(target_item_id, result_value, result_unit, result_flag);

  IF saved.equipment_id IS DISTINCT FROM p_equipment_id THEN
    UPDATE public.lab_order_items loi
    SET equipment_id = p_equipment_id,
        updated_at = now()
    WHERE loi.id = saved.id
    RETURNING * INTO saved;
  END IF;

  RETURN saved;
END;
$function$;

REVOKE ALL ON FUNCTION public.lab_record_item_result(uuid, text, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_record_item_result(uuid, text, text, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_record_item_result(uuid, text, text, text, uuid) TO authenticated;

COMMENT ON FUNCTION public.lab_record_item_result(uuid, text, text, text, uuid) IS
  'QA-608 (B-L03): saves a result (same rules as the 4-argument version) and the instrument it ran on.';

NOTIFY pgrst, 'reload schema';
