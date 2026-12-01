-- CLN-12 (product decision 2026-11-30): medication changes from pharmacies, patients or the AI Scribe
-- wait for the doctor's approval, and the approval is recorded against the doctor's identity.
--
-- Until now a patient-reported medication only had a "reviewed" flag (DOC-14), with no record of
-- who reviewed it or when; pharmacies could only put an item on hold; and the AI Scribe's
-- medication list was shown read-only and never reached the chart.
--
--   * New enums medication_change_source (patient | pharmacy | ai_scribe), medication_change_kind
--     (add | stop | modify) and medication_change_status (pending | approved | rejected).
--   * New table medication_change_requests: one row per proposed change, linked to the
--     prescription item, patient-reported medication or AI note it came from. doctor_id is the
--     doctor who must decide; NULL means any doctor with a care relationship (a non-deleted
--     appointment with the patient). decided_by / decided_at record the deciding doctor
--     (auth.uid(); this becomes the UAE Pass-verified doctor once UAE Pass ships).
--   * Clients can only read the table. Every write goes through the database functions below,
--     which check who the caller is, write audit_logs and send notifications:
--       - submit_medication_change_request: patient (own record), pharmacy (an active member of the
--         pharmacy the prescription is assigned to; the request goes to the prescribing doctor) or
--         ai_scribe (the doctor who owns the AI note, with a care relationship). An identical
--         pending request is returned instead of creating a second one.
--       - decide_medication_change_request: approve or reject (a note is required to reject),
--         only while pending, only by a doctor who may see the request. Deciding a patient
--         request also marks the linked patient-reported medication as reviewed. The submitter
--         is notified.
--   * Triggers on patient_reported_medications: adding a current medication creates a pending
--     'add' request; removing or ending one creates a pending 'stop' request (or withdraws the
--     pending 'add' if the doctor has not decided yet). When the pre-visit / AI chat flow replaces
--     the list in one transaction, a medication that is removed and added again becomes one
--     'modify' request, or nothing if it is unchanged and was already reviewed.
--   * Existing current medications still waiting for review get a pending 'add' request (no
--     notifications are sent for these).
--   * mark_doctor_reported_medications_reviewed is unchanged and keeps working.
-- No DROP of tables or columns. Safe to run more than once.

