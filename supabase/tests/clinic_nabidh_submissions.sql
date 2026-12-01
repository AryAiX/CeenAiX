-- Behaviour test for 20261203000001_clinic_nabidh_submissions.sql (QA-231, CLN-07/08).
-- Run as the migration owner (postgres) in a database with the migrations applied:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/clinic_nabidh_submissions.sql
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
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, service_role;

-- People: clinic A admin / manager / receptionist, clinic B admin, a doctor, patients.
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'admin-a@nabidh.test'),
  ('a0000000-0000-0000-0000-00000000000b', 'manager-a@nabidh.test'),
  ('a0000000-0000-0000-0000-00000000000c', 'reception-a@nabidh.test'),
  ('b0000000-0000-0000-0000-00000000000a', 'admin-b@nabidh.test'),
  ('d0000000-0000-0000-0000-000000000001', 'doctor@nabidh.test'),
  ('e0000000-0000-0000-0000-000000000001', 'p1-verified@nabidh.test'),
  ('e0000000-0000-0000-0000-000000000002', 'p2-unverified@nabidh.test'),
  ('e0000000-0000-0000-0000-000000000003', 'p3-provisional@nabidh.test'),
  ('e0000000-0000-0000-0000-000000000004', 'p4-clinic-b@nabidh.test'),
  ('e0000000-0000-0000-0000-000000000005', 'p5-eid-change@nabidh.test');

INSERT INTO public.user_profiles (user_id, role, full_name, emirates_id, emirates_id_verified_at, is_provisional, date_of_birth, gender) VALUES
  ('a0000000-0000-0000-0000-00000000000a', 'patient', 'Admin A', NULL, NULL, false, NULL, NULL),
  ('a0000000-0000-0000-0000-00000000000b', 'patient', 'Manager A', NULL, NULL, false, NULL, NULL),
  ('a0000000-0000-0000-0000-00000000000c', 'patient', 'Reception A', NULL, NULL, false, NULL, NULL),
  ('b0000000-0000-0000-0000-00000000000a', 'patient', 'Admin B', NULL, NULL, false, NULL, NULL),
  ('d0000000-0000-0000-0000-000000000001', 'doctor', 'Dr Test', NULL, NULL, false, NULL, NULL),
  ('e0000000-0000-0000-0000-000000000001', 'patient', 'Verified Patient', '784-1990-1234567-1', now(), false, '1990-01-01', 'female'),
  ('e0000000-0000-0000-0000-000000000002', 'patient', 'Unverified Patient', '784-1985-7654321-2', NULL, false, '1985-05-05', 'male'),
  ('e0000000-0000-0000-0000-000000000003', 'patient', 'Provisional Patient', '784-1970-1111111-3', now(), true, '1970-03-03', 'male'),
  ('e0000000-0000-0000-0000-000000000004', 'patient', 'Clinic B Patient', '784-1999-2222222-4', now(), false, '1999-09-09', 'female'),
  ('e0000000-0000-0000-0000-000000000005', 'patient', 'EID Change Patient', '784-1980-3333333-5', now(), false, '1980-08-08', 'female');

INSERT INTO public.doctor_profiles (user_id, license_number) VALUES ('d0000000-0000-0000-0000-000000000001', 'DHA-P-0001');

INSERT INTO public.facilities (id, name, facility_type, address, city, license_number, license_expiry) VALUES
  ('f0000000-0000-0000-0000-00000000000a', 'Clinic A', 'clinic', 'Dubai', 'Dubai', 'DHA-F-A', current_date + 365),
  ('f0000000-0000-0000-0000-00000000000b', 'Clinic B', 'clinic', 'Dubai', 'Dubai', 'DHA-F-B', current_date + 365);

INSERT INTO public.clinic_portal_members (facility_id, user_id, portal_role) VALUES
  ('f0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 'clinic_admin'),
  ('f0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000b', 'clinic_manager'),
  ('f0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000c', 'clinic_receptionist'),
  ('f0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000a', 'clinic_admin');

-- Clinic A has NABIDH on; clinic B has a settings row with NABIDH off.
INSERT INTO public.facility_nabidh_settings (facility_id, enabled, nabidh_facility_code) VALUES
  ('f0000000-0000-0000-0000-00000000000a', true, 'CLINIC-A'),
  ('f0000000-0000-0000-0000-00000000000b', false, NULL);

INSERT INTO public.appointments (id, patient_id, doctor_id, facility_id, status, scheduled_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a2', 'e0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a3', 'e0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000b4', 'e0000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000b', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a5', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a6', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a8', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'in_progress', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000a9', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', NULL, 'in_progress', now() - interval '1 hour');

INSERT INTO public.consultation_notes (appointment_id, doctor_id, subjective, assessment)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'd0000000-0000-0000-0000-000000000001', 'Cough for 3 days', 'Viral URTI');

