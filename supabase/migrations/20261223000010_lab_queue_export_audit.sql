-- QA-607 (backlog B-L01): the lab queue export, with an audit record.
--
-- QA-397 removed "Export CSV" from the lab queue: one click downloaded patient, doctor and clinic
-- details for every sample, with no confirmation, no record, and cells that could run as formulas
-- in Excel. The page now asks first (with the number of rows), writes Excel-safe cells, and before
-- the file is made it records the export here.
--
-- lab_record_queue_export(p_order_ids uuid[]) -> number of orders recorded
--   * the caller must be active staff of exactly one active lab (require_current_user_lab_id);
--   * every id must be an order assigned to that lab (the rows the queue shows); otherwise nothing
--     is recorded and the export is refused (42501), so the page never downloads it;
--   * 1 to 20,000 distinct ids;
--   * writes audit_logs (action access, table lab_orders, record_id = the lab,
--     new_value {event: export, format: csv, source: queue, row_count}).
-- No DROP. Safe to run twice.

CREATE OR REPLACE FUNCTION public.lab_record_queue_export(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_lab uuid;
  v_ids uuid[];
  v_count integer;
  v_owned integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to export.' USING ERRCODE = '42501';
  END IF;

  v_lab := public.require_current_user_lab_id();

  SELECT coalesce(array_agg(DISTINCT id), ARRAY[]::uuid[]) INTO v_ids
  FROM unnest(coalesce(p_order_ids, ARRAY[]::uuid[])) AS id
  WHERE id IS NOT NULL;
  v_count := cardinality(v_ids);

  IF v_count = 0 OR v_count > 20000 THEN
    RAISE EXCEPTION 'Export between 1 and 20,000 orders.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_owned
  FROM public.lab_orders lo
  WHERE lo.id = ANY(v_ids)
    AND lo.assigned_lab_id = v_lab;

  IF v_owned <> v_count THEN
    RAISE EXCEPTION 'Only orders assigned to your lab can be exported.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (
    auth.uid(),
    'access',
    'lab_orders',
    v_lab,
    jsonb_build_object('event', 'export', 'format', 'csv', 'source', 'queue', 'row_count', v_count)
  );

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.lab_record_queue_export(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_record_queue_export(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_record_queue_export(uuid[]) TO authenticated;

COMMENT ON FUNCTION public.lab_record_queue_export(uuid[]) IS
  'QA-607 (B-L01): records a lab queue CSV export in audit_logs (only orders assigned to the caller''s lab).';

NOTIFY pgrst, 'reload schema';
