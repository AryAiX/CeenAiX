-- Behaviour test for 20261201000004_clinic_shared_inbox.sql (QA-221, CLN-06).
-- Run as the migration owner in a database with the migrations applied:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/clinic_shared_inbox.sql
-- Re-runs the migration inside the transaction to check the backfill, then rolls everything back.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('00000000-0000-0000-0000-0000000000a1','admin@t'),
 ('00000000-0000-0000-0000-0000000000a2','recep@t'),
 ('00000000-0000-0000-0000-0000000000a3','leaver@t'),
 ('00000000-0000-0000-0000-0000000000a4','otherclinic@t'),
 ('00000000-0000-0000-0000-0000000000b1','pat@t'),
 ('00000000-0000-0000-0000-0000000000b2','pat2@t');
INSERT INTO public.user_profiles (user_id, role, full_name) VALUES
 ('00000000-0000-0000-0000-0000000000a1','clinic','Admin A'),
 ('00000000-0000-0000-0000-0000000000a2','clinic','Recep R'),
 ('00000000-0000-0000-0000-0000000000a3','clinic','Leaver L'),
 ('00000000-0000-0000-0000-0000000000a4','clinic','Other G'),
 ('00000000-0000-0000-0000-0000000000b1','patient','Pat P'),
 ('00000000-0000-0000-0000-0000000000b2','patient','Pat Q');
INSERT INTO public.facilities (id, name, facility_type, address, city) VALUES
 ('00000000-0000-0000-0000-0000000000f1','Clinic F','clinic','Addr','Dubai'),
 ('00000000-0000-0000-0000-0000000000f2','Clinic G','clinic','Addr','Dubai');
INSERT INTO public.clinic_portal_members (facility_id, user_id, portal_role) VALUES
 ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000a1','clinic_admin'),
 ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000a2','clinic_receptionist'),
 ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000a3','clinic_manager'),
 ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000a4','clinic_admin');
INSERT INTO public.appointments (patient_id, doctor_id, facility_id, type, status, scheduled_at, duration_minutes, chief_complaint)
SELECT '00000000-0000-0000-0000-0000000000b1', up.user_id, '00000000-0000-0000-0000-0000000000f1', 'in_person', 'scheduled', now() + interval '1 day', 30, 'Consultation'
FROM public.user_profiles up WHERE up.role = 'doctor' LIMIT 1;
-- old-style direct thread between the leaver and the patient, and between two colleagues
INSERT INTO public.conversations (id, created_by, participant_ids, subject) VALUES
 ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a3','["00000000-0000-0000-0000-0000000000a3","00000000-0000-0000-0000-0000000000b1"]','Old thread'),
 ('00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000a1','["00000000-0000-0000-0000-0000000000a1","00000000-0000-0000-0000-0000000000a2"]','Colleagues');
INSERT INTO public.messages (conversation_id, sender_id, body, sent_at) VALUES
 ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000b1','Hello from patient', now() - interval '2 hours'),
 ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a3','Reply from leaver', now() - interval '1 hour');

\ir ../migrations/20261201000004_clinic_shared_inbox.sql

