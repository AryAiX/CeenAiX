-- QA-631 (backlog B-M07; Q2, Parnia 24 Dec 2026): medication reminders are saved.
--
-- The patient's Reminders tab listed a reminder for every dose, marked "Active", but edit, pause and
-- delete were lost on reload and nothing ever rang. Now a reminder exists only when the patient turns
-- it on: one row per dose of a medicine on the patient's own prescription. The CeenAiX phone app reads
-- the times and rings on the phone itself, so it works without internet.
--
-- remind_at is a wall-clock time on the patient's phone. A deleted reminder is a deleted row (it holds
-- no clinical record; the doses taken stay in medication_dose_logs).
--
-- New table only. Same owner rule as medication_dose_logs. Safe to run twice, no DROP.

CREATE TABLE IF NOT EXISTS public.medication_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prescription_item_id uuid NOT NULL REFERENCES public.prescription_items(id) ON DELETE CASCADE,
  dose_number smallint NOT NULL CHECK (dose_number BETWEEN 1 AND 24),
  remind_at time(0) without time zone NOT NULL,
  is_paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT medication_reminders_one_per_dose UNIQUE (patient_id, prescription_item_id, dose_number)
);

CREATE INDEX IF NOT EXISTS idx_medication_reminders_item
  ON public.medication_reminders (prescription_item_id);

ALTER TABLE public.medication_reminders ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'medication_reminders'
      AND policyname = 'patient_own_medication_reminders'
  ) THEN
    CREATE POLICY "patient_own_medication_reminders"
      ON public.medication_reminders
      FOR ALL
      TO authenticated
      USING (patient_id = auth.uid())
      WITH CHECK (
        patient_id = auth.uid()
        AND EXISTS (
          SELECT 1
          FROM public.prescription_items pi
          JOIN public.prescriptions p ON p.id = pi.prescription_id
          WHERE pi.id = medication_reminders.prescription_item_id
            AND p.patient_id = auth.uid()
        )
      );
  END IF;
END $$;

REVOKE ALL ON public.medication_reminders FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.medication_reminders TO authenticated;

CREATE OR REPLACE TRIGGER trg_medication_reminders_updated_at
  BEFORE UPDATE ON public.medication_reminders
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
