-- QA-433: rejecting an imaging order without a reason.
--
-- Before: lab_reject_imaging_study saved "No reason provided" when the reason was
-- empty, had no length limit, and refused a study that was not new with a vague
-- "not found ... or already processed" message.
--
-- Now (same function, same signature, same grants):
-- - the reason is required (trimmed, 500 characters at most), as for lab orders (QA-406);
-- - only a new order ("ordered") of the user's lab can be rejected, with a plain message
--   when the study is not new;
-- - otherwise unchanged (soft delete: status rejected, is_deleted, deleted_at, reason).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.lab_reject_imaging_study(
  p_study_id uuid,
  p_rejection_reason text DEFAULT NULL
)
RETURNS public.lab_portal_imaging_studies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  current_lab uuid;
  trimmed_reason text := nullif(btrim(coalesce(p_rejection_reason, '')), '');
  current_status text;
  updated_row public.lab_portal_imaging_studies%ROWTYPE;
BEGIN
  current_lab := public.require_current_user_lab_id();

  IF trimmed_reason IS NULL THEN
    RAISE EXCEPTION 'Give a reason for rejecting this imaging order.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(trimmed_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long (500 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  SELECT studies.status
  INTO current_status
  FROM public.lab_portal_imaging_studies studies
  WHERE studies.id = p_study_id
    AND studies.lab_id = current_lab
    AND NOT studies.is_deleted
  FOR UPDATE;

  IF current_status IS NULL THEN
    RAISE EXCEPTION 'Study not found or not assigned to your lab.' USING ERRCODE = 'P0001';
  END IF;

  IF current_status <> 'ordered' THEN
    RAISE EXCEPTION 'Only new imaging orders can be rejected.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_portal_imaging_studies studies
  SET status = 'rejected',
      is_deleted = true,
      deleted_at = now(),
      rejection_reason = trimmed_reason,
      updated_at = now()
  WHERE studies.id = p_study_id
    AND studies.lab_id = current_lab
    AND NOT studies.is_deleted
    AND studies.status = 'ordered'
  RETURNING * INTO updated_row;

  RETURN updated_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_reject_imaging_study(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_reject_imaging_study(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_reject_imaging_study(uuid, text) TO authenticated;
