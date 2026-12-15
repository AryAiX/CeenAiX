-- The patient notification sent when a doctor reviews lab results was English
-- only and said the doctor "left a note" even when no note was written.
--
-- Now the notification is bilingual (English, then Arabic on the next line), as
-- no patient language preference is stored, and it no longer mentions a note.
--
-- Safe to run twice: CREATE OR REPLACE only, same signature and grants. Only the
-- notification text differs from 20261210000002_doctor_review_lab_order_role_check.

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
      'Doctor reviewed your lab results' || E'\n' || 'راجع طبيبك نتائج تحاليلك',
      'Your doctor has reviewed your lab results. Open the lab results page to see them.'
        || E'\n' || 'راجع طبيبك نتائج تحاليلك المخبرية. افتح صفحة نتائج التحاليل للاطلاع عليها.',
      '/patient/lab-results'
    );
  END IF;

  RETURN updated_row;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.doctor_review_lab_order(uuid, text) TO authenticated;
