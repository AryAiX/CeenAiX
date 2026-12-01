-- Regression coverage for 20261202000001_medication_change_requests.sql (CLN-12).
-- Run with psql as a superuser against a non-production database that has the repo migrations
-- applied. It creates its own users and fixtures; everything is rolled back.
\set ON_ERROR_STOP 1
BEGIN;

-- Fixtures (as superuser)
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-1111-1111-111111111111', 'patient@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'doctor@test.local'),
  ('33333333-3333-3333-3333-333333333333', 'other-doctor@test.local'),
  ('44444444-4444-4444-4444-444444444444', 'pharmacist@test.local'),
  ('55555555-5555-5555-5555-555555555555', 'other-pharmacist@test.local');

INSERT INTO public.appointments (id, patient_id, doctor_id, scheduled_at)
VALUES ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222', now() + interval '1 day');

INSERT INTO public.organizations (id, slug, name, kind) VALUES
  ('0a000000-0000-0000-0000-000000000001', 'test-pharmacy-1', 'Test Pharmacy 1', 'pharmacy'),
  ('0a000000-0000-0000-0000-000000000002', 'test-pharmacy-2', 'Test Pharmacy 2', 'pharmacy');

INSERT INTO public.organization_members (organization_id, user_id, role_title) VALUES
  ('0a000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'Pharmacist'),
  ('0a000000-0000-0000-0000-000000000002', '55555555-5555-5555-5555-555555555555', 'Pharmacist');

INSERT INTO public.prescriptions (id, patient_id, doctor_id, appointment_id, pharmacy_organization_id) VALUES
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   '22222222-2222-2222-2222-222222222222', 'a0000000-0000-0000-0000-000000000001',
   '0a000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111',
   '22222222-2222-2222-2222-222222222222', 'a0000000-0000-0000-0000-000000000001',
   '0a000000-0000-0000-0000-000000000002');

INSERT INTO public.prescription_items (id, prescription_id, medication_name, dosage, frequency) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Amoxicillin', '500 mg', 'TID'),
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'Ibuprofen', '400 mg', 'BID');

INSERT INTO public.consultation_recordings (id, appointment_id, doctor_id, patient_id)
VALUES ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        '22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111');

INSERT INTO public.ai_clinical_notes (id, recording_id, appointment_id, doctor_id, patient_id)
VALUES ('e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
        'a0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111');

-- 1. Patient adds a reported medication -> pending 'patient' / 'add' request, doctor notified.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
INSERT INTO public.patient_reported_medications (id, patient_id, medication_name, dosage, frequency)
VALUES ('f0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Metformin', '500 mg', 'BID');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests
          WHERE patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000001'
            AND source = 'patient' AND change_kind = 'add' AND status = 'pending' AND doctor_id IS NULL) = 1,
    'patient can see the pending add request';
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.notifications
          WHERE user_id = '22222222-2222-2222-2222-222222222222' AND type = 'medication'
            AND action_url = '/doctor/patients/11111111-1111-1111-1111-111111111111') = 1,
    'treating doctor notified';
  ASSERT (SELECT count(*) FROM public.audit_logs a JOIN public.medication_change_requests r ON r.id = a.record_id
          WHERE a.table_name = 'medication_change_requests' AND a.action = 'create'
            AND r.patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000001') = 1,
    'create audited';
END $$;

-- 2. Unrelated doctor cannot see or decide it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests) = 0, 'unrelated doctor sees nothing';
END $$;
RESET ROLE;
CREATE TEMP TABLE req_ids ON COMMIT DROP AS
  SELECT id FROM public.medication_change_requests
  WHERE patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000001';
GRANT SELECT ON req_ids TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM public.decide_medication_change_request((SELECT id FROM req_ids), 'approved', NULL);
    RAISE EXCEPTION 'unrelated doctor was able to decide';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- 3. Treating doctor: reject without a note fails; approve records decided_by / decided_at.
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests WHERE id = (SELECT id FROM req_ids)) = 1,
    'treating doctor sees the request';
  BEGIN
    PERFORM public.decide_medication_change_request((SELECT id FROM req_ids), 'rejected', '   ');
    RAISE EXCEPTION 'reject without note succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
