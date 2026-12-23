-- QA-605 (backlog B-I04): real report files on the insurance Reports page.
--
-- QA-368 removed "Download": it made a text file in the browser with only the report's name, status
-- and period. No report file existed. Now an insurer's staff can create a report from the insurer's
-- own claims or pre-authorizations for a period, and download it later.
--
-- * Totals only: by status and by provider (counts and AED amounts). No patient names, member ids,
--   notes or references.
-- * The report is kept in public.insurance_report_files, a locked table: row level security is on
--   with no policies and no grants to anon / authenticated, so the API can't read it directly. It is
--   only read through insurance_download_report, which checks the person and writes an audit record.
--   There is no link that could be shared or reused.
-- * insurance_report_runs (the existing list) gets report_kind, period_start, period_end, created_by.
--   Creating the same report for the same period again replaces it (same run, new figures).
-- * insurance_create_report(p_organization_id, p_report_kind, p_period_start, p_period_end) -> run id
--     kinds: claims_summary (by submitted date), pre_auth_summary (by requested date); dates are
--     Dubai calendar days; period at most 366 days, not in the future. Audited (create).
-- * insurance_download_report(p_run_id) -> { report_name, period_label, report_kind, report }.
--     Audited (access).
-- Both: only staff of that insurer (is_current_user_ops_org, as for reading the pages) or a super
-- admin; anyone else gets 42501. No DROP. Safe to run twice.

