-- Behaviour test for 20261229000021_account_deletion_precheck.sql (QA-651): can_delete_current_user_account()
-- answers what delete_current_user_account() would do, and changes nothing.
-- Run as the migration owner (postgres) in a database with the migrations applied:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/account_deletion_precheck.sql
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
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- Signs in as p_user (or nobody) for the rest of the transaction.
CREATE FUNCTION pg_temp.sign_in(p_user uuid) RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
$$;

-- As p_user: can_delete_current_user_account(), and the SQLSTATE delete_current_user_account() fails with ('' = deleted).
CREATE FUNCTION pg_temp.try_as(p_user uuid, OUT can_delete boolean, OUT delete_error text) RETURNS record
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.sign_in(p_user);
  SET LOCAL ROLE authenticated;
  can_delete := public.can_delete_current_user_account();
  BEGIN
    PERFORM public.delete_current_user_account();
    delete_error := '';
  EXCEPTION WHEN OTHERS THEN
    delete_error := SQLSTATE || ' ' || SQLERRM;
  END;
  RESET ROLE;
  PERFORM pg_temp.sign_in(NULL);
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.try_as(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.sign_in(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('f6510000-0000-0000-0000-000000000001', 'free@delete.test'),
  ('f6510000-0000-0000-0000-000000000002', 'allergy@delete.test'),
  ('f6510000-0000-0000-0000-000000000003', 'removed-allergy@delete.test'),
  ('f6510000-0000-0000-0000-000000000004', 'conversation@delete.test'),
  ('f6510000-0000-0000-0000-000000000005', 'appointment@delete.test'),
  ('f6510000-0000-0000-0000-000000000006', 'doctor@delete.test');
INSERT INTO public.user_profiles (user_id, full_name, role)
SELECT id, email, CASE WHEN email LIKE 'doctor%' THEN 'doctor' ELSE 'patient' END::public.user_role
FROM auth.users WHERE email LIKE '%@delete.test'
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.allergies (patient_id, allergen) VALUES ('f6510000-0000-0000-0000-000000000002', 'Penicillin');
INSERT INTO public.allergies (patient_id, allergen, is_deleted) VALUES ('f6510000-0000-0000-0000-000000000003', 'Pollen', true);
INSERT INTO public.conversations (created_by) VALUES ('f6510000-0000-0000-0000-000000000004');
INSERT INTO public.appointments (patient_id, doctor_id, scheduled_at)
VALUES ('f6510000-0000-0000-0000-000000000005', 'f6510000-0000-0000-0000-000000000006', now() + interval '3 days');

-- Grants: signed-in users only.
SELECT pg_temp.check(has_function_privilege('authenticated', 'public.can_delete_current_user_account()', 'EXECUTE'), 'signed-in users can ask the check');
SELECT pg_temp.check(NOT has_function_privilege('anon', 'public.can_delete_current_user_account()', 'EXECUTE'), 'signed-out callers cannot ask the check');
SELECT pg_temp.check(has_function_privilege('authenticated', 'public.delete_current_user_account()', 'EXECUTE'), 'signed-in users can still delete');

-- Nobody signed in.
SELECT pg_temp.check((SELECT NOT public.can_delete_current_user_account()), 'nobody signed in: check says no');

-- Asking changes nothing: the account and its data are all still there afterwards.
SELECT pg_temp.sign_in('f6510000-0000-0000-0000-000000000001');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(public.can_delete_current_user_account(), 'no care data: check says yes');
SELECT pg_temp.check(public.can_delete_current_user_account(), 'asking twice gives the same answer');
RESET ROLE;
SELECT pg_temp.sign_in(NULL);
SELECT pg_temp.check(EXISTS (SELECT 1 FROM auth.users WHERE id = 'f6510000-0000-0000-0000-000000000001'), 'asking did not delete the account');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = 'f6510000-0000-0000-0000-000000000001'), 'asking did not delete the profile');

-- The check and the deletion always agree.
SELECT pg_temp.check(r.can_delete AND r.delete_error = '', 'no care data: check says yes and the account is deleted')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000001') r;
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'f6510000-0000-0000-0000-000000000001'), 'the free account is gone');

SELECT pg_temp.check(NOT r.can_delete AND r.delete_error LIKE 'P0001 Your account cannot be self-deleted%', 'an allergy: check says no and the deletion is refused')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000002') r;

-- A removed allergy is not one of the rules, but its row still points at the account, so the
-- deletion fails; the check sees that too, because it runs the real deletion.
SELECT pg_temp.check(NOT r.can_delete AND r.delete_error LIKE '23503%', 'only a removed allergy: check says no, as the deletion fails')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000003') r;

SELECT pg_temp.check(NOT r.can_delete AND r.delete_error LIKE 'P0001%', 'a conversation: check says no and the deletion is refused')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000004') r;

SELECT pg_temp.check(NOT r.can_delete AND r.delete_error LIKE 'P0001%', 'an appointment: patient check says no, deletion refused')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000005') r;
SELECT pg_temp.check(NOT r.can_delete AND r.delete_error LIKE 'P0001%', 'an appointment: doctor check says no, deletion refused')
FROM pg_temp.try_as('f6510000-0000-0000-0000-000000000006') r;

SELECT pg_temp.check(
  (SELECT count(*) FROM auth.users WHERE email LIKE '%@delete.test') = 5,
  'refused accounts are all still there');

-- Unchanged: deleting without a sign-in.
SELECT pg_temp.check(r.delete_error LIKE 'P0001 Authentication required.%', 'nobody signed in: deletion asks for a sign-in')
FROM pg_temp.try_as(NULL) r;

ROLLBACK;