SELECT status, decided_by FROM public.decide_medication_change_request((SELECT id FROM req_ids), 'approved', 'Continue as before');
DO $$ BEGIN
  BEGIN
    PERFORM public.decide_medication_change_request((SELECT id FROM req_ids), 'rejected', 'changed my mind');
    RAISE EXCEPTION 'second decision succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    UPDATE public.medication_change_requests SET status = 'rejected' WHERE id = (SELECT id FROM req_ids);
    RAISE EXCEPTION 'direct UPDATE by doctor succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT decided_by = '22222222-2222-2222-2222-222222222222' AND decided_at IS NOT NULL
                 AND status = 'approved' AND decision_note = 'Continue as before'
          FROM public.medication_change_requests WHERE id = (SELECT id FROM req_ids)), 'decision recorded';
  ASSERT (SELECT review_status FROM public.patient_reported_medications
          WHERE id = 'f0000000-0000-0000-0000-000000000001') = 'reviewed', 'reported medication reviewed';
  ASSERT (SELECT count(*) FROM public.audit_logs WHERE table_name = 'medication_change_requests'
            AND action = 'update' AND record_id = (SELECT id FROM req_ids)
            AND user_id = '22222222-2222-2222-2222-222222222222'
            AND new_value->>'decided_by' = '22222222-2222-2222-2222-222222222222') = 1, 'decision audited';
  ASSERT (SELECT count(*) FROM public.notifications WHERE user_id = '11111111-1111-1111-1111-111111111111'
            AND title = 'Medication change approved' AND action_url = '/patient/prescriptions') = 1,
    'patient notified of decision';
END $$;

-- 4. Pharmacy member submits for its assigned prescription only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
CREATE TEMP TABLE pharm_req ON COMMIT DROP AS
  SELECT public.submit_medication_change_request(
    p_source => 'pharmacy', p_change_kind => 'modify', p_medication_name => 'Amoxicillin',
    p_dosage => '250 mg', p_reason => 'Out of 500 mg; substitute 2 x 250 mg',
    p_prescription_item_id => 'c0000000-0000-0000-0000-000000000001',
    p_pharmacy_organization_id => '0a000000-0000-0000-0000-000000000001') AS id;
DO $$ BEGIN
  ASSERT (SELECT public.submit_medication_change_request(
    p_source => 'pharmacy', p_change_kind => 'modify', p_medication_name => 'Amoxicillin',
    p_dosage => '250 mg', p_reason => 'again',
    p_prescription_item_id => 'c0000000-0000-0000-0000-000000000001')) = (SELECT id FROM pharm_req),
    'identical pending request is deduplicated';
  ASSERT (SELECT doctor_id FROM public.medication_change_requests WHERE id = (SELECT id FROM pharm_req))
    = '22222222-2222-2222-2222-222222222222', 'pharmacy request goes to the prescriber';
  ASSERT (SELECT count(*) FROM public.medication_change_requests WHERE source = 'patient') = 0,
    'pharmacy cannot read patient-sourced requests';
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'pharmacy', p_change_kind => 'modify', p_medication_name => 'Ibuprofen',
      p_prescription_item_id => 'c0000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'pharmacy submitted for a prescription assigned elsewhere';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'pharmacy', p_change_kind => 'modify', p_medication_name => 'Amoxicillin',
      p_prescription_item_id => 'c0000000-0000-0000-0000-000000000001',
      p_pharmacy_organization_id => '0a000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'pharmacy submitted claiming another organization';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests) = 0, 'other pharmacy sees nothing';
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'pharmacy', p_change_kind => 'modify', p_medication_name => 'Amoxicillin',
      p_prescription_item_id => 'c0000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'non-member pharmacist submitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
-- Ended membership no longer counts.
RESET ROLE;
UPDATE public.organization_members SET ends_at = now() - interval '1 minute'
WHERE user_id = '44444444-4444-4444-4444-444444444444';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'pharmacy', p_change_kind => 'stop', p_medication_name => 'Amoxicillin',
      p_prescription_item_id => 'c0000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'ended member submitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
UPDATE public.organization_members SET ends_at = NULL
WHERE user_id = '44444444-4444-4444-4444-444444444444';

-- Doctor rejects the pharmacy request with a note -> pharmacist notified.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
SELECT status FROM public.decide_medication_change_request((SELECT id FROM pharm_req), 'rejected', 'Keep 500 mg; order stock');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.notifications WHERE user_id = '44444444-4444-4444-4444-444444444444'
            AND title = 'Medication change not approved' AND action_url = '/pharmacy/dispensing') = 1,
    'pharmacist notified of rejection';
END $$;

