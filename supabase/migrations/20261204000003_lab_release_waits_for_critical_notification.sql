-- QA-396: releasing results while a critical value is still pending.
--
-- Before: lab_release_order released an order (and notified the patient
-- "Your lab results are ready") even when the doctor had not yet been told about
-- a critical value on it. A doctor-reviewed order came back as "Order not found
-- or not assigned to your lab."
--
-- Now (same function, same signature, same grants):
-- - refused while a critical value on one of the order's tests is still pending
--   ("Tell the doctor about the critical value on this order before releasing it.");
-- - a reviewed order gets "This order has already been reviewed by the doctor.";
-- - everything else is unchanged (membership, all tests resulted, one patient
--   notification on first release).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_release_order(target_order_id uuid)
RETURNS public.lab_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  incomplete_count int;
  previous_released_at timestamptz;
  updated_row public.lab_orders%ROWTYPE;
BEGIN
  current_lab := public.require_current_user_lab_id();

  SELECT count(*)
  INTO incomplete_count
  FROM public.lab_order_items loi
  JOIN public.lab_orders lo ON lo.id = loi.lab_order_id
  WHERE lo.id = target_order_id
    AND lo.assigned_lab_id = current_lab
    AND NOT lo.is_deleted
    AND loi.status NOT IN ('resulted', 'reviewed');

  IF incomplete_count > 0 THEN
    RAISE EXCEPTION 'Some tests on this order do not have results yet.' USING ERRCODE = 'P0001';
  END IF;

  SELECT lo.results_released_at
  INTO previous_released_at
  FROM public.lab_orders lo
  WHERE lo.id = target_order_id
    AND lo.assigned_lab_id = current_lab
    AND NOT lo.is_deleted;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;

  -- QA-396: a doctor-reviewed order is already out; say so instead of "not found".
  IF EXISTS (
    SELECT 1 FROM public.lab_orders lo
    WHERE lo.id = target_order_id AND lo.status = 'reviewed'::lab_order_status
  ) THEN
    RAISE EXCEPTION 'This order has already been reviewed by the doctor.' USING ERRCODE = 'P0001';
  END IF;

  -- QA-396: results don't go to the patient while the doctor has not been told
  -- about a critical value on this order (critical values from QA-386).
  IF EXISTS (
    SELECT 1
    FROM public.lab_portal_critical_values cv
    JOIN public.lab_order_items loi ON loi.id = cv.lab_order_item_id
    WHERE loi.lab_order_id = target_order_id
      AND cv.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Tell the doctor about the critical value on this order before releasing it.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_orders lo
  SET status = 'resulted'::lab_order_status,
      results_released_at = COALESCE(lo.results_released_at, now()),
      updated_at = now()
  WHERE lo.id = target_order_id
    AND lo.assigned_lab_id = current_lab
    AND NOT lo.is_deleted
    AND lo.status IN ('ordered', 'collected', 'processing', 'resulted')
  RETURNING * INTO updated_row;

  IF updated_row.id IS NULL THEN
    RAISE EXCEPTION 'Order not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;

  IF previous_released_at IS NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      updated_row.patient_id,
      'lab_result',
      'Your lab results are ready',
      'Open the lab results page to review and, if needed, ask the AI assistant for a plain-language explanation.',
      '/patient/lab-results'
    );
  END IF;

  RETURN updated_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_release_order(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_release_order(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_release_order(uuid) TO authenticated;