-- ---------------------------------------------------------------------------
-- 1. Encounter close queues / blocks (the doctor completes visits from the app)
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
UPDATE public.appointments SET status = 'completed'
WHERE id IN ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2',
             '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b4',
             '00000000-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-0000000000a6',
             '00000000-0000-0000-0000-0000000000a9');
RESET ROLE;

SELECT pg_temp.check(
  (SELECT status = 'queued' AND next_attempt_at <= now() AND queued_at IS NOT NULL AND blocked_reason IS NULL
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'completing a visit at an enabled clinic queues a submission due now');
SELECT pg_temp.check(
  (SELECT status = 'blocked' AND blocked_reason = 'unverified_emirates_id' AND next_attempt_at IS NULL
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'unverified Emirates ID -> blocked');
SELECT pg_temp.check(
  (SELECT status = 'blocked' FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a3'),
  'provisional patient (even with a verified-looking ID) -> blocked');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000b4'),
  'clinic with NABIDH off -> nothing queued');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a9'),
  'visit without a clinic -> nothing queued');

UPDATE public.appointments SET status = 'completed', notes = 'edit after close' WHERE id = '00000000-0000-0000-0000-0000000000a1';
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'updating a completed visit again adds no second submission');

INSERT INTO public.appointments (id, patient_id, doctor_id, facility_id, status, scheduled_at) VALUES
  ('00000000-0000-0000-0000-0000000000a7', 'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'completed', now() - interval '2 hours');
SELECT pg_temp.check(
  (SELECT status = 'queued' FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a7'),
  'a visit inserted as completed is queued');

-- ---------------------------------------------------------------------------
-- 2. Emirates ID verification
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
UPDATE public.user_profiles SET emirates_id_verified_at = now(), is_provisional = false
WHERE user_id = 'e0000000-0000-0000-0000-000000000002';
RESET ROLE;
SELECT pg_temp.check(
  (SELECT emirates_id_verified_at IS NULL FROM public.user_profiles WHERE user_id = 'e0000000-0000-0000-0000-000000000002')
  AND (SELECT status = 'blocked' FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'a patient cannot mark their own Emirates ID as verified');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
UPDATE public.user_profiles SET is_provisional = false WHERE user_id = 'e0000000-0000-0000-0000-000000000003';
RESET ROLE;
SELECT pg_temp.check(
  (SELECT is_provisional FROM public.user_profiles WHERE user_id = 'e0000000-0000-0000-0000-000000000003'),
  'a patient cannot clear their own provisional flag');

-- Server-side verification (UAE Pass flow runs as SECURITY DEFINER / service role).
UPDATE public.user_profiles SET emirates_id_verified_at = now() WHERE user_id = 'e0000000-0000-0000-0000-000000000002';
SELECT pg_temp.check(
  (SELECT status = 'queued' AND blocked_reason IS NULL AND next_attempt_at <= now()
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'verifying the Emirates ID moves the blocked encounter to the queue');

UPDATE public.user_profiles SET emirates_id = '784-1980-9999999-9' WHERE user_id = 'e0000000-0000-0000-0000-000000000005';
SELECT pg_temp.check(
  (SELECT emirates_id_verified_at IS NULL FROM public.user_profiles WHERE user_id = 'e0000000-0000-0000-0000-000000000005'),
  'changing the Emirates ID clears its verification');

-- ---------------------------------------------------------------------------
-- 3. Who sees what, and nobody writes directly
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
SELECT pg_temp.check((SELECT count(*) = 6 FROM public.nabidh_submissions), 'clinic A admin sees clinic A submissions');
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM public.facility_nabidh_settings),
  'clinic A admin sees only clinic A settings');
DO $$ BEGIN
  PERFORM credentials_secret_id FROM public.facility_nabidh_settings;
  RAISE EXCEPTION 'not ok - credentials_secret_id was readable';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - clients cannot read the Vault secret id';
DO $$ BEGIN
  PERFORM payload FROM public.nabidh_submissions;
  RAISE EXCEPTION 'not ok - payload was readable';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - clients cannot read the stored payload';
DO $$ BEGIN
  INSERT INTO public.nabidh_submissions (facility_id, appointment_id, patient_id, doctor_id)
  VALUES ('f0000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a8',
          'e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'not ok - client inserted a submission';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  UPDATE public.nabidh_submissions SET status = 'accepted';
  RAISE EXCEPTION 'not ok - client updated a submission';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  DELETE FROM public.nabidh_submissions;
  RAISE EXCEPTION 'not ok - client deleted a submission';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - clients cannot insert, update or delete submissions';
DO $$ BEGIN
  UPDATE public.facility_nabidh_settings SET credentials_secret_id = gen_random_uuid();
  RAISE EXCEPTION 'not ok - client changed credentials_secret_id';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  UPDATE public.facility_nabidh_settings SET credentials_expiry = current_date + 900;
  RAISE EXCEPTION 'not ok - client changed credentials_expiry';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - clients cannot change the credential columns';
WITH u AS (UPDATE public.facility_nabidh_settings SET alert_failed = true RETURNING facility_id)
SELECT pg_temp.check((SELECT count(*) = 1 FROM u), 'clinic admin can update their own alert settings directly');
DO $$
DECLARE v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'SELECT * FROM public.nabidh_claim_due_submissions(10)',
    'SELECT public.nabidh_record_submission_result(gen_random_uuid(), ''sent'')',
    'SELECT public.set_facility_nabidh_credentials(''f0000000-0000-0000-0000-00000000000a'', ''x'', ''y'', current_date + 10)',
    'SELECT * FROM public.get_facility_nabidh_credentials(''f0000000-0000-0000-0000-00000000000a'')',
    'SELECT public.nabidh_raise_clinic_alerts()',
    'SELECT public.nabidh_notify_clinic_managers(''f0000000-0000-0000-0000-00000000000a'', ''t'', ''b'')'
  ] LOOP
    BEGIN
      EXECUTE v_fn;
      RAISE EXCEPTION 'not ok - authenticated could run: %', v_fn;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
SELECT 'ok - authenticated users cannot call worker, credential or alert functions';
SELECT pg_temp.check(
  (SELECT (o->>'has_credentials')::boolean = false
      AND (o->'counts'->>'queued')::int = 5
      AND (o->'counts'->>'blocked')::int = 1
      AND (o->>'is_admin')::boolean
      AND jsonb_array_length(o->'recent') = 6
      AND NOT (o::text LIKE '%credentials_secret_id%')
      AND o->'recent' @> '[{"patient_name":"Provisional Patient","status":"blocked","blocked_reason":"unverified_emirates_id"}]'
   FROM public.clinic_nabidh_overview() o),
  'clinic overview: counts, recent list with patient name, no secret id');

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
SELECT pg_temp.check((SELECT count(*) = 6 FROM public.nabidh_submissions), 'clinic A receptionist can read the queue');
WITH u AS (UPDATE public.facility_nabidh_settings SET alert_failed = false RETURNING facility_id)
SELECT pg_temp.check((SELECT count(*) = 0 FROM u), 'clinic A receptionist cannot change settings');
DO $$ BEGIN
  PERFORM public.clinic_update_nabidh_settings(true, 'CLINIC-A', true, true, true, true, 48);
  RAISE EXCEPTION 'not ok - receptionist changed NABIDH settings';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - receptionist cannot use clinic_update_nabidh_settings';

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
SELECT pg_temp.check((SELECT count(*) = 0 FROM public.nabidh_submissions), 'clinic B admin sees none of clinic A submissions');
WITH u AS (UPDATE public.facility_nabidh_settings SET alert_failed = false
           WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a' RETURNING facility_id)
SELECT pg_temp.check((SELECT count(*) = 0 FROM u), 'clinic B admin cannot change clinic A settings');
SELECT pg_temp.check(
  (SELECT (o->'counts'->>'queued')::int = 0 AND jsonb_array_length(o->'recent') = 0 FROM public.clinic_nabidh_overview() o),
  'clinic B overview shows nothing from clinic A');
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT pg_temp.check((SELECT count(*) = 0 FROM public.nabidh_submissions), 'a patient sees no submissions');
DO $$ BEGIN
  PERFORM public.clinic_nabidh_overview();
  RAISE EXCEPTION 'not ok - patient read the clinic overview';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - a patient cannot read the clinic overview';

-- Clinic admin settings RPC
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.clinic_update_nabidh_settings(true, '  ', true, true, true, true, 48);
  RAISE EXCEPTION 'not ok - enabled without a facility code';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.clinic_update_nabidh_settings(true, 'CLINIC-A', true, true, true, true, 0);
  RAISE EXCEPTION 'not ok - unsent hours 0 accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT 'ok - settings RPC refuses enable-without-code and bad unsent hours';
SELECT public.clinic_update_nabidh_settings(true, 'CLINIC-A', true, true, true, true, 48);
SELECT pg_temp.check(
  (SELECT updated_by = 'a0000000-0000-0000-0000-00000000000a' FROM public.facility_nabidh_settings
   WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a'),
  'clinic admin saves NABIDH settings (updated_by recorded)');
RESET ROLE;
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM public.audit_logs WHERE table_name = 'facility_nabidh_settings'
          AND user_id = 'a0000000-0000-0000-0000-00000000000a'),
  'settings change is audited');

-- ---------------------------------------------------------------------------
-- 4. Credentials (service role, Vault)
-- ---------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT public.set_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000a', 'client-a', 's3cret', current_date + 20,
                                             'a0000000-0000-0000-0000-00000000000a');
SELECT pg_temp.check(
  (SELECT client_id = 'client-a' AND client_secret = 's3cret' AND credentials_expiry = current_date + 20
   FROM public.get_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000a')),
  'credentials are stored in Vault and readable by the worker');
SELECT public.set_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000a', 'client-a2', 'n3w', current_date + 20);
SELECT pg_temp.check(
  (SELECT client_id = 'client-a2' FROM public.get_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000a')),
  'replacing credentials updates the same Vault secret');
DO $$ BEGIN
  PERFORM public.set_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000a', 'x', 'y', current_date - 1);
  RAISE EXCEPTION 'not ok - expired credentials accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT 'ok - credentials with a past expiry are refused';
SELECT pg_temp.check(
  (SELECT count(*) = 0 FROM public.get_facility_nabidh_credentials('f0000000-0000-0000-0000-00000000000b')),
  'a clinic without credentials returns none');
RESET ROLE;
SELECT pg_temp.check(
  (SELECT count(*) = 1 FROM vault.secrets WHERE name = 'nabidh_credentials_f0000000-0000-0000-0000-00000000000a'),
  'one Vault secret per clinic');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
SELECT pg_temp.check(
  (SELECT (o->>'has_credentials')::boolean AND (o->>'credentials_expiry')::date = current_date + 20
      AND NOT (o::text LIKE '%client-a2%') AND NOT (o::text LIKE '%n3w%')
   FROM public.clinic_nabidh_overview() o),
  'overview shows has_credentials and expiry, never the credentials');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 5. Worker: claim and record results
-- ---------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
CREATE TEMP TABLE claimed ON COMMIT DROP AS SELECT * FROM public.nabidh_claim_due_submissions(10);
SELECT pg_temp.check((SELECT count(*) = 5 FROM claimed), 'worker claims the 5 due queued submissions');
SELECT pg_temp.check(
  (SELECT patient_emirates_id = '784-1990-1234567-1' AND patient_full_name = 'Verified Patient'
      AND patient_date_of_birth = '1990-01-01' AND patient_gender = 'female'
      AND doctor_license_number = 'DHA-P-0001' AND facility_license_number = 'DHA-F-A'
      AND nabidh_facility_code = 'CLINIC-A' AND note_subjective = 'Cough for 3 days' AND note_assessment = 'Viral URTI'
   FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'claim returns patient EID, name, DOB, gender, doctor and facility licence, facility code and note');
SELECT pg_temp.check(
  (SELECT bool_and(next_attempt_at > now() + interval '9 minutes') FROM public.nabidh_submissions WHERE id IN (SELECT submission_id FROM claimed)),
  'claimed rows are leased for 10 minutes');
SELECT pg_temp.check((SELECT count(*) = 0 FROM public.nabidh_claim_due_submissions(10)), 'a second claim gets nothing (no double send)');

SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'sent', 'msg-1', NULL, '{"resourceType":"Bundle"}') = 'sent', 'record sent');
SELECT pg_temp.check(
  (SELECT status = 'sent' AND attempts = 1 AND nabidh_message_id = 'msg-1' AND sent_at IS NOT NULL AND next_attempt_at IS NULL
      AND payload->>'resourceType' = 'Bundle'
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'sent: status, attempt counted, message id and payload kept');
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'), 'accepted') = 'accepted',
  'a sent submission can be confirmed as accepted');
SELECT pg_temp.check(
  (SELECT status = 'accepted' AND attempts = 1 AND accepted_at IS NOT NULL AND nabidh_message_id = 'msg-1'
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'),
  'accepted keeps the attempt count and message id');
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'), 'failed', NULL, 'late') = 'accepted',
  'results for a finished submission are ignored');

SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a7'), 'accepted', 'msg-7') = 'accepted',
  'record accepted directly');

-- failed with backoff, then terminal after max_attempts
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'), 'failed', NULL, 'HTTP 503') = 'queued',
  'first failure stays queued for retry');
