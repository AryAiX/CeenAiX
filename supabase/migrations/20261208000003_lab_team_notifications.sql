-- QA-465: notifications for the lab team.
--
-- Nothing in the database wrote a notification for lab staff (the pharmacy and insurance
-- teams have theirs, QA-314 and the insurance pass). A new order arrived with no alert. This
-- adds them for every active staff member of the lab (lab_staff.is_active), in their own inbox
-- (public.notifications):
--   1. "New lab order"     - an order is assigned to the lab (new, or moved to it);
--   2. "New imaging order" - an imaging study arrives for the lab;
--   3. "Report reviewed"   - the requesting doctor has reviewed a released radiology report.
-- The texts are short (English in the database; the portal shows the title in the page
-- language); the body names the order and the patient, which the lab already sees in its
-- queue. Only the database writes them (the functions run as their owner; app users can't
-- call them).
--
-- New functions and triggers only: safe to run twice, no DROP.

CREATE OR REPLACE FUNCTION public.notify_lab_members(
  p_lab_id uuid,
  p_type public.notification_type,
  p_title text,
  p_body text,
  p_action_url text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_lab_id IS NULL THEN
    RETURN 0;
  END IF;
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT DISTINCT s.user_id, p_type, left(p_title, 200), left(p_body, 2000), p_action_url
    FROM public.lab_staff s
   WHERE s.lab_id = p_lab_id
     AND s.is_active;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_lab_members(uuid, public.notification_type, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.notify_lab_members(uuid, public.notification_type, text, text, text) FROM anon, authenticated;

-- 1. New lab order: assigned to the lab on creation, or later moved to it.
CREATE OR REPLACE FUNCTION public.fn_notify_lab_new_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_patient text;
BEGIN
  IF NEW.assigned_lab_id IS NULL OR NEW.is_deleted THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_lab_id IS NOT DISTINCT FROM OLD.assigned_lab_id THEN
    RETURN NEW;
  END IF;
  SELECT up.full_name INTO v_patient FROM public.user_profiles up WHERE up.user_id = NEW.patient_id;
  PERFORM public.notify_lab_members(
    NEW.assigned_lab_id,
    'lab_result',
    'New lab order',
    concat_ws(' · ', nullif(NEW.lab_order_code, ''), nullif(v_patient, '')),
    '/lab/queue'
  );
  RETURN NEW;
END;
$$;

-- 2. New imaging order.
CREATE OR REPLACE FUNCTION public.fn_notify_lab_new_imaging_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.is_deleted OR NEW.status <> 'ordered' THEN
    RETURN NEW;
  END IF;
  PERFORM public.notify_lab_members(
    NEW.lab_id,
    'lab_result',
    'New imaging order',
    concat_ws(' · ', nullif(NEW.accession, ''), nullif(NEW.study_name, ''), nullif(NEW.patient_name, '')),
    '/lab/imaging/orders'
  );
  RETURN NEW;
END;
$$;

-- 3. The doctor has reviewed a released report.
CREATE OR REPLACE FUNCTION public.fn_notify_lab_report_reviewed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.reviewed_at IS NOT NULL OR NEW.reviewed_at IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public.notify_lab_members(
    NEW.lab_id,
    'system',
    'Report reviewed',
    concat_ws(' · ', nullif(NEW.accession, ''), nullif(NEW.study_name, ''), nullif(NEW.doctor_name, '')),
    '/lab/imaging/reports'
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_lab_new_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_lab_new_imaging_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_lab_report_reviewed() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_lab_new_order'
                 AND tgrelid = 'public.lab_orders'::regclass) THEN
    CREATE TRIGGER trg_notify_lab_new_order
      AFTER INSERT OR UPDATE OF assigned_lab_id ON public.lab_orders
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_lab_new_order();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_lab_new_imaging_order'
                 AND tgrelid = 'public.lab_portal_imaging_studies'::regclass) THEN
    CREATE TRIGGER trg_notify_lab_new_imaging_order
      AFTER INSERT ON public.lab_portal_imaging_studies
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_lab_new_imaging_order();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_lab_report_reviewed'
                 AND tgrelid = 'public.lab_portal_imaging_studies'::regclass) THEN
    CREATE TRIGGER trg_notify_lab_report_reviewed
      AFTER UPDATE OF reviewed_at ON public.lab_portal_imaging_studies
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_lab_report_reviewed();
  END IF;
END;
$$;
