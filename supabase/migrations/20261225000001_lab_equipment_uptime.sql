-- QA-627 (Q9, B-L05): equipment uptime from logged status changes.
-- Parnia, 24 Dec: "Uptime from logged status changes. No purchase orders."
--
-- * lab_equipment_status_events: one row each time an instrument's status changes (online,
--   warning, maintenance, offline), written by a trigger, whoever makes the change. Lab staff of
--   that lab and the super admin read it; nobody writes to it directly or changes a row.
-- * Logging starts when this runs: each instrument gets one row with its current status.
-- * lab_equipment_uptime(lab, days): per instrument, the share of the tracked time (the last
--   `days` days, or since logging started if that is shorter) spent online or online with a
--   warning. Maintenance and offline count as down.
--
-- New objects only, no DROP of data; safe to run twice.

CREATE TABLE IF NOT EXISTS public.lab_equipment_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES public.lab_portal_equipment(id) ON DELETE CASCADE,
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  old_status text,
  new_status text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT lab_equipment_status_events_status_chk CHECK (
    new_status IN ('online', 'maintenance', 'warning', 'offline')
    AND (old_status IS NULL OR old_status IN ('online', 'maintenance', 'warning', 'offline'))
  )
);

CREATE INDEX IF NOT EXISTS lab_equipment_status_events_equipment_time
  ON public.lab_equipment_status_events (equipment_id, changed_at);
CREATE INDEX IF NOT EXISTS lab_equipment_status_events_lab
  ON public.lab_equipment_status_events (lab_id, changed_at);

ALTER TABLE public.lab_equipment_status_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'lab_equipment_status_events_read_lab'
       AND polrelid = 'public.lab_equipment_status_events'::regclass
  ) THEN
    CREATE POLICY lab_equipment_status_events_read_lab ON public.lab_equipment_status_events
      FOR SELECT TO authenticated
      USING (public.is_current_user_super_admin() OR public.is_current_user_in_lab(lab_id));
  END IF;
END
$$;

REVOKE ALL ON public.lab_equipment_status_events FROM anon, authenticated;
GRANT SELECT ON public.lab_equipment_status_events TO authenticated;

-- The log is a record: rows are never changed or removed by hand (an instrument that is deleted
-- takes its rows with it through the foreign key).
CREATE OR REPLACE FUNCTION public.lab_equipment_status_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Equipment status history can''t be changed.' USING ERRCODE = '42501';
  END IF;
  IF pg_trigger_depth() = 1 THEN
    RAISE EXCEPTION 'Equipment status history can''t be deleted.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_lab_equipment_status_events_immutable ON public.lab_equipment_status_events;
CREATE TRIGGER trg_lab_equipment_status_events_immutable
  BEFORE UPDATE OR DELETE ON public.lab_equipment_status_events
  FOR EACH ROW EXECUTE FUNCTION public.lab_equipment_status_events_immutable();

CREATE OR REPLACE FUNCTION public.fn_log_lab_equipment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.lab_equipment_status_events (equipment_id, lab_id, old_status, new_status, changed_by)
  VALUES (NEW.id, NEW.lab_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, auth.uid());
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_log_lab_equipment_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_log_lab_equipment_status() FROM anon, authenticated;

DROP TRIGGER IF EXISTS trg_log_lab_equipment_status ON public.lab_portal_equipment;
CREATE TRIGGER trg_log_lab_equipment_status
  AFTER INSERT OR UPDATE OF status ON public.lab_portal_equipment
  FOR EACH ROW EXECUTE FUNCTION public.fn_log_lab_equipment_status();

-- Logging starts now: one row per instrument that has none yet, with its current status.
INSERT INTO public.lab_equipment_status_events (equipment_id, lab_id, old_status, new_status)
SELECT e.id, e.lab_id, NULL, e.status
  FROM public.lab_portal_equipment e
 WHERE NOT EXISTS (SELECT 1 FROM public.lab_equipment_status_events s WHERE s.equipment_id = e.id);

CREATE OR REPLACE FUNCTION public.lab_equipment_uptime(p_lab_id uuid, p_days integer DEFAULT 30)
RETURNS TABLE (
  equipment_id uuid,
  uptime_percent numeric,
  tracked_since timestamptz,
  tracked_hours numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF auth.uid() IS NULL OR p_lab_id IS NULL
     OR NOT (public.is_current_user_super_admin() OR public.is_current_user_in_lab(p_lab_id)) THEN
    RAISE EXCEPTION 'Only this lab''s team can see its equipment uptime.' USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'Choose between 1 and 365 days.' USING ERRCODE = '22023';
  END IF;
  v_from := now() - make_interval(days => p_days);

  RETURN QUERY
  WITH segments AS (
    SELECT s.equipment_id,
           s.new_status,
           s.changed_at,
           coalesce(lead(s.changed_at) OVER (PARTITION BY s.equipment_id ORDER BY s.changed_at, s.id), now()) AS ended_at
      FROM public.lab_equipment_status_events s
     WHERE s.lab_id = p_lab_id
  ),
  clipped AS (
    SELECT g.equipment_id,
           g.new_status,
           greatest(g.changed_at, v_from) AS seg_start,
           least(g.ended_at, now()) AS seg_end,
           min(g.changed_at) OVER (PARTITION BY g.equipment_id) AS first_logged
      FROM segments g
  )
  SELECT c.equipment_id,
         CASE
           WHEN sum(extract(epoch FROM greatest(c.seg_end - c.seg_start, interval '0'))) <= 0 THEN NULL
           ELSE round(
             100 * sum(CASE WHEN c.new_status IN ('online', 'warning')
                            THEN extract(epoch FROM greatest(c.seg_end - c.seg_start, interval '0')) ELSE 0 END)
               / sum(extract(epoch FROM greatest(c.seg_end - c.seg_start, interval '0'))),
             1)
         END AS uptime_percent,
         greatest(min(c.first_logged), v_from) AS tracked_since,
         round((sum(extract(epoch FROM greatest(c.seg_end - c.seg_start, interval '0'))) / 3600)::numeric, 1) AS tracked_hours
    FROM clipped c
   JOIN public.lab_portal_equipment e ON e.id = c.equipment_id AND e.lab_id = p_lab_id
   GROUP BY c.equipment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.lab_equipment_uptime(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_equipment_uptime(uuid, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_equipment_uptime(uuid, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
