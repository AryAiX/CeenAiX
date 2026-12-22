-- Behaviour test for 20261222000003_patient_whoop_consents.sql (QA-597, B-M09).
-- Run as the migration owner (postgres) in a database with the migrations applied:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/patient_whoop_consents.sql
-- Everything runs in one transaction and is rolled back. Any failed check raises an exception.

\set ON_ERROR_STOP 1
BEGIN;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'not ok - %', p_label;
  END IF;
  RETURN 'ok - ' || p_label;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon, service_role;

-- Runs p_sql as p_role and returns the SQLSTATE it fails with ('' when it succeeds).
CREATE FUNCTION pg_temp.fails_with(p_role text, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE;
  END;
  RESET ROLE;
  RETURN '';
END;
$$;

INSERT INTO auth.users (id, email) VALUES
  ('e2000000-0000-0000-0000-000000000001', 'c1@whoop.test'),
  ('e2000000-0000-0000-0000-000000000002', 'c2@whoop.test'),
  ('d2000000-0000-0000-0000-000000000001', 'doctor-c@whoop.test');

INSERT INTO public.user_profiles (user_id, role, full_name, account_status) VALUES
  ('e2000000-0000-0000-0000-000000000001', 'patient', 'Consent One', 'active'),
  ('e2000000-0000-0000-0000-000000000002', 'patient', 'Consent Two', 'active'),
  ('d2000000-0000-0000-0000-000000000001', 'doctor', 'Dr Consent', 'active')
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, account_status = EXCLUDED.account_status;

-- 1. Browsers cannot read or write consents, or start a connection with this function.
SELECT pg_temp.check(pg_temp.fails_with('authenticated', 'SELECT * FROM public.patient_whoop_consents') = '42501',
  'authenticated cannot read consents');
SELECT pg_temp.check(pg_temp.fails_with('anon', 'SELECT * FROM public.patient_whoop_consents') = '42501',
  'anon cannot read consents');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'INSERT INTO public.patient_whoop_consents (patient_id, consent_version, language)
   VALUES (''e2000000-0000-0000-0000-000000000001'', ''v'', ''en'')') = '42501',
  'authenticated cannot write a consent');
SELECT pg_temp.check(pg_temp.fails_with('authenticated',
  'SELECT public.whoop_begin_connect_with_consent(''e2000000-0000-0000-0000-000000000001'', ''state-c-123456'',
   ''/patient/records'', ''whoop-consent-2026-12-22'', ''en'')') = '42501',
  'authenticated cannot call the consent function');

-- 2. Flag off: refused, and no consent is kept.
UPDATE public.feature_flags SET is_enabled = false WHERE key = 'whoop_integration';
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect_with_consent(''e2000000-0000-0000-0000-000000000001'', ''state-c-123456'',
   ''/patient/records'', ''whoop-consent-2026-12-22'', ''en'')') = 'P0001',
  'flag off: refused');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.patient_whoop_consents), 'flag off: no consent row');

UPDATE public.feature_flags SET is_enabled = true WHERE key = 'whoop_integration';

-- 3. Not a patient, bad language or missing version: refused, nothing kept.
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect_with_consent(''d2000000-0000-0000-0000-000000000001'', ''state-c-doctor'',
   ''/patient/records'', ''whoop-consent-2026-12-22'', ''en'')') = '42501',
  'doctor refused');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect_with_consent(''e2000000-0000-0000-0000-000000000001'', ''state-c-123456'',
   ''/patient/records'', ''whoop-consent-2026-12-22'', ''fr'')') = '22023',
  'language other than en / ar refused');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect_with_consent(''e2000000-0000-0000-0000-000000000001'', ''state-c-123456'',
   ''/patient/records'', ''  '', ''en'')') = '22023',
  'empty version refused');
SELECT pg_temp.check(pg_temp.fails_with('service_role',
  'SELECT public.whoop_begin_connect_with_consent(''e2000000-0000-0000-0000-000000000001'', ''short'',
   ''/patient/records'', ''whoop-consent-2026-12-22'', ''en'')') = '22023',
  'bad state refused');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.patient_whoop_consents), 'refused calls keep no consent row');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.patient_whoop_oauth_states WHERE state LIKE 'state-c-%'),
  'refused calls keep no state');

-- 4. A patient's consent: state and consent stored together, with time, language and version.
SET LOCAL ROLE service_role;
SELECT public.whoop_begin_connect_with_consent('e2000000-0000-0000-0000-000000000001', 'state-c-one-aaaa',
  '/patient/records', 'whoop-consent-2026-12-22', 'ar');
RESET ROLE;
SELECT pg_temp.check(
  (SELECT return_path = '/patient/records' FROM public.patient_whoop_oauth_states WHERE state = 'state-c-one-aaaa'),
  'state stored with its return path');
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.patient_whoop_consents
   WHERE patient_id = 'e2000000-0000-0000-0000-000000000001'
     AND consent_version = 'whoop-consent-2026-12-22' AND language = 'ar'
     AND consented_at = now()),
  'consent stored with time, language and version');

-- 5. Each new consent is a new row; a disconnect keeps the record.
SET LOCAL ROLE service_role;
SELECT public.whoop_begin_connect_with_consent('e2000000-0000-0000-0000-000000000001', 'state-c-one-bbbb',
  '/patient/records', 'whoop-consent-2026-12-22', 'en');
SELECT public.whoop_save_tokens('e2000000-0000-0000-0000-000000000001', 'access-c1', 'refresh-c1', 3600);
SELECT public.whoop_delete_connection('e2000000-0000-0000-0000-000000000001', true);
RESET ROLE;
SELECT pg_temp.check(
  (SELECT count(*) = 2 FROM public.patient_whoop_consents WHERE patient_id = 'e2000000-0000-0000-0000-000000000001'),
  'two consents, two rows, kept after disconnect');

-- 6. Deleting the account removes the patient's consents.
SET LOCAL ROLE service_role;
SELECT public.whoop_begin_connect_with_consent('e2000000-0000-0000-0000-000000000002', 'state-c-two-aaaa',
  '/patient/records', 'whoop-consent-2026-12-22', 'en');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e2000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT public.delete_current_user_account();
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.patient_whoop_consents WHERE patient_id = 'e2000000-0000-0000-0000-000000000002'),
  'account deletion removes the consents');

ROLLBACK;
