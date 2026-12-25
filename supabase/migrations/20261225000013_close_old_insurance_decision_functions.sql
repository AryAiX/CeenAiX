-- QA-642 (Q6, B-I01): switch off the insurer decision functions of the old insurance-portal branch.
--
-- That branch was never merged, but its functions are on dev (found when the QA-642 check counted two
-- functions with the same name). They approve or deny pre-authorizations and claims without the rules
-- of QA-318 / QA-340 / QA-642: any number of rows, no reason, no fraud check, no audit entry, and rows
-- that were already decided. The app doesn't use any of them.
--
-- Every version of these functions is closed to app users. For insurance_bulk_approve_pre_authorizations
-- the version of QA-642 (organization, items, reason, documents checked) stays open.
-- Where a function doesn't exist, nothing happens. No DROP, safe to run twice.

DO $$
DECLARE
  v_function regprocedure;
BEGIN
  FOR v_function IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN (
         'insurance_approve_pre_authorization',
         'insurance_deny_pre_authorization',
         'insurance_bulk_approve_pre_authorizations',
         'insurance_approve_claim',
         'insurance_deny_claim',
         'insurance_bulk_approve_claims',
         'insurance_bulk_deny_claims'
       )
       AND p.oid IS DISTINCT FROM
           to_regprocedure('public.insurance_bulk_approve_pre_authorizations(uuid, jsonb, text, boolean)')::oid
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_function);
    RAISE NOTICE 'Closed %', v_function;
  END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';
