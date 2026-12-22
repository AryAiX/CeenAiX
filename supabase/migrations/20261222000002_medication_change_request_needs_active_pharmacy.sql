-- QA-595 (Tooraj's review of #156, 22 Dec): staff of a suspended or archived pharmacy could still
-- send a medication change request to the doctor.
--
-- Before: QA-583 (20261217000007) made the access helpers (is_current_user_ops_org and the lab /
-- clinic helpers) refuse members of a suspended or archived organisation. But
-- submit_medication_change_request checks pharmacy membership itself (20261202000001): it looked
-- at the membership and its end date, not at the organisation's status. So a member of a
-- suspended pharmacy could still propose a change on a prescription assigned to that pharmacy,
-- and the prescribing doctor was notified.
--
-- Now: the pharmacy check also needs the pharmacy organisation to be active (not 'suspended' or
-- 'archived'), the same rule as is_current_user_ops_org. Nothing else changes: same arguments,
-- same messages, patient and AI Scribe requests unchanged, rights unchanged. Pending requests
-- already sent stay as they are (the doctor still decides them).
--
-- CREATE OR REPLACE only: safe to run twice, no DROP.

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
             AND COALESCE(org.status, 'active') NOT IN ('suspended', 'archived')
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
