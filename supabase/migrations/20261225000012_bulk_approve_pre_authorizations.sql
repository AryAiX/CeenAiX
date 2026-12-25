-- QA-642 (Q6, B-I01): approve several pre-authorizations at once, without AI.
--
-- Manager decision (Parnia, 24 Dec 2026): approve only (no bulk reject), at most 25 rows, every row
-- listed, a reason, each row checked again at approval, one audit entry per row, and rows with a
-- fraud alert or missing documents left out. The old button approved every row an AI score picked
-- (removed in QA-319); no AI field is read here.
--
-- What leaves a row out (it can still be decided on its own):
--   fraud_alert      an open or investigated fraud alert of the same insurer names its patient,
--                    doctor, clinic or reference. Alerts have no link to a request, so this matches
--                    by name, and rather leaves out one row too many;
--   in_review        an officer marked it for review and wrote what is missing;
--   missing_details  no diagnosis code, coverage, procedure or name;
--   not_covered      the plan doesn't cover it;
--   amount           no amount above 0.
-- CeenAiX doesn't store the documents of a request, so the officer also confirms that they were
-- checked. That answer is needed, and it is kept in the audit entry.
--
-- 1. insurance_match_text(text)                       internal, a name as plain words
-- 2. insurance_bulk_check(org, ids)                   internal, open requests with what blocks them
-- 3. insurance_bulk_approval_list(org)                the rows to choose from, and those left out
-- 4. insurance_bulk_approve_pre_authorizations(...)   locks and checks each row again, approves it with
--                                                     insurance_decide_pre_authorization, one audit each
--
-- New functions only: no table or row changes, safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.insurance_match_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT regexp_replace(
    btrim(regexp_replace(lower(coalesce(p_text, '')), '[\s.,:;·•/\\()''"’|&+_#*–—-]+', ' ', 'g')),
    '^((dr|doctor|prof|professor|mr|mrs|ms|miss|patient|د|دكتور|دكتورة|الدكتور|الدكتورة|المريض|المريضة) )+', '');
$$;

