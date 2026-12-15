-- QA-415: results saved from the lab portal never got a flag.
--
-- Before: the Results page saved through lab_save_item_result(id, value, unit,
-- range, is_abnormal). That never set flag (N/H/L/HH/LL), status_category or
-- numeric_value, so a critical result entered by the lab never became "critical":
-- it never reached the critical banner (QA-386) and never blocked release (QA-396).
--
-- Now: lab_record_item_result(item, value, unit, flag)
-- - only a member of the order's laboratory, on an order that is not deleted;
-- - the value is required;
-- - flag: the lab's choice (N, H, L, HH = critical high, LL = critical low), or
--   NULL = work it out from the stored reference range (H above, L below, N inside;
--   no range or not a number = no flag);
-- - category from the flag: N normal, H elevated, L low, HH/LL critical, none = NULL;
--   is_abnormal = any flag but N; numeric_value saved when the value is a number;
-- - the order moves to "resulted" when every test has a result (as before).
-- The QA-386 trigger then adds a pending critical value for HH / LL.
-- lab_save_item_result is left as it is (other callers).
--
-- New function only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_record_item_result(
  target_item_id uuid,
  result_value text,
  result_unit text,
  result_flag text DEFAULT NULL
)
RETURNS public.lab_order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  target_order_id uuid;
  item public.lab_order_items%ROWTYPE;
  value_text text := NULLIF(btrim(coalesce(result_value, '')), '');
  value_number numeric;
  range_min numeric;
  range_max numeric;
  chosen_flag text := NULLIF(upper(btrim(coalesce(result_flag, ''))), '');
  final_flag text;
  final_category text;
  updated_row public.lab_order_items%ROWTYPE;
BEGIN
  current_lab := public.current_user_lab_id();
  IF current_lab IS NULL THEN
    RAISE EXCEPTION 'You are not a member of any lab.' USING ERRCODE = 'P0001';
  END IF;

  SELECT loi.*
  INTO item
  FROM public.lab_order_items loi
  JOIN public.lab_orders lo ON lo.id = loi.lab_order_id
  WHERE loi.id = target_item_id
    AND NOT lo.is_deleted
    AND lo.assigned_lab_id = current_lab
  FOR UPDATE OF loi;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lab item not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;
  target_order_id := item.lab_order_id;

  IF value_text IS NULL THEN
    RAISE EXCEPTION 'Enter a result value.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(value_text) > 120 THEN
    RAISE EXCEPTION 'The result value is too long (120 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  IF chosen_flag IS NOT NULL AND chosen_flag NOT IN ('N', 'H', 'L', 'HH', 'LL') THEN
    RAISE EXCEPTION 'Unknown result flag.' USING ERRCODE = 'P0001';
  END IF;

  IF value_text ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' THEN
    value_number := value_text::numeric;
  END IF;

  range_min := coalesce(
    item.reference_min,
    CASE WHEN btrim(coalesce(item.reference_min_value, '')) ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
      THEN btrim(item.reference_min_value)::numeric END
  );
  range_max := coalesce(
    item.reference_max,
    CASE WHEN btrim(coalesce(item.reference_max_value, '')) ~ '^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
      THEN btrim(item.reference_max_value)::numeric END
  );

  IF chosen_flag IS NOT NULL THEN
    final_flag := chosen_flag;
  ELSIF value_number IS NOT NULL AND (range_min IS NOT NULL OR range_max IS NOT NULL) THEN
    final_flag := CASE
      WHEN range_max IS NOT NULL AND value_number > range_max THEN 'H'
      WHEN range_min IS NOT NULL AND value_number < range_min THEN 'L'
      ELSE 'N'
    END;
  ELSE
    final_flag := NULL;
  END IF;

  final_category := CASE final_flag
    WHEN 'N' THEN 'normal'
    WHEN 'H' THEN 'elevated'
    WHEN 'L' THEN 'low'
    WHEN 'HH' THEN 'critical'
    WHEN 'LL' THEN 'critical'
    ELSE NULL
  END;

  UPDATE public.lab_order_items loi
  SET result_value = value_text,
      result_unit = NULLIF(btrim(coalesce(lab_record_item_result.result_unit, '')), ''),
      numeric_value = value_number,
      flag = final_flag,
      status_category = final_category,
      is_abnormal = final_flag IS NOT NULL AND final_flag <> 'N',
      status = 'resulted'::lab_order_status,
      resulted_at = COALESCE(loi.resulted_at, now()),
      updated_at = now()
  WHERE loi.id = item.id
  RETURNING * INTO updated_row;

  -- When every test on the order has a result, the order is "resulted" (as before).
  UPDATE public.lab_orders lo
  SET status = 'resulted'::lab_order_status,
      updated_at = now()
  WHERE lo.id = target_order_id
    AND lo.status IN ('ordered', 'collected', 'processing')
    AND NOT EXISTS (
      SELECT 1 FROM public.lab_order_items loi2
      WHERE loi2.lab_order_id = target_order_id
        AND loi2.status NOT IN ('resulted', 'reviewed')
    );

  RETURN updated_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_record_item_result(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_record_item_result(uuid, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_record_item_result(uuid, text, text, text) TO authenticated;