ALTER TABLE public.insurance_report_runs
  ADD COLUMN IF NOT EXISTS report_kind text,
  ADD COLUMN IF NOT EXISTS period_start date,
  ADD COLUMN IF NOT EXISTS period_end date,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'insurance_report_runs_kind_chk' AND conrelid = 'public.insurance_report_runs'::regclass
  ) THEN
    ALTER TABLE public.insurance_report_runs
      ADD CONSTRAINT insurance_report_runs_kind_chk
      CHECK (report_kind IS NULL OR report_kind IN ('claims_summary', 'pre_auth_summary'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.insurance_report_files (
  run_id uuid PRIMARY KEY REFERENCES public.insurance_report_runs(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  report jsonb NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.insurance_report_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.insurance_report_files FROM PUBLIC;
REVOKE ALL ON TABLE public.insurance_report_files FROM anon;
REVOKE ALL ON TABLE public.insurance_report_files FROM authenticated;

COMMENT ON TABLE public.insurance_report_files IS
  'QA-605 (B-I04): insurer report contents (totals only). Locked: read only through insurance_download_report (audited).';

CREATE OR REPLACE FUNCTION public.insurance_create_report(
  p_organization_id uuid,
  p_report_kind text,
  p_period_start date,
  p_period_end date
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_kind text := lower(btrim(coalesce(p_report_kind, '')));
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_name text;
  v_label text;
  v_run_id uuid;
  v_by_status jsonb;
  v_by_provider jsonb;
  v_totals jsonb;
  v_report jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR p_organization_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id AND o.kind = 'insurance')
     OR NOT public.is_current_user_ops_org(p_organization_id, 'insurance') THEN
    RAISE EXCEPTION 'Only staff of this insurer can create its reports.' USING ERRCODE = '42501';
  END IF;

  IF v_kind NOT IN ('claims_summary', 'pre_auth_summary') THEN
    RAISE EXCEPTION 'Unknown report type.' USING ERRCODE = '22023';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_start > p_period_end THEN
    RAISE EXCEPTION 'Choose a start date on or before the end date.' USING ERRCODE = '22023';
  END IF;

  IF p_period_end > v_today THEN
    RAISE EXCEPTION 'The period can''t end in the future.' USING ERRCODE = '22023';
  END IF;

  IF p_period_end - p_period_start > 365 THEN
    RAISE EXCEPTION 'The period can be one year at most.' USING ERRCODE = '22023';
  END IF;

  IF v_kind = 'claims_summary' THEN
    v_name := 'Claims summary';

    WITH c AS (
      SELECT status, provider_name, amount_aed
      FROM public.insurance_claims
      WHERE organization_id = p_organization_id
        AND (submitted_at AT TIME ZONE 'Asia/Dubai')::date BETWEEN p_period_start AND p_period_end
    )
    SELECT
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'status', s.status, 'count', s.n, 'amount_aed', s.amount, 'approved_amount_aed', s.approved
        ) ORDER BY s.status)
        FROM (SELECT status, count(*) AS n, sum(amount_aed) AS amount,
                     sum(amount_aed) FILTER (WHERE status = 'approved') AS approved
              FROM c GROUP BY status) s), '[]'::jsonb),
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'provider_name', p.provider_name, 'count', p.n, 'amount_aed', p.amount,
          'approved_count', p.approved_n, 'approved_amount_aed', p.approved, 'denied_count', p.denied_n
        ) ORDER BY p.amount DESC, p.provider_name)
        FROM (SELECT provider_name, count(*) AS n, sum(amount_aed) AS amount,
                     count(*) FILTER (WHERE status = 'approved') AS approved_n,
                     COALESCE(sum(amount_aed) FILTER (WHERE status = 'approved'), 0) AS approved,
                     count(*) FILTER (WHERE status = 'denied') AS denied_n
              FROM c GROUP BY provider_name) p), '[]'::jsonb),
      (SELECT jsonb_build_object(
          'count', count(*),
          'amount_aed', COALESCE(sum(amount_aed), 0),
          'approved_count', count(*) FILTER (WHERE status = 'approved'),
          'approved_amount_aed', COALESCE(sum(amount_aed) FILTER (WHERE status = 'approved'), 0),
          'denied_count', count(*) FILTER (WHERE status = 'denied')
        ) FROM c)
    INTO v_by_status, v_by_provider, v_totals;
  ELSE
    v_name := 'Pre-authorization summary';

    WITH p AS (
      SELECT status, provider_name, requested_amount_aed, approved_amount_aed
      FROM public.insurance_pre_authorizations
      WHERE organization_id = p_organization_id
        AND (requested_at AT TIME ZONE 'Asia/Dubai')::date BETWEEN p_period_start AND p_period_end
    )
    SELECT
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'status', s.status, 'count', s.n, 'amount_aed', s.amount, 'approved_amount_aed', s.approved
        ) ORDER BY s.status)
        FROM (SELECT status, count(*) AS n, sum(requested_amount_aed) AS amount,
                     COALESCE(sum(approved_amount_aed) FILTER (WHERE status = 'approved'), 0) AS approved
              FROM p GROUP BY status) s), '[]'::jsonb),
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'provider_name', v.provider_name, 'count', v.n, 'amount_aed', v.amount,
          'approved_count', v.approved_n, 'approved_amount_aed', v.approved, 'denied_count', v.denied_n
        ) ORDER BY v.amount DESC, v.provider_name)
        FROM (SELECT provider_name, count(*) AS n, sum(requested_amount_aed) AS amount,
                     count(*) FILTER (WHERE status = 'approved') AS approved_n,
                     COALESCE(sum(approved_amount_aed) FILTER (WHERE status = 'approved'), 0) AS approved,
                     count(*) FILTER (WHERE status = 'denied') AS denied_n
              FROM p GROUP BY provider_name) v), '[]'::jsonb),
      (SELECT jsonb_build_object(
          'count', count(*),
          'amount_aed', COALESCE(sum(requested_amount_aed), 0),
          'approved_count', count(*) FILTER (WHERE status = 'approved'),
          'approved_amount_aed', COALESCE(sum(approved_amount_aed) FILTER (WHERE status = 'approved'), 0),
          'denied_count', count(*) FILTER (WHERE status = 'denied')
        ) FROM p)
    INTO v_by_status, v_by_provider, v_totals;
  END IF;

  v_label := to_char(p_period_start, 'YYYY-MM-DD') || ' – ' || to_char(p_period_end, 'YYYY-MM-DD');
  v_report := jsonb_build_object(
    'kind', v_kind,
    'period_start', p_period_start,
    'period_end', p_period_end,
    'generated_at', now(),
    'by_status', v_by_status,
    'by_provider', v_by_provider,
    'totals', v_totals
  );

  INSERT INTO public.insurance_report_runs
    (organization_id, report_name, period_label, status, report_kind, period_start, period_end, created_by, updated_at)
  VALUES
    (p_organization_id, v_name, v_label, 'ready', v_kind, p_period_start, p_period_end, auth.uid(), now())
  ON CONFLICT ON CONSTRAINT insurance_report_runs_unique DO UPDATE
    SET status = 'ready',
        report_kind = EXCLUDED.report_kind,
        period_start = EXCLUDED.period_start,
        period_end = EXCLUDED.period_end,
        created_by = EXCLUDED.created_by,
        updated_at = now()
  RETURNING id INTO v_run_id;

  INSERT INTO public.insurance_report_files (run_id, organization_id, report, created_by, created_at)
  VALUES (v_run_id, p_organization_id, v_report, auth.uid(), now())
  ON CONFLICT (run_id) DO UPDATE
    SET report = EXCLUDED.report, created_by = EXCLUDED.created_by, created_at = now();

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (
    auth.uid(),
    'create',
    'insurance_report_runs',
    v_run_id,
    jsonb_build_object('event', 'report_created', 'report_kind', v_kind,
                       'period_start', p_period_start, 'period_end', p_period_end)
  );

  RETURN v_run_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.insurance_create_report(uuid, text, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_create_report(uuid, text, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_create_report(uuid, text, date, date) TO authenticated;

COMMENT ON FUNCTION public.insurance_create_report(uuid, text, date, date) IS
  'QA-605 (B-I04): builds a totals-only claims or pre-authorization report for one insurer and period; audited.';

CREATE OR REPLACE FUNCTION public.insurance_download_report(p_run_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_run public.insurance_report_runs;
  v_report jsonb;
BEGIN
  SELECT * INTO v_run FROM public.insurance_report_runs WHERE id = p_run_id;

  IF auth.uid() IS NULL
     OR NOT FOUND
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_run.organization_id AND o.kind = 'insurance')
     OR NOT public.is_current_user_ops_org(v_run.organization_id, 'insurance') THEN
    RAISE EXCEPTION 'Only staff of this insurer can download its reports.' USING ERRCODE = '42501';
  END IF;

  SELECT f.report INTO v_report FROM public.insurance_report_files f WHERE f.run_id = v_run.id;
  IF v_report IS NULL THEN
    RAISE EXCEPTION 'This report has no file.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (auth.uid(), 'access', 'insurance_report_runs', v_run.id,
          jsonb_build_object('event', 'report_download', 'report_kind', v_run.report_kind));

  RETURN jsonb_build_object(
    'report_name', v_run.report_name,
    'period_label', v_run.period_label,
    'report_kind', v_run.report_kind,
    'report', v_report
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.insurance_download_report(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.insurance_download_report(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.insurance_download_report(uuid) TO authenticated;

COMMENT ON FUNCTION public.insurance_download_report(uuid) IS
  'QA-605 (B-I04): returns a report created by insurance_create_report to that insurer''s staff; every download is written to audit_logs.';

NOTIFY pgrst, 'reload schema';