REVOKE ALL ON FUNCTION public.insurance_match_text(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_match_text(text) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.insurance_bulk_check(p_organization_id uuid, p_ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, blockers text[], version text, alert_ids uuid[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH alerts AS MATERIALIZED (
    SELECT a.id,
           public.insurance_match_text(a.subject_name) AS subject,
           ' ' || public.insurance_match_text(a.subject_name) || ' '
               || public.insurance_match_text(a.reason) || ' ' AS words
      FROM public.insurance_fraud_alerts a
     WHERE a.organization_id = p_organization_id
       AND a.status <> 'resolved'
  ), open_rows AS MATERIALIZED (
    SELECT p.*,
           ARRAY[
             public.insurance_match_text(p.patient_name),
             public.insurance_match_text(p.clinician_name),
             public.insurance_match_text(p.provider_name),
             public.insurance_match_text(p.external_ref)
           ] AS names
      FROM public.insurance_pre_authorizations p
     WHERE p.organization_id = p_organization_id
       AND p.status IN ('review', 'overdue')
       AND (p_ids IS NULL OR p.id = ANY (p_ids))
  )
  SELECT r.id,
         array_remove(ARRAY[
           CASE WHEN m.ids IS NOT NULL THEN 'fraud_alert' END,
           CASE WHEN btrim(coalesce(r.decision_note, '')) <> '' THEN 'in_review' END,
           CASE WHEN btrim(coalesce(r.procedure_icd_code, '')) = ''
                  OR btrim(coalesce(r.coverage_label, '')) = ''
                  OR btrim(r.procedure_name) = ''
                  OR btrim(r.patient_name) = ''
                  OR btrim(r.clinician_name) = ''
                  OR btrim(r.provider_name) = '' THEN 'missing_details' END,
           CASE WHEN r.coverage_percent = 0 OR r.coverage_label ~* 'not\s+covered' THEN 'not_covered' END,
           CASE WHEN r.requested_amount_aed <= 0 THEN 'amount' END
         ], NULL),
         md5(jsonb_build_array(
           r.external_ref, r.patient_name, r.clinician_name, r.provider_name, r.procedure_name,
           r.procedure_icd_code, r.coverage_label, r.coverage_percent, r.requested_amount_aed, r.priority
         )::text),
         m.ids
    FROM open_rows r
    CROSS JOIN LATERAL (
      SELECT array_agg(a.id) AS ids
        FROM alerts a
       WHERE EXISTS (
         SELECT 1
           FROM unnest(r.names) n
          WHERE (char_length(n) >= 3 AND position(' ' || n || ' ' IN a.words) > 0)
             OR (char_length(a.subject) >= 4 AND position(' ' || a.subject || ' ' IN ' ' || n || ' ') > 0)
       )
    ) m;
$$;

REVOKE ALL ON FUNCTION public.insurance_bulk_check(uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_bulk_check(uuid, uuid[]) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.insurance_bulk_approval_list(p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members for this organization can approve pre-authorizations.' USING ERRCODE = '42501';
  END IF;

  WITH checked AS MATERIALIZED (
    SELECT c.blockers, c.version, c.alert_ids, p.*
      FROM public.insurance_bulk_check(p_organization_id) c
      JOIN public.insurance_pre_authorizations p ON p.id = c.id
  ), ready AS (
    SELECT * FROM checked WHERE cardinality(blockers) = 0 ORDER BY sla_due_at, id LIMIT 200
  ), blocked AS (
    SELECT * FROM checked WHERE cardinality(blockers) > 0 ORDER BY sla_due_at, id LIMIT 200
  )
  SELECT jsonb_build_object(
    'max', 25,
    'ready_total', (SELECT count(*) FROM checked WHERE cardinality(blockers) = 0),
    'blocked_total', (SELECT count(*) FROM checked WHERE cardinality(blockers) > 0),
    -- Open alerts that name nobody on an open request: the officer has to look at them.
    'unmatched_alerts', (
      SELECT count(*) FROM public.insurance_fraud_alerts a
       WHERE a.organization_id = p_organization_id AND a.status <> 'resolved'
         AND NOT EXISTS (SELECT 1 FROM checked c WHERE a.id = ANY (c.alert_ids))
    ),
    'ready', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'version', r.version, 'ref', r.external_ref, 'patient', r.patient_name,
        'clinician', r.clinician_name, 'provider', r.provider_name, 'procedure', r.procedure_name,
        'icd', r.procedure_icd_code, 'coverage', r.coverage_label, 'priority', r.priority,
        'amount', r.requested_amount_aed, 'due_at', r.sla_due_at
      ) ORDER BY r.sla_due_at, r.id) FROM ready r), '[]'::jsonb),
    'blocked', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id, 'ref', b.external_ref, 'patient', b.patient_name, 'reasons', to_jsonb(b.blockers)
      ) ORDER BY b.sla_due_at, b.id) FROM blocked b), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_bulk_approval_list(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_bulk_approval_list(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_bulk_approval_list(uuid) TO authenticated;

COMMENT ON FUNCTION public.insurance_bulk_approval_list(uuid) IS
  'QA-642 (B-I01): open pre-authorizations that can be approved together, and those left out with the reasons (staff of that insurer).';

CREATE OR REPLACE FUNCTION public.insurance_bulk_approve_pre_authorizations(
  p_organization_id uuid,
  p_items jsonb,
  p_reason text,
  p_documents_checked boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_batch uuid := gen_random_uuid();
  v_count integer;
  v_ids uuid[];
  v_item record;
  v_done public.insurance_pre_authorizations;
  v_reasons text[];
  v_approved jsonb := '[]'::jsonb;
  v_left_out jsonb := '[]'::jsonb;
BEGIN
  IF public.is_current_user_ops_org(p_organization_id, 'insurance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Only insurance members for this organization can approve pre-authorizations.' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Choose between 1 and 25 pre-authorizations.' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_items);
  IF v_count < 1 OR v_count > 25 THEN
    RAISE EXCEPTION 'Choose between 1 and 25 pre-authorizations.' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT (i.value ->> 'id')::uuid) INTO v_ids FROM jsonb_array_elements(p_items) i;
  IF array_position(v_ids, NULL) IS NOT NULL OR cardinality(v_ids) <> v_count THEN
    RAISE EXCEPTION 'Each pre-authorization can be listed once.' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to approve several pre-authorizations.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'The reason is too long (1,000 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF p_documents_checked IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that the documents of every request were checked.' USING ERRCODE = '22023';
  END IF;

  -- Lock first, then check: nobody can change a row between its check and its approval.
  PERFORM 1
     FROM public.insurance_pre_authorizations p
    WHERE p.id = ANY (v_ids) AND p.organization_id = p_organization_id
    ORDER BY p.id
      FOR UPDATE;

  FOR v_item IN
    SELECT i.value ->> 'id' AS item_id, i.value ->> 'version' AS seen,
           p.id, p.external_ref, p.patient_name, p.status, p.requested_amount_aed,
           c.blockers, c.version
      FROM jsonb_array_elements(p_items) WITH ORDINALITY i(value, position)
      LEFT JOIN public.insurance_pre_authorizations p
        ON p.id = (i.value ->> 'id')::uuid AND p.organization_id = p_organization_id
      LEFT JOIN public.insurance_bulk_check(p_organization_id, v_ids) c ON c.id = p.id
     ORDER BY i.position
  LOOP
    v_reasons := CASE
      WHEN v_item.id IS NULL THEN ARRAY['not_found']
      WHEN v_item.status NOT IN ('review', 'overdue') THEN ARRAY['decided']
      ELSE coalesce(v_item.blockers, ARRAY['changed'])
           || CASE WHEN v_item.version IS DISTINCT FROM v_item.seen THEN ARRAY['changed'] ELSE ARRAY[]::text[] END
    END;

    IF cardinality(v_reasons) > 0 THEN
      v_left_out := v_left_out || jsonb_build_object(
        'id', v_item.item_id, 'ref', v_item.external_ref, 'patient', v_item.patient_name, 'reasons', to_jsonb(v_reasons));
      CONTINUE;
    END IF;

    v_done := public.insurance_decide_pre_authorization(v_item.id, 'approve', v_item.requested_amount_aed, v_reason);

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (
      auth.uid(), 'update', 'insurance_pre_authorizations', v_item.id,
      jsonb_build_object('status', v_item.status),
      jsonb_build_object(
        'event', 'bulk_approve', 'batch', v_batch, 'batch_size', v_count, 'status', v_done.status,
        'approved_amount_aed', v_done.approved_amount_aed, 'reason', v_reason, 'documents_checked', true)
    );
    v_approved := v_approved || jsonb_build_object(
      'id', v_item.id, 'ref', v_item.external_ref, 'patient', v_item.patient_name, 'amount', v_done.approved_amount_aed);
  END LOOP;

  RETURN jsonb_build_object('approved', v_approved, 'left_out', v_left_out);
END;
$$;

REVOKE ALL ON FUNCTION public.insurance_bulk_approve_pre_authorizations(uuid, jsonb, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_bulk_approve_pre_authorizations(uuid, jsonb, text, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_bulk_approve_pre_authorizations(uuid, jsonb, text, boolean) TO authenticated;

COMMENT ON FUNCTION public.insurance_bulk_approve_pre_authorizations(uuid, jsonb, text, boolean) IS
  'QA-642 (B-I01): approves up to 25 chosen pre-authorizations at the requested amount. Each is checked again; one audit entry each.';

NOTIFY pgrst, 'reload schema';