-- 5. Direct INSERT by any authenticated user fails.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.medication_change_requests (patient_id, source, change_kind, medication_name, created_by, status, decided_by, decided_at)
    VALUES ('11111111-1111-1111-1111-111111111111', 'patient', 'add', 'Forged', '11111111-1111-1111-1111-111111111111',
            'approved', '11111111-1111-1111-1111-111111111111', now());
    RAISE EXCEPTION 'direct INSERT succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.insert_medication_change_request(
      '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', NULL, NULL,
      'patient', 'add', 'Forged', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false);
    RAISE EXCEPTION 'internal insert function callable by clients';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Patient cannot submit an AI Scribe or pharmacy request.
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'ai_scribe', p_change_kind => 'add', p_medication_name => 'Forged',
      p_ai_clinical_note_id => 'e0000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'patient submitted as AI Scribe';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- 6. AI Scribe: the owning doctor can send; another doctor cannot.
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
DO $$
DECLARE v_id uuid;
BEGIN
  v_id := public.submit_medication_change_request(
    p_source => 'ai_scribe', p_change_kind => 'add', p_medication_name => 'Paracetamol',
    p_dosage => '1 g', p_frequency => 'PRN', p_ai_clinical_note_id => 'e0000000-0000-0000-0000-000000000001');
  ASSERT (SELECT doctor_id = '22222222-2222-2222-2222-222222222222'
                 AND appointment_id = 'a0000000-0000-0000-0000-000000000001'
                 AND patient_id = '11111111-1111-1111-1111-111111111111'
          FROM public.medication_change_requests WHERE id = v_id), 'AI request owned by the doctor';
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM public.submit_medication_change_request(
      p_source => 'ai_scribe', p_change_kind => 'add', p_medication_name => 'Paracetamol',
      p_ai_clinical_note_id => 'e0000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'other doctor used someone else''s AI note';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- 7. Patient stop / withdraw / unchanged replace.
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
-- Aspirin added then removed before any decision -> the pending add is withdrawn, no stop.
INSERT INTO public.patient_reported_medications (id, patient_id, medication_name)
VALUES ('f0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Aspirin');
UPDATE public.patient_reported_medications SET is_deleted = true, deleted_at = now()
WHERE id = 'f0000000-0000-0000-0000-000000000002';
-- Approved Metformin removed -> 'stop' request; re-added unchanged in the same transaction
-- (the pre-visit replace path) -> stop withdrawn, new row keeps 'reviewed', no new request.
UPDATE public.patient_reported_medications SET is_deleted = true, deleted_at = now()
WHERE id = 'f0000000-0000-0000-0000-000000000001';
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests
          WHERE patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000002' AND NOT is_deleted) = 0,
    'withdrawn add hidden';
  ASSERT (SELECT count(*) FROM public.medication_change_requests
          WHERE patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000001'
            AND change_kind = 'stop' AND status = 'pending' AND NOT is_deleted) = 1, 'stop request created';
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
INSERT INTO public.patient_reported_medications (id, patient_id, medication_name, dosage, frequency)
VALUES ('f0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'metformin', '500 mg', 'BID');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests
          WHERE patient_id = '11111111-1111-1111-1111-111111111111' AND source = 'patient'
            AND status = 'pending' AND NOT is_deleted) = 0, 'unchanged replace leaves nothing pending';
  ASSERT (SELECT review_status FROM public.patient_reported_medications
          WHERE id = 'f0000000-0000-0000-0000-000000000003') = 'reviewed', 'unchanged replace stays reviewed';
END $$;
-- Ending the medication (is_current = false) without re-adding -> a real stop request.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
UPDATE public.patient_reported_medications SET is_current = false
WHERE id = 'f0000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.medication_change_requests
          WHERE patient_reported_medication_id = 'f0000000-0000-0000-0000-000000000003'
            AND change_kind = 'stop' AND status = 'pending') = 1, 'ending a medication asks to stop';
END $$;

-- 8. Legacy RPC still works.
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
SELECT public.mark_doctor_reported_medications_reviewed(ARRAY['f0000000-0000-0000-0000-000000000003']::uuid[]) AS legacy_marked;

RESET ROLE;
SELECT source, change_kind, medication_name, status, is_deleted, decided_by IS NOT NULL AS decided
FROM public.medication_change_requests ORDER BY created_at, medication_name;
\echo 'ALL MEDICATION CHANGE CHECKS PASSED'
ROLLBACK;
