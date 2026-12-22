-- QA-594 (Tooraj's review of #159, 22 Dec): index on the medicine column of medication_dose_logs.
--
-- Before: the table (20261217000010, QA-586) has an index on (patient_id, taken_date) and the
-- unique key (patient_id, prescription_item_id, taken_date, dose_number). Neither starts with
-- prescription_item_id, so finding the doses of one medicine scans the whole table. That happens
-- on every delete of a prescription item (the foreign key is ON DELETE CASCADE) and whenever doses
-- are looked up by medicine.
--
-- Now: an index on prescription_item_id, like the other foreign keys in this schema.
-- CREATE INDEX IF NOT EXISTS: safe to run twice, no DROP. The table is new and small, so the short
-- lock while the index is built is not noticeable.

CREATE INDEX IF NOT EXISTS idx_medication_dose_logs_prescription_item
  ON public.medication_dose_logs (prescription_item_id);
