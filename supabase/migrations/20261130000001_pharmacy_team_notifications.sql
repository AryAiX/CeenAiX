-- QA-314: notifications for the pharmacy team.
--
-- The pharmacy portal had no notifications at all: nothing in the database wrote a notification
-- for pharmacy staff. This adds them for every active member of the pharmacy
-- (organization_members, started and not ended), in their own inbox (public.notifications):
--   1. "New prescription"  — a prescription arrives in the pharmacy's queue (one per prescription,
--      not one per medicine);
--   2. "Medicine cancelled" — a medicine that was still waiting is cancelled;
--   3. "Prescription picked up" — every medicine of a prescription has been picked up;
--   4. "Claim paid" / "Claim denied" — an insurance claim changes to paid or denied.
-- The texts are short; the portal shows the title in the page language (the body holds the
-- patient and the medicine, which the pharmacy already sees in Dispensing).
-- Only the database writes them (the functions run as their owner; app users cannot call them).
-- Safe to run more than once. No DROP.

CREATE OR REPLACE FUNCTION public.notify_pharmacy_members(
  p_organization_id uuid,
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
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT DISTINCT om.user_id, p_type, left(p_title, 200), left(p_body, 2000), p_action_url
    FROM public.organization_members om
    JOIN public.organizations o ON o.id = om.organization_id
   WHERE om.organization_id = p_organization_id
     AND o.kind = 'pharmacy'
     AND (om.starts_at IS NULL OR om.starts_at <= now())
     AND (om.ends_at IS NULL OR om.ends_at > now());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_pharmacy_members(uuid, public.notification_type, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.notify_pharmacy_members(uuid, public.notification_type, text, text, text) FROM anon, authenticated;

-- 1. New prescription: when the first medicine of a prescription arrives in the queue.
CREATE OR REPLACE FUNCTION public.fn_notify_pharmacy_new_prescription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_meds text;
  v_more integer;
BEGIN
  IF NEW.prescription_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.pharmacy_dispensing_tasks t
     WHERE t.prescription_id = NEW.prescription_id AND t.id <> NEW.id
  ) THEN
    RETURN NEW;  -- already notified for this prescription
  END IF;

  -- The other medicines of the prescription are added right after this one: name the first and
  -- count the rest from the prescription itself.
  SELECT count(*) - 1 INTO v_more FROM public.prescription_items i WHERE i.prescription_id = NEW.prescription_id;
  v_meds := NEW.medication_name || CASE WHEN coalesce(v_more, 0) > 0 THEN ' + ' || v_more ELSE '' END;
  PERFORM public.notify_pharmacy_members(
    NEW.organization_id,
    'medication',
    'New prescription',
    NEW.patient_name || ' · ' || v_meds,
    '/pharmacy/dispensing'
  );
  RETURN NEW;
END;
$$;

-- 2 and 3. A medicine cancelled; a prescription picked up.
CREATE OR REPLACE FUNCTION public.fn_notify_pharmacy_task_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_meds text;
BEGIN
  IF NEW.workflow_status IS NOT DISTINCT FROM OLD.workflow_status THEN
    RETURN NEW;
  END IF;

  IF NEW.workflow_status = 'cancelled' AND OLD.workflow_status IN ('new', 'in_progress', 'on_hold') THEN
    PERFORM public.notify_pharmacy_members(
      NEW.organization_id,
      'alert',
      'Medicine cancelled',
      NEW.patient_name || ' · ' || NEW.medication_name,
      '/pharmacy/dispensing'
    );
  ELSIF NEW.workflow_status = 'picked_up' THEN
    -- Once per prescription: when nothing of it is left to pick up.
    IF NEW.prescription_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.pharmacy_dispensing_tasks t
       WHERE t.prescription_id = NEW.prescription_id
         AND t.workflow_status NOT IN ('picked_up', 'cancelled')
    ) THEN
      RETURN NEW;
    END IF;
    SELECT string_agg(DISTINCT t.medication_name, ', ' ORDER BY t.medication_name)
      INTO v_meds
      FROM public.pharmacy_dispensing_tasks t
     WHERE t.workflow_status = 'picked_up'
       AND (t.prescription_id = NEW.prescription_id OR (NEW.prescription_id IS NULL AND t.id = NEW.id));
    PERFORM public.notify_pharmacy_members(
      NEW.organization_id,
      'medication',
      'Prescription picked up',
      NEW.patient_name || ' · ' || coalesce(v_meds, NEW.medication_name),
      '/pharmacy/dispensing'
    );
  END IF;
  RETURN NEW;
END;
$$;

-- 4. Claim paid or denied.
CREATE OR REPLACE FUNCTION public.fn_notify_pharmacy_claim_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('paid', 'denied') THEN
    RETURN NEW;
  END IF;
  PERFORM public.notify_pharmacy_members(
    NEW.organization_id,
    'system',
    CASE NEW.status WHEN 'paid' THEN 'Claim paid' ELSE 'Claim denied' END,
    NEW.external_ref || ' · ' || NEW.payer_name || ' · AED ' || to_char(NEW.amount_aed, 'FM999999990.00'),
    '/pharmacy/revenue'
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_pharmacy_new_prescription() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_pharmacy_task_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_pharmacy_claim_status() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_pharmacy_new_prescription'
                 AND tgrelid = 'public.pharmacy_dispensing_tasks'::regclass) THEN
    CREATE TRIGGER trg_notify_pharmacy_new_prescription
      AFTER INSERT ON public.pharmacy_dispensing_tasks
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_pharmacy_new_prescription();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_pharmacy_task_status'
                 AND tgrelid = 'public.pharmacy_dispensing_tasks'::regclass) THEN
    CREATE TRIGGER trg_notify_pharmacy_task_status
      AFTER UPDATE OF workflow_status ON public.pharmacy_dispensing_tasks
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_pharmacy_task_status();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_pharmacy_claim_status'
                 AND tgrelid = 'public.pharmacy_claims'::regclass) THEN
    CREATE TRIGGER trg_notify_pharmacy_claim_status
      AFTER UPDATE OF status ON public.pharmacy_claims
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_pharmacy_claim_status();
  END IF;
END;
$$;