SELECT 'backfill: staff thread moved to clinic' AS t, facility_id = '00000000-0000-0000-0000-0000000000f1' AND counterparty_user_id = '00000000-0000-0000-0000-0000000000b1' AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT 'backfill: colleague thread untouched' AS t, facility_id IS NULL AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c2';
UPDATE public.clinic_portal_members SET is_active = false WHERE user_id = '00000000-0000-0000-0000-0000000000a3';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true);
SELECT 'leaver lost access' AS t, count(*) = 0 AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT 'leaver cannot read messages' AS t, count(*) = 0 AS ok FROM public.messages WHERE conversation_id = '00000000-0000-0000-0000-0000000000c1';
DO $$ BEGIN INSERT INTO public.messages (conversation_id, sender_id, body, sent_at) VALUES ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a3','still here?', now()); RAISE EXCEPTION 'leaver sent'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: leaver cannot send'; END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
SELECT 'receptionist sees clinic thread' AS t, count(*) = 1 AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT 'receptionist reads history' AS t, count(*) = 2 AS ok FROM public.messages WHERE conversation_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO public.messages (conversation_id, sender_id, body, sent_at) VALUES ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a2','Reply from reception', now());
SELECT 'staff read marks only patient messages' AS t, public.mark_conversation_messages_read('00000000-0000-0000-0000-0000000000c1') = 1 AS ok;
SELECT 'leaver message to patient still unread' AS t, read_at IS NULL AS ok FROM public.messages WHERE body = 'Reply from leaver';
DO $$ BEGIN UPDATE public.conversations SET assigned_staff_id = '00000000-0000-0000-0000-0000000000a2' WHERE id = '00000000-0000-0000-0000-0000000000c1'; RAISE EXCEPTION 'direct assign'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: no direct assignment'; END $$;
DO $$ BEGIN PERFORM public.clinic_assign_conversation('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1'); RAISE EXCEPTION 'receptionist assigned other'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: receptionist cannot assign others'; END $$;
SELECT public.clinic_assign_conversation('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a2');
SELECT 'receptionist takes thread' AS t, assigned_staff_name = 'Recep R' AND facility_name = 'Clinic F' AS ok FROM public.get_conversation_clinic_details(ARRAY['00000000-0000-0000-0000-0000000000c1'::uuid]);
SELECT 'inbox staff list: active only' AS t, count(*) = 2 AND bool_and(user_id <> '00000000-0000-0000-0000-0000000000a3') AS ok FROM public.clinic_inbox_staff();
DO $$ BEGIN DELETE FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1'; IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1') THEN RAISE EXCEPTION 'receptionist deleted thread'; END IF; RAISE NOTICE 'ok: thread cannot be deleted'; END $$;
DO $$ BEGIN UPDATE public.conversations SET last_message_at = now() WHERE id = '00000000-0000-0000-0000-0000000000c1'; IF NOT FOUND THEN RAISE EXCEPTION 'staff cannot bump timestamp'; END IF; RAISE NOTICE 'ok: staff can update last_message_at'; END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SELECT public.clinic_assign_conversation('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1');
DO $$ BEGIN PERFORM public.clinic_assign_conversation('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a3'); RAISE EXCEPTION 'assigned leaver'; EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok: cannot assign former staff'; END $$;
SELECT 'admin opens same clinic thread with patient' AS t, public.get_or_create_direct_conversation('00000000-0000-0000-0000-0000000000b1', 'Hi') = '00000000-0000-0000-0000-0000000000c1' AS ok;
SELECT 'colleague dm stays direct' AS t, public.get_or_create_direct_conversation('00000000-0000-0000-0000-0000000000a2', 'Hi') = '00000000-0000-0000-0000-0000000000c2' AS ok;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
SELECT 'other clinic sees nothing' AS t, count(*) = 0 AS ok FROM public.conversations WHERE facility_id = '00000000-0000-0000-0000-0000000000f1';

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
SELECT 'patient keeps the thread' AS t, count(*) = 1 AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT 'patient sees clinic name' AS t, facility_name = 'Clinic F' AS ok FROM public.get_conversation_clinic_details(ARRAY['00000000-0000-0000-0000-0000000000c1'::uuid]);
SELECT 'patient read marks staff messages' AS t, public.mark_conversation_messages_read('00000000-0000-0000-0000-0000000000c1') = 2 AS ok;
SELECT 'patient messaging a staff member lands in clinic thread' AS t, public.get_or_create_direct_conversation('00000000-0000-0000-0000-0000000000a2', 'Hi') = '00000000-0000-0000-0000-0000000000c1' AS ok;
SELECT 'patient sees reception name' AS t, count(*) = 1 AS ok FROM public.get_conversation_counterparty_profiles(ARRAY['00000000-0000-0000-0000-0000000000a1'::uuid]);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
SELECT 'other patient sees nothing' AS t, count(*) = 0 AS ok FROM public.conversations WHERE id = '00000000-0000-0000-0000-0000000000c1';
RESET ROLE;
ROLLBACK;
