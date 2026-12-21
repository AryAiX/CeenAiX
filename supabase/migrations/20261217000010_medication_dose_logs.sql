-- QA-586 (backlog A-025, decided by Parnia 17 Dec, high priority: patient safety): marking one
-- dose of a medicine taken more than once a day marked the whole day as taken.
--
-- Before: medication_logs keeps one row per patient, medicine and day (unique key
-- patient_id, prescription_item_id, taken_date), so "morning" and "evening" were the same
-- mark and a missed second dose could not be seen.
--
-- Now: new table medication_dose_logs, one row per dose (dose_number 1, 2, 3 ...), with the
-- same owner rule as medication_logs plus a check that the medicine is on the patient's own
-- prescription. Existing marks are copied in as dose 1. medication_logs is kept as it is
-- (no DROP); the app reads and writes the new table from this release on.
--
-- Safe to run twice: CREATE ... IF NOT EXISTS, the rule is created only if missing, and the
-- copy skips rows that are already there.

CREATE TABLE IF NOT EXISTS public.medication_dose_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prescription_item_id uuid NOT NULL REFERENCES public.prescription_items(id) ON DELETE CASCADE,
  taken_date date NOT NULL,
  dose_number smallint NOT NULL CHECK (dose_number BETWEEN 1 AND 24),
  taken_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medication_dose_logs_one_row_per_dose
    UNIQUE (patient_id, prescription_item_id, taken_date, dose_number)
);

CREATE INDEX IF NOT EXISTS idx_medication_dose_logs_patient_date
  ON public.medication_dose_logs (patient_id, taken_date);

ALTER TABLE public.medication_dose_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'medication_dose_logs'
      AND policyname = 'patient_own_medication_dose_logs'
  ) THEN
    CREATE POLICY "patient_own_medication_dose_logs"
      ON public.medication_dose_logs
      FOR ALL
      TO authenticated
      USING (patient_id = auth.uid())
      WITH CHECK (
        patient_id = auth.uid()
        AND EXISTS (
          SELECT 1
          FROM public.prescription_items pi
          JOIN public.prescriptions p ON p.id = pi.prescription_id
          WHERE pi.id = medication_dose_logs.prescription_item_id
            AND p.patient_id = auth.uid()
        )
      );
  END IF;
END $$;

REVOKE ALL ON public.medication_dose_logs FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.medication_dose_logs TO authenticated;

-- Existing day marks become dose 1 of that day.
INSERT INTO public.medication_dose_logs (patient_id, prescription_item_id, taken_date, dose_number, taken_at, created_at)
SELECT ml.patient_id, ml.prescription_item_id, ml.taken_date, 1, ml.taken_at, ml.created_at
FROM public.medication_logs ml
ON CONFLICT (patient_id, prescription_item_id, taken_date, dose_number) DO NOTHING;