DO $$
BEGIN
  CREATE TYPE public.medication_change_source AS ENUM ('patient', 'pharmacy', 'ai_scribe');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE public.medication_change_kind AS ENUM ('add', 'stop', 'modify');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE public.medication_change_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.medication_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES auth.users(id),
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  source public.medication_change_source NOT NULL,
  change_kind public.medication_change_kind NOT NULL,
  medication_name text NOT NULL,
  dosage text,
  frequency text,
  duration text,
  instructions text,
  prescription_item_id uuid REFERENCES public.prescription_items(id) ON DELETE SET NULL,
  patient_reported_medication_id uuid REFERENCES public.patient_reported_medications(id) ON DELETE SET NULL,
  ai_clinical_note_id uuid REFERENCES public.ai_clinical_notes(id) ON DELETE SET NULL,
  pharmacy_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  reason text,
  status public.medication_change_status NOT NULL DEFAULT 'pending',
  decided_by uuid REFERENCES auth.users(id),
  decided_at timestamptz,
  decision_note text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  CONSTRAINT medication_change_requests_name_chk
    CHECK (char_length(btrim(medication_name)) BETWEEN 1 AND 200),
  CONSTRAINT medication_change_requests_text_len_chk
    CHECK (
      char_length(coalesce(reason, '')) <= 2000
      AND char_length(coalesce(decision_note, '')) <= 2000
      AND char_length(coalesce(instructions, '')) <= 2000
      AND char_length(coalesce(dosage, '')) <= 200
      AND char_length(coalesce(frequency, '')) <= 200
      AND char_length(coalesce(duration, '')) <= 200
    ),
  CONSTRAINT medication_change_requests_decision_chk
    CHECK (
      (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
      OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_medication_change_requests_patient_status
  ON public.medication_change_requests(patient_id, status);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_doctor_status
  ON public.medication_change_requests(doctor_id, status);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_appointment
  ON public.medication_change_requests(appointment_id);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_prescription_item
  ON public.medication_change_requests(prescription_item_id);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_reported_medication
  ON public.medication_change_requests(patient_reported_medication_id);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_ai_note
  ON public.medication_change_requests(ai_clinical_note_id);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_pharmacy
  ON public.medication_change_requests(pharmacy_organization_id);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_decided_by
  ON public.medication_change_requests(decided_by);
CREATE INDEX IF NOT EXISTS idx_medication_change_requests_created_by
  ON public.medication_change_requests(created_by);

DROP TRIGGER IF EXISTS trg_medication_change_requests_updated_at ON public.medication_change_requests;
CREATE TRIGGER trg_medication_change_requests_updated_at
  BEFORE UPDATE ON public.medication_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.medication_change_requests ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.medication_change_requests FROM anon, authenticated;
REVOKE ALL ON public.medication_change_requests FROM anon;
GRANT SELECT ON public.medication_change_requests TO authenticated;

DROP POLICY IF EXISTS "patients_read_own_medication_change_requests" ON public.medication_change_requests;
CREATE POLICY "patients_read_own_medication_change_requests"
  ON public.medication_change_requests
  FOR SELECT
  TO authenticated
  USING (patient_id = auth.uid() AND NOT is_deleted);

DROP POLICY IF EXISTS "doctors_read_medication_change_requests" ON public.medication_change_requests;
CREATE POLICY "doctors_read_medication_change_requests"
  ON public.medication_change_requests
  FOR SELECT
  TO authenticated
  USING (
    NOT is_deleted
    AND (
      doctor_id = auth.uid()
      OR (
        doctor_id IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.appointments a
          WHERE a.patient_id = medication_change_requests.patient_id
            AND a.doctor_id = auth.uid()
            AND NOT a.is_deleted
        )
      )
    )
  );

DROP POLICY IF EXISTS "pharmacies_read_own_medication_change_requests" ON public.medication_change_requests;
CREATE POLICY "pharmacies_read_own_medication_change_requests"
  ON public.medication_change_requests
  FOR SELECT
  TO authenticated
  USING (
    NOT is_deleted
    AND pharmacy_organization_id IS NOT NULL
    AND public.is_current_user_ops_org(pharmacy_organization_id, 'pharmacy')
  );

DROP POLICY IF EXISTS "super_admins_read_medication_change_requests" ON public.medication_change_requests;
CREATE POLICY "super_admins_read_medication_change_requests"
  ON public.medication_change_requests
  FOR SELECT
  TO authenticated
  USING (public.is_current_user_super_admin());

-- ---------------------------------------------------------------------------
-- Shared insert: dedupe, audit, notify. Not callable by clients.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.insert_medication_change_request(
  p_actor_id uuid,
  p_patient_id uuid,
  p_doctor_id uuid,
  p_appointment_id uuid,
  p_source public.medication_change_source,
  p_change_kind public.medication_change_kind,
  p_medication_name text,
  p_dosage text,
  p_frequency text,
  p_duration text,
  p_instructions text,
  p_prescription_item_id uuid,
  p_patient_reported_medication_id uuid,
  p_ai_clinical_note_id uuid,
  p_pharmacy_organization_id uuid,
  p_reason text,
  p_notify boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name text := left(NULLIF(btrim(coalesce(p_medication_name, '')), ''), 200);
  v_dosage text := left(NULLIF(btrim(coalesce(p_dosage, '')), ''), 200);
  v_frequency text := left(NULLIF(btrim(coalesce(p_frequency, '')), ''), 200);
  v_duration text := left(NULLIF(btrim(coalesce(p_duration, '')), ''), 200);
  v_instructions text := left(NULLIF(btrim(coalesce(p_instructions, '')), ''), 2000);
  v_reason text := left(NULLIF(btrim(coalesce(p_reason, '')), ''), 2000);
  v_existing_id uuid;
  v_request public.medication_change_requests%ROWTYPE;
  v_title text := 'Medication change awaiting your approval';
  v_action_url text := '/doctor/patients/' || p_patient_id::text;
  v_body text;
  v_target uuid;
BEGIN
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'A medication name is required.' USING ERRCODE = '22023';
  END IF;

  SELECT r.id INTO v_existing_id
  FROM public.medication_change_requests r
  WHERE r.patient_id = p_patient_id
    AND r.status = 'pending'
    AND NOT r.is_deleted
    AND r.source = p_source
    AND r.change_kind = p_change_kind
    AND r.doctor_id IS NOT DISTINCT FROM p_doctor_id
    AND lower(r.medication_name) = lower(v_name)
    AND r.dosage IS NOT DISTINCT FROM v_dosage
    AND r.frequency IS NOT DISTINCT FROM v_frequency
    AND r.duration IS NOT DISTINCT FROM v_duration
    AND r.prescription_item_id IS NOT DISTINCT FROM p_prescription_item_id
    AND r.patient_reported_medication_id IS NOT DISTINCT FROM p_patient_reported_medication_id
    AND r.ai_clinical_note_id IS NOT DISTINCT FROM p_ai_clinical_note_id
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  INSERT INTO public.medication_change_requests (
    patient_id, doctor_id, appointment_id, source, change_kind, medication_name, dosage,
    frequency, duration, instructions, prescription_item_id, patient_reported_medication_id,
    ai_clinical_note_id, pharmacy_organization_id, reason, created_by
  )
  VALUES (
    p_patient_id, p_doctor_id, p_appointment_id, p_source, p_change_kind, v_name, v_dosage,
    v_frequency, v_duration, v_instructions, p_prescription_item_id,
    p_patient_reported_medication_id, p_ai_clinical_note_id, p_pharmacy_organization_id, v_reason,
    p_actor_id
  )
  RETURNING * INTO v_request;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (p_actor_id, 'create', 'medication_change_requests', v_request.id, to_jsonb(v_request));

  IF p_notify THEN
    v_body := left(
      CASE p_source
        WHEN 'patient' THEN 'The patient'
        WHEN 'pharmacy' THEN 'The pharmacy'
        ELSE 'The AI Scribe'
      END
      || ' proposed to ' || p_change_kind::text || ' ' || v_name
      || CASE WHEN v_reason IS NOT NULL THEN ': ' || v_reason ELSE '.' END,
      2000
    );

    FOR v_target IN
      SELECT p_doctor_id WHERE p_doctor_id IS NOT NULL
      UNION
      SELECT DISTINCT a.doctor_id
      FROM public.appointments a
      WHERE p_doctor_id IS NULL
        AND a.patient_id = p_patient_id
        AND a.doctor_id IS NOT NULL
        AND NOT a.is_deleted
    LOOP
      CONTINUE WHEN v_target = p_actor_id;
      -- One unread card per doctor and patient is enough; the patient page lists every request.
      CONTINUE WHEN EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.user_id = v_target
          AND n.title = v_title
          AND n.action_url = v_action_url
          AND NOT n.is_read
          AND NOT n.is_deleted
      );
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      VALUES (v_target, 'medication', v_title, v_body, v_action_url);
    END LOOP;
  END IF;

  RETURN v_request.id;
END;
$$;

REVOKE ALL ON FUNCTION public.insert_medication_change_request(
  uuid, uuid, uuid, uuid, public.medication_change_source, public.medication_change_kind, text,
  text, text, text, text, uuid, uuid, uuid, uuid, text, boolean
) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Submit (patient / pharmacy / AI Scribe)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_medication_change_request(
  p_source public.medication_change_source,
  p_change_kind public.medication_change_kind,
  p_medication_name text DEFAULT NULL,
  p_patient_id uuid DEFAULT NULL,
  p_dosage text DEFAULT NULL,
  p_frequency text DEFAULT NULL,
  p_duration text DEFAULT NULL,
  p_instructions text DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_prescription_item_id uuid DEFAULT NULL,
  p_patient_reported_medication_id uuid DEFAULT NULL,
  p_ai_clinical_note_id uuid DEFAULT NULL,
  p_pharmacy_organization_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_patient_id uuid;
  v_doctor_id uuid;
  v_appointment_id uuid;
  v_name text := p_medication_name;
  v_dosage text := p_dosage;
  v_frequency text := p_frequency;
  v_duration text := p_duration;
  v_instructions text := p_instructions;
  v_pharmacy_id uuid;
  v_item_id uuid;
  v_reported_id uuid;
  v_note_id uuid;
  v_item record;
  v_note record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  CASE p_source
    WHEN 'patient' THEN
      IF p_patient_id IS NOT NULL AND p_patient_id <> v_actor THEN
        RAISE EXCEPTION 'Patients can only propose changes to their own medications.'
          USING ERRCODE = '42501';
      END IF;
      v_patient_id := v_actor;

      IF p_patient_reported_medication_id IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.patient_reported_medications m
          WHERE m.id = p_patient_reported_medication_id
            AND m.patient_id = v_actor
        ) THEN
          RAISE EXCEPTION 'Medication not found.' USING ERRCODE = '42501';
        END IF;
        v_reported_id := p_patient_reported_medication_id;
      END IF;

    WHEN 'pharmacy' THEN
      IF p_prescription_item_id IS NULL THEN
        RAISE EXCEPTION 'A prescription item is required.' USING ERRCODE = '22023';
      END IF;

      SELECT
        pi.id, pi.medication_name, pi.dosage, pi.frequency, pi.duration, pi.instructions,
        p.patient_id, p.doctor_id, p.appointment_id, p.pharmacy_organization_id
      INTO v_item
      FROM public.prescription_items pi
      JOIN public.prescriptions p ON p.id = pi.prescription_id
      WHERE pi.id = p_prescription_item_id
        AND NOT p.is_deleted;

      IF v_item.id IS NULL
         OR v_item.pharmacy_organization_id IS NULL
         OR (p_pharmacy_organization_id IS NOT NULL
             AND p_pharmacy_organization_id <> v_item.pharmacy_organization_id)
         OR NOT EXISTS (
           SELECT 1
           FROM public.organization_members om
           JOIN public.organizations org ON org.id = om.organization_id
           WHERE om.organization_id = v_item.pharmacy_organization_id
             AND om.user_id = v_actor
             AND org.kind = 'pharmacy'
             AND (om.ends_at IS NULL OR om.ends_at > now())
         )
      THEN
        RAISE EXCEPTION 'Only the pharmacy this prescription is assigned to can propose a change.'
          USING ERRCODE = '42501';
      END IF;

      v_patient_id := v_item.patient_id;
      v_doctor_id := v_item.doctor_id;
      v_appointment_id := v_item.appointment_id;
      v_pharmacy_id := v_item.pharmacy_organization_id;
      v_item_id := v_item.id;
      v_name := coalesce(NULLIF(btrim(coalesce(p_medication_name, '')), ''), v_item.medication_name);
      IF p_change_kind <> 'modify' THEN
        v_dosage := coalesce(p_dosage, v_item.dosage);
        v_frequency := coalesce(p_frequency, v_item.frequency);
        v_duration := coalesce(p_duration, v_item.duration);
        v_instructions := coalesce(p_instructions, v_item.instructions);
      END IF;

    WHEN 'ai_scribe' THEN
      IF p_ai_clinical_note_id IS NULL THEN
        RAISE EXCEPTION 'An AI note is required.' USING ERRCODE = '22023';
      END IF;

      SELECT n.id, n.patient_id, n.appointment_id
      INTO v_note
      FROM public.ai_clinical_notes n
      WHERE n.id = p_ai_clinical_note_id
        AND n.doctor_id = v_actor
        AND NOT n.is_deleted;

      IF v_note.id IS NULL
         OR (p_patient_id IS NOT NULL AND p_patient_id <> v_note.patient_id)
         OR NOT EXISTS (
           SELECT 1
           FROM public.appointments a
           WHERE a.patient_id = v_note.patient_id
             AND a.doctor_id = v_actor
             AND NOT a.is_deleted
         )
      THEN
        RAISE EXCEPTION 'Only the doctor who owns this AI note can send its medications for approval.'
          USING ERRCODE = '42501';
      END IF;

      v_patient_id := v_note.patient_id;
      v_doctor_id := v_actor;
      v_appointment_id := v_note.appointment_id;
      v_note_id := v_note.id;
  END CASE;

  RETURN public.insert_medication_change_request(
    v_actor, v_patient_id, v_doctor_id, v_appointment_id, p_source, p_change_kind, v_name,
    v_dosage, v_frequency, v_duration, v_instructions, v_item_id, v_reported_id, v_note_id,
    v_pharmacy_id, p_reason, true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_medication_change_request(
  public.medication_change_source, public.medication_change_kind, text, uuid, text, text, text,
  text, text, uuid, uuid, uuid, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_medication_change_request(
  public.medication_change_source, public.medication_change_kind, text, uuid, text, text, text,
  text, text, uuid, uuid, uuid, uuid
) TO authenticated;

-- ---------------------------------------------------------------------------
-- Decide (doctor)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.decide_medication_change_request(
  p_request_id uuid,
  p_decision public.medication_change_status,
  p_note text DEFAULT NULL
)
RETURNS public.medication_change_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_old public.medication_change_requests%ROWTYPE;
  v_new public.medication_change_requests%ROWTYPE;
  v_verb text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  IF p_decision IS NULL OR p_decision = 'pending' THEN
    RAISE EXCEPTION 'The decision must be approved or rejected.' USING ERRCODE = '22023';
  END IF;

  IF p_decision = 'rejected' AND v_note IS NULL THEN
    RAISE EXCEPTION 'A note is required to reject a medication change.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.medication_change_requests r
  WHERE r.id = p_request_id
    AND NOT r.is_deleted
    AND (
      r.doctor_id = v_actor
      OR (
        r.doctor_id IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.appointments a
          WHERE a.patient_id = r.patient_id
            AND a.doctor_id = v_actor
            AND NOT a.is_deleted
        )
      )
    )
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Medication change request not found.' USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'pending' THEN
    RAISE EXCEPTION 'This medication change has already been decided.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.medication_change_requests
  SET status = p_decision,
      decided_by = v_actor,
      decided_at = now(),
      decision_note = v_note
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  IF v_new.source = 'patient' AND v_new.patient_reported_medication_id IS NOT NULL THEN
    UPDATE public.patient_reported_medications
    SET review_status = 'reviewed'
    WHERE id = v_new.patient_reported_medication_id
      AND review_status <> 'reviewed';
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (v_actor, 'update', 'medication_change_requests', v_new.id, to_jsonb(v_old), to_jsonb(v_new));

  IF v_new.created_by <> v_actor AND v_new.source IN ('patient', 'pharmacy') THEN
    v_verb := CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'did not approve' END;
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_new.created_by,
      'medication',
      CASE WHEN p_decision = 'approved' THEN 'Medication change approved' ELSE 'Medication change not approved' END,
      left(
        'Your doctor ' || v_verb || ' the change to ' || v_new.medication_name
        || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '.' END,
        2000
      ),
      CASE WHEN v_new.source = 'patient' THEN '/patient/prescriptions' ELSE '/pharmacy/dispensing' END
    );
  END IF;

  RETURN v_new;
END;
$$;

REVOKE ALL ON FUNCTION public.decide_medication_change_request(uuid, public.medication_change_status, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_medication_change_request(uuid, public.medication_change_status, text)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- Patient-reported medications: every change waits for the doctor
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.queue_patient_reported_medication_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := coalesce(auth.uid(), NEW.patient_id);
  v_stop public.medication_change_requests%ROWTYPE;
  v_previous public.patient_reported_medications%ROWTYPE;
  v_pending_add uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT NEW.is_current OR NEW.is_deleted THEN
      RETURN NEW;
    END IF;

    -- A list replaced in one transaction (pre-visit, AI chat) stops and re-adds each medication;
    -- now() is the transaction start, so a matching 'stop' from this transaction is the same medication.
    SELECT * INTO v_stop
    FROM public.medication_change_requests r
    WHERE r.patient_id = NEW.patient_id
      AND r.source = 'patient'
      AND r.change_kind = 'stop'
      AND r.status = 'pending'
      AND NOT r.is_deleted
      AND r.created_at = now()
      AND lower(r.medication_name) = lower(btrim(NEW.medication_name))
    ORDER BY r.id
    LIMIT 1
    FOR UPDATE;

    IF v_stop.id IS NOT NULL THEN
      UPDATE public.medication_change_requests
      SET is_deleted = true, deleted_at = now()
      WHERE id = v_stop.id;

      INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value)
      VALUES (v_actor, 'delete', 'medication_change_requests', v_stop.id, to_jsonb(v_stop));

      SELECT * INTO v_previous
      FROM public.patient_reported_medications m
      WHERE m.id = v_stop.patient_reported_medication_id;

      IF v_previous.id IS NOT NULL
         AND v_previous.review_status = 'reviewed'
         AND v_previous.dosage IS NOT DISTINCT FROM NEW.dosage
         AND v_previous.frequency IS NOT DISTINCT FROM NEW.frequency
         AND v_previous.duration IS NOT DISTINCT FROM NEW.duration
         AND v_previous.instructions IS NOT DISTINCT FROM NEW.instructions
      THEN
        UPDATE public.patient_reported_medications
        SET review_status = 'reviewed'
        WHERE id = NEW.id;
        RETURN NEW;
      END IF;

      PERFORM public.insert_medication_change_request(
        v_actor, NEW.patient_id, NULL, NULL, 'patient', 'modify', NEW.medication_name,
        NEW.dosage, NEW.frequency, NEW.duration, NEW.instructions, NULL, NEW.id, NULL, NULL,
        NULL, true
      );
      RETURN NEW;
    END IF;

    PERFORM public.insert_medication_change_request(
      v_actor, NEW.patient_id, NULL, NULL, 'patient', 'add', NEW.medication_name, NEW.dosage,
      NEW.frequency, NEW.duration, NEW.instructions, NULL, NEW.id, NULL, NULL, NULL, true
    );
    RETURN NEW;
  END IF;

  IF NOT OLD.is_current OR OLD.is_deleted OR (NEW.is_current AND NOT NEW.is_deleted) THEN
    RETURN NEW;
  END IF;

  -- Removed before the doctor decided: withdraw the pending request instead of asking to stop.
  SELECT r.id INTO v_pending_add
  FROM public.medication_change_requests r
  WHERE r.patient_reported_medication_id = NEW.id
    AND r.source = 'patient'
    AND r.change_kind IN ('add', 'modify')
    AND r.status = 'pending'
    AND NOT r.is_deleted
  LIMIT 1;

  IF v_pending_add IS NOT NULL THEN
    UPDATE public.medication_change_requests
    SET is_deleted = true, deleted_at = now()
    WHERE patient_reported_medication_id = NEW.id
      AND source = 'patient'
      AND status = 'pending'
      AND NOT is_deleted;

    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
    VALUES (v_actor, 'delete', 'medication_change_requests', v_pending_add,
            jsonb_build_object('withdrawn_by_patient', true));
    RETURN NEW;
  END IF;

  PERFORM public.insert_medication_change_request(
    v_actor, NEW.patient_id, NULL, NULL, 'patient', 'stop', NEW.medication_name, NEW.dosage,
    NEW.frequency, NEW.duration, NEW.instructions, NULL, NEW.id, NULL, NULL, NULL, true
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_patient_reported_medication_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_patient_reported_medications_queue_insert ON public.patient_reported_medications;
CREATE TRIGGER trg_patient_reported_medications_queue_insert
  AFTER INSERT ON public.patient_reported_medications
  FOR EACH ROW EXECUTE FUNCTION public.queue_patient_reported_medication_change();

DROP TRIGGER IF EXISTS trg_patient_reported_medications_queue_update ON public.patient_reported_medications;
CREATE TRIGGER trg_patient_reported_medications_queue_update
  AFTER UPDATE OF is_current, is_deleted ON public.patient_reported_medications
  FOR EACH ROW EXECUTE FUNCTION public.queue_patient_reported_medication_change();

-- ---------------------------------------------------------------------------
-- Existing medications still waiting for review join the queue (no notifications).
-- ---------------------------------------------------------------------------

INSERT INTO public.medication_change_requests (
  patient_id, source, change_kind, medication_name, dosage, frequency, duration, instructions,
  patient_reported_medication_id, created_by, created_at
)
SELECT
  m.patient_id, 'patient', 'add', left(btrim(m.medication_name), 200), left(m.dosage, 200),
  left(m.frequency, 200), left(m.duration, 200), left(m.instructions, 2000), m.id, m.patient_id,
  m.created_at
FROM public.patient_reported_medications m
WHERE m.review_status = 'pending_review'
  AND m.is_current
  AND NOT m.is_deleted
  AND char_length(btrim(m.medication_name)) > 0
  AND NOT EXISTS (
    SELECT 1
    FROM public.medication_change_requests r
    WHERE r.patient_reported_medication_id = m.id
  );
