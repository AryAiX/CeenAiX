-- QA-573 (backlog A-034): a doctor could link a prescription or lab order to an
-- appointment that is not theirs, or that belongs to another patient.
--
-- Before: 20261124000003 made writes need a care relationship (a non-deleted
-- appointment between this doctor and the patient), but appointment_id itself was
-- not checked. A prescription could point at another doctor's visit or another
-- patient's visit (no new access, but a wrong link that other pages follow).
--
-- Now: the same write rules also need appointment_id to be empty or to be an
-- appointment of this doctor with this patient. The care-relationship check and
-- reads are unchanged. The linked appointment may be deleted later: that does not
-- block the doctor from editing the order (the care-relationship check still applies).
--
-- ALTER POLICY only (rule names kept): safe to run twice, no DROP, no data changed.

ALTER POLICY "doctors_own_prescriptions" ON public.prescriptions
  WITH CHECK (
    auth.uid() = doctor_id
    AND NOT is_deleted
    AND EXISTS (
      SELECT 1
      FROM public.appointments
      WHERE appointments.doctor_id = auth.uid()
        AND appointments.patient_id = prescriptions.patient_id
        AND NOT appointments.is_deleted
    )
    AND (
      prescriptions.appointment_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.appointments linked
        WHERE linked.id = prescriptions.appointment_id
          AND linked.doctor_id = auth.uid()
          AND linked.patient_id = prescriptions.patient_id
      )
    )
  );

ALTER POLICY "doctors_own_lab_orders" ON public.lab_orders
  WITH CHECK (
    auth.uid() = doctor_id
    AND NOT is_deleted
    AND EXISTS (
      SELECT 1
      FROM public.appointments
      WHERE appointments.doctor_id = auth.uid()
        AND appointments.patient_id = lab_orders.patient_id
        AND NOT appointments.is_deleted
    )
    AND (
      lab_orders.appointment_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.appointments linked
        WHERE linked.id = lab_orders.appointment_id
          AND linked.doctor_id = auth.uid()
          AND linked.patient_id = lab_orders.patient_id
      )
    )
  );
