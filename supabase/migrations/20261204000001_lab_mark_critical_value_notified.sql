-- QA-383: "Mark Doctor Notified" never saved anything.
--
-- Before: lab_portal_critical_values had a read-only rule (SELECT policy only).
-- The app updated the row directly, the update matched 0 rows, no error came
-- back, and the critical value stayed "pending". Nothing recorded who told
-- which doctor, or when.
--
-- Now: lab_mark_critical_value_notified(critical value, who was told)
-- - only an active member of that laboratory can call it;
-- - pending -> notified, once (a notified value is final);
-- - "who was told" is required (at most 200 characters);
-- - the database records who recorded it, when, and the minutes since the
--   value was found (no longer worked out in the browser).
-- Direct updates stay blocked (still no UPDATE policy).
--
-- New columns and a new function only: safe to run twice, no DROP.

ALTER TABLE public.lab_portal_critical_values
  ADD COLUMN IF NOT EXISTS notified_at timestamptz;

ALTER TABLE public.lab_portal_critical_values
  ADD COLUMN IF NOT EXISTS notified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.lab_portal_critical_values
  ADD COLUMN IF NOT EXISTS notified_to text;

CREATE OR REPLACE FUNCTION public.lab_mark_critical_value_notified(
  p_critical_value_id uuid,
  p_notified_to text
)
RETURNS public.lab_portal_critical_values
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.lab_portal_critical_values;
  v_notified_to text := NULLIF(btrim(coalesce(p_notified_to, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Only lab members for this laboratory can record critical value notifications.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_row
  FROM public.lab_portal_critical_values
  WHERE id = p_critical_value_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Critical value not found.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_current_user_in_lab(v_row.lab_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only lab members for this laboratory can record critical value notifications.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'This critical value has already been marked as notified.' USING ERRCODE = 'P0001';
  END IF;

  IF v_notified_to IS NULL THEN
    RAISE EXCEPTION 'Say who was told about this critical value.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_notified_to) > 200 THEN
    RAISE EXCEPTION 'The name is too long (200 characters at most).' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.lab_portal_critical_values
  SET
    status = 'notified',
    notified_at = now(),
    notified_by = auth.uid(),
    notified_to = v_notified_to,
    notified_in_minutes = GREATEST(0, round(extract(epoch FROM (now() - observed_at)) / 60))::integer
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_mark_critical_value_notified(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_mark_critical_value_notified(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_mark_critical_value_notified(uuid, text) TO authenticated;
