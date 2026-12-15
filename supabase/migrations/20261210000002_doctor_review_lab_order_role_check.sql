-- QA-469: doctors can mark their lab orders reviewed (it never worked).
--
-- Before: doctor_review_lab_order stored the caller's role in a variable named
-- current_role. CURRENT_ROLE is a SQL keyword, so the role check read the
-- database role instead of the variable and refused every doctor and admin
-- ("Only doctors can review lab orders.").
--
-- Now:
--   * the variable is renamed, so the ordering doctor can review;
--   * super admins use the shared check (active account required, QA-468);
--   * only released results can be reviewed (results_released_at set). A
--     "resulted" order is not yet checked by the lab, and reviewing it would
--     also stop the lab from releasing it;
--   * the patient is notified once, the first time the order is reviewed.
--
-- Safe to run twice: CREATE OR REPLACE only, same signature and grants.

CREATE OR REPLACE FUNCTION public.doctor_review_lab_order(target_order_id uuid, overall_comment text DEFAULT NULL::text)
RETURNS public.lab_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  caller_role text;
  caller_is_admin boolean := public.is_current_user_super_admin();
  was_reviewed boolean;
  updated_row public.lab_orders%ROWTYPE;
BEGIN
  SELECT up.role::text INTO caller_role
  FROM public.user_profiles up
  WHERE up.user_id = auth.uid();

  IF NOT (caller_role IS NOT DISTINCT FROM 'doctor' OR caller_is_admin) THEN
    RAISE EXCEPTION 'Only doctors can review lab orders.' USING ERRCODE = 'P0001';
  END IF;

  SELECT lo.status = 'reviewed'::lab_order_status INTO was_reviewed
  FROM public.lab_orders lo
  WHERE lo.id = target_order_id;

  UPDATE public.lab_orders lo
  SET status = 'reviewed'::lab_order_status,
      reviewed_at = COALESCE(lo.reviewed_at, now()),
      reviewed_by = auth.uid(),
      overall_comment = COALESCE(doctor_review_lab_order.overall_comment, lo.overall_comment),
      updated_at = now()
  WHERE lo.id = target_order_id
    AND NOT lo.is_deleted
    AND (
      (caller_role IS NOT DISTINCT FROM 'doctor' AND lo.doctor_id = auth.uid())
      OR caller_is_admin
    )
    AND lo.status IN ('resulted', 'reviewed')
    AND lo.results_released_at IS NOT NULL
  RETURNING * INTO updated_row;

  IF updated_row.id IS NULL THEN
    RAISE EXCEPTION 'Lab order not found or not ready for review.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_order_items loi
  SET status = 'reviewed'::lab_order_status,
      updated_at = now()
  WHERE loi.lab_order_id = updated_row.id
    AND loi.status = 'resulted';

  IF was_reviewed IS NOT TRUE THEN
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      updated_row.patient_id,
      'lab_result',
      'Doctor reviewed your lab results',
      'Your doctor has reviewed your results and left a note. Open the lab results page for the summary.',
      '/patient/lab-results'
    );
  END IF;

  RETURN updated_row;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.doctor_review_lab_order(uuid, text) TO authenticated;
