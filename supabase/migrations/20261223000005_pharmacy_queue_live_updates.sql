-- QA-602 (backlog B-P04): live updates for the pharmacy prescription queue.
--
-- Pharmacists only saw a new prescription after the page refreshed (every 60 s, QA-258) or a
-- reload. The pages now listen for new rows in public.pharmacy_dispensing_tasks (Supabase
-- Realtime) and show "N new prescriptions - Refresh".
--
-- This adds the table to the supabase_realtime publication. Realtime sends a change only to a
-- subscriber who may read the row under the table's row level security, which is unchanged:
-- staff of that pharmacy (is_current_user_ops_org), the super admin, and the patient of the
-- prescription. The page also asks only for its own pharmacy (organization_id filter).
--
-- Safe to run twice: adds the table only when the publication exists, is not FOR ALL TABLES, and
-- does not have it yet. No DROP.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pharmacy_dispensing_tasks'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pharmacy_dispensing_tasks;
  END IF;
END $$;