SELECT pg_temp.check(
  (SELECT attempts = 1 AND last_outcome = 'failed' AND last_error = 'HTTP 503'
      AND next_attempt_at BETWEEN now() + interval '4 minutes' AND now() + interval '6 minutes'
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'first retry in 5 minutes');
SELECT public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'), 'failed', NULL, 'HTTP 503');
SELECT pg_temp.check(
  (SELECT attempts = 2 AND next_attempt_at BETWEEN now() + interval '9 minutes' AND now() + interval '11 minutes'
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'second retry in 10 minutes (exponential backoff)');
RESET ROLE;
UPDATE public.nabidh_submissions SET max_attempts = 3 WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'), 'failed', NULL, 'HTTP 503') = 'failed',
  'failure at max_attempts is terminal');
SELECT pg_temp.check(
  (SELECT status = 'failed' AND attempts = 3 AND failed_at IS NOT NULL AND next_attempt_at IS NULL
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'terminal failure: status failed, no next attempt');

-- not configured: stays queued, retry in 1 hour, not counted
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a5'), 'not_configured', NULL,
  'NABIDH endpoint is not configured') = 'queued', 'not_configured stays queued');
SELECT pg_temp.check(
  (SELECT status = 'queued' AND attempts = 0 AND last_outcome = 'not_configured' AND sent_at IS NULL
      AND last_error = 'NABIDH endpoint is not configured'
      AND next_attempt_at BETWEEN now() + interval '59 minutes' AND now() + interval '61 minutes'
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a5'),
  'not_configured: no attempt counted, never marked sent, retried in 1 hour');

-- rejected: failed at once
SELECT pg_temp.check(public.nabidh_record_submission_result(
  (SELECT submission_id FROM claimed WHERE appointment_id = '00000000-0000-0000-0000-0000000000a6'), 'rejected', NULL,
  'HTTP 422 invalid Encounter') = 'failed', 'rejected fails at once');
DO $$ BEGIN
  PERFORM public.nabidh_record_submission_result(gen_random_uuid(), 'bogus');
  RAISE EXCEPTION 'not ok - unknown outcome accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT 'ok - unknown outcomes are refused';
RESET ROLE;

-- Claim re-checks the Emirates ID; a disabled clinic is skipped.
UPDATE public.appointments SET status = 'completed' WHERE id = '00000000-0000-0000-0000-0000000000a8';
UPDATE public.user_profiles SET emirates_id_verified_at = NULL WHERE user_id = 'e0000000-0000-0000-0000-000000000001';
UPDATE public.facility_nabidh_settings SET enabled = false WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.check((SELECT count(*) = 0 FROM public.nabidh_claim_due_submissions(10)), 'a clinic that turned NABIDH off is skipped by the worker');
RESET ROLE;
UPDATE public.facility_nabidh_settings SET enabled = true WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.check((SELECT count(*) = 0 FROM public.nabidh_claim_due_submissions(10)), 'a patient no longer verified is not sent');
RESET ROLE;
SELECT pg_temp.check(
  (SELECT status = 'blocked' FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a8'),
  'claim moves a no-longer-verified patient back to blocked');
UPDATE public.user_profiles SET emirates_id_verified_at = now() WHERE user_id = 'e0000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- 6. Retry from the clinic
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.clinic_retry_nabidh_submission(
    (SELECT id FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'));
  RAISE EXCEPTION 'not ok - receptionist retried';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT 'ok - receptionist cannot retry';
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
SELECT public.clinic_retry_nabidh_submission(
  (SELECT id FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'));
SELECT pg_temp.check(
  (SELECT status = 'queued' AND next_attempt_at <= now() AND failed_at IS NULL AND max_attempts = 4
   FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a2'),
  'manager retry: failed -> queued, due now, one more attempt allowed');
DO $$ BEGIN
  PERFORM public.clinic_retry_nabidh_submission(
    (SELECT id FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a1'));
  RAISE EXCEPTION 'not ok - retried an accepted submission';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT 'ok - accepted submissions cannot be retried';
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.clinic_retry_nabidh_submission('00000000-0000-0000-0000-000000000000');
  RAISE EXCEPTION 'not ok - missing row';
EXCEPTION WHEN no_data_found THEN NULL; END $$;
RESET ROLE;
DO $$
DECLARE v_id uuid := (SELECT id FROM public.nabidh_submissions WHERE appointment_id = '00000000-0000-0000-0000-0000000000a6');
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.clinic_retry_nabidh_submission(v_id);
    RAISE EXCEPTION 'not ok - clinic B retried clinic A submission';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  RESET ROLE;
END $$;
SELECT 'ok - another clinic cannot retry this clinic''s submission';

-- ---------------------------------------------------------------------------
-- 7. Alerts
-- ---------------------------------------------------------------------------
UPDATE public.facilities SET license_expiry = current_date + 10 WHERE id = 'f0000000-0000-0000-0000-00000000000a';
UPDATE public.nabidh_submissions SET encounter_closed_at = now() - interval '49 hours'
WHERE appointment_id = '00000000-0000-0000-0000-0000000000a3';
-- failed: a6; blocked: a3; unsent > 48 h: a3; licence in 10 days; credentials in 20 days.
SELECT pg_temp.check(public.nabidh_raise_clinic_alerts() = 10, 'alerts: 5 alerts x (clinic admin + manager)');
SELECT pg_temp.check(
  (SELECT count(*) = 5 FROM public.notifications
   WHERE user_id = 'a0000000-0000-0000-0000-00000000000a' AND type = 'alert' AND action_url = '/clinic/settings')
  AND (SELECT count(*) = 5 FROM public.notifications WHERE user_id = 'a0000000-0000-0000-0000-00000000000b')
  AND (SELECT count(*) = 0 FROM public.notifications WHERE user_id = 'a0000000-0000-0000-0000-00000000000c')
  AND (SELECT count(*) = 0 FROM public.notifications WHERE user_id = 'b0000000-0000-0000-0000-00000000000a'),
  'alerts go to clinic A admin and manager only (not receptionist, not clinic B)');
SELECT pg_temp.check(
  (SELECT array_agg(title ORDER BY title) = ARRAY[
     'DHA facility licence expires soon', 'NABIDH credentials expire soon', 'NABIDH submissions failed',
     'NABIDH: Emirates ID not verified', 'NABIDH: visits not sent']
   FROM public.notifications WHERE user_id = 'a0000000-0000-0000-0000-00000000000a'),
  'alert titles: failed, blocked, unsent, licence and credentials expiry');
SELECT pg_temp.check(public.nabidh_raise_clinic_alerts() = 0, 'alerts are not repeated within 24 hours');
UPDATE public.facility_nabidh_settings SET alert_expiry = false, alert_failed = false WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a';
UPDATE public.notifications SET created_at = now() - interval '25 hours' WHERE user_id = 'a0000000-0000-0000-0000-00000000000a';
SELECT pg_temp.check(public.nabidh_raise_clinic_alerts() = 2, 'after 24 h only the switched-on alerts repeat');
UPDATE public.facilities SET license_expiry = current_date - 1 WHERE id = 'f0000000-0000-0000-0000-00000000000a';
UPDATE public.facility_nabidh_settings SET alert_expiry = true WHERE facility_id = 'f0000000-0000-0000-0000-00000000000a';
SELECT pg_temp.check(public.nabidh_raise_clinic_alerts() = 3, 'an expired licence is a new alert for admin and manager; credentials alert repeats for the admin after 24 h');

SELECT 'all NABIDH checks passed';
ROLLBACK;
