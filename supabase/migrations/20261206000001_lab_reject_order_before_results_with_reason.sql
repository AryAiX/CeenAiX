-- QA-406: "Reject" removed an order at any stage, without a reason.
--
-- Before: lab_reject_order soft-deleted (is_deleted = true) any order of the
-- caller's lab, even after results were saved or released to the patient, so the
-- results disappeared for the patient and the doctor. The reason was optional
-- ("No reason provided" when empty).
--
-- Now (same function, same signature, same grants):
-- - only an order without results can be rejected: status ordered or collected,
--   not released, and no test with a saved result;
-- - a reason is required (500 characters at most); the old default text
--   "No reason provided" counts as no reason;
-- - otherwise unchanged (caller's lab only, soft delete, reason saved).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_reject_order(
  target_order_id uuid,
  rejection_reason text DEFAULT 'No reason provided'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  trimmed_reason text;
  target_order public.lab_orders%ROWTYPE;
  updated_id uuid;
BEGIN
  current_lab := public.require_current_user_lab_id();

  SELECT *
  INTO target_order
  FROM public.lab_orders lo
  WHERE lo.id = target_order_id
    AND NOT lo.is_deleted
    AND lo.assigned_lab_id = current_lab
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found, already deleted, or not assigned to your lab.'
      USING ERRCODE = 'P0001';
  END IF;

  IF target_order.status NOT IN ('ordered'::lab_order_status, 'collected'::lab_order_status)
     OR target_order.results_released_at IS NOT NULL
     OR EXISTS (
       SELECT 1
       FROM public.lab_order_items loi
       WHERE loi.lab_order_id = target_order.id
         AND NULLIF(btrim(coalesce(loi.result_value, '')), '') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Only orders without results can be rejected.' USING ERRCODE = 'P0001';
  END IF;

  trimmed_reason := nullif(btrim(coalesce(rejection_reason, '')), '');
  IF trimmed_reason IS NULL OR trimmed_reason = 'No reason provided' THEN
    RAISE EXCEPTION 'Give a reason for rejecting this order.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(trimmed_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long (500 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_orders lo
  SET is_deleted = true,
      deleted_at = now(),
      rejection_reason = trimmed_reason,
      updated_at = now()
  WHERE lo.id = target_order.id
  RETURNING lo.id INTO updated_id;

  IF updated_id IS NULL THEN
    RAISE EXCEPTION 'Order not found, already deleted, or not assigned to your lab.'
      USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_reject_order(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_reject_order(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_reject_order(uuid, text) TO authenticated;
