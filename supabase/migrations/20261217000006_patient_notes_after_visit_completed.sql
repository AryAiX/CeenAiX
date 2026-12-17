-- QA-582 (backlog A-024, decided by Parnia 17 Dec): a patient could read a consultation
-- note while the doctor was still writing it.
--
-- Before: rule patients_read_notes let a patient read every note of their own
-- appointments. Notes have no "finished" state and the doctor's page saves them while
-- writing, so a draft was readable during the consultation (and on a cancelled visit).
-- The patient visit page already waits for the completed visit (QA-542), the rule did not.
--
-- Now: the patient reads a note only once its appointment is completed. The doctor's own
-- rule (doctors_own_notes) is unchanged.
--
-- ALTER POLICY only: safe to run twice, no DROP.

ALTER POLICY "patients_read_notes"
  ON public.consultation_notes
  USING (
    NOT is_deleted
    AND EXISTS (
      SELECT 1
      FROM public.appointments
      WHERE appointments.id = consultation_notes.appointment_id
        AND appointments.patient_id = auth.uid()
        AND appointments.status = 'completed'
    )
  );
