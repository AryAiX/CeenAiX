-- QA-380: notifications for the insurance team.
--
-- The insurance portal had no notifications at all: nothing in the database wrote a notification
-- for insurance staff (the bell only opened the pre-auths list). This adds them for every active
-- member of the insurer (organization_members, started and not ended), in their own inbox
-- (public.notifications):
--   1. "New pre-authorization" — a pre-auth request arrives open (review / overdue);
--   2. "New claim"             — a claim arrives submitted;
--   3. "Claim appealed"        — a claim changes to appealed (it needs a new decision);
--   4. "New fraud alert"       — a fraud alert is raised (not already resolved).
-- The texts are short and in English like the other notifications; the portal shows the known
-- titles in the page language. The body holds the reference and what the insurer already sees in
-- the portal lists. A "pre-auth overdue" notification needs a scheduled job (nothing happens in the
-- database at the moment a pre-auth becomes overdue): not part of this migration.
-- Only the database writes them (the functions run as their owner; app users cannot call them).
-- Safe to run more than once. No DROP.

CREATE OR REPLACE FUNCTION public.notify_insurance_members(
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
     AND o.kind = 'insurance'
     AND (om.starts_at IS NULL OR om.starts_at <= now())
     AND (om.ends_at IS NULL OR om.ends_at > now());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_insurance_members(uuid, public.notification_type, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.notify_insurance_members(uuid, public.notification_type, text, text, text) FROM anon, authenticated;

-- 1. New pre-authorization request.
CREATE OR REPLACE FUNCTION public.fn_notify_insurance_new_pre_authorization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IN ('review', 'overdue') THEN
    PERFORM public.notify_insurance_members(
      NEW.organization_id,
      'system',
      'New pre-authorization',
      NEW.external_ref || ' · ' || NEW.procedure_name || ' · ' || NEW.patient_name
        || CASE WHEN NEW.priority = 'urgent' THEN ' · urgent' ELSE '' END,
      '/insurance/preauth'
    );
  END IF;
  RETURN NEW;
END;
$$;

-- 2. New claim; 3. claim appealed.
CREATE OR REPLACE FUNCTION public.fn_notify_insurance_claim()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_body text := NEW.external_ref || ' · ' || NEW.provider_name || ' · AED ' || public.fn_format_aed_amount(NEW.amount_aed);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'submitted' THEN
      PERFORM public.notify_insurance_members(NEW.organization_id, 'system', 'New claim', v_body, '/insurance/claims');
    END IF;
  ELSIF NEW.status = 'appealed' AND OLD.status IS DISTINCT FROM 'appealed' THEN
    PERFORM public.notify_insurance_members(NEW.organization_id, 'alert', 'Claim appealed', v_body, '/insurance/claims');
  END IF;
  RETURN NEW;
END;
$$;

-- 4. New fraud alert.
CREATE OR REPLACE FUNCTION public.fn_notify_insurance_new_fraud_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status <> 'resolved' THEN
    PERFORM public.notify_insurance_members(
      NEW.organization_id,
      'alert',
      'New fraud alert',
      NEW.external_ref || ' · ' || NEW.subject_name || ' · ' || NEW.severity,
      '/insurance/fraud'
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_insurance_new_pre_authorization() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_insurance_claim() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_insurance_new_fraud_alert() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_insurance_new_pre_authorization'
                 AND tgrelid = 'public.insurance_pre_authorizations'::regclass) THEN
    CREATE TRIGGER trg_notify_insurance_new_pre_authorization
      AFTER INSERT ON public.insurance_pre_authorizations
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_insurance_new_pre_authorization();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_insurance_new_claim'
                 AND tgrelid = 'public.insurance_claims'::regclass) THEN
    CREATE TRIGGER trg_notify_insurance_new_claim
      AFTER INSERT ON public.insurance_claims
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_insurance_claim();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_insurance_claim_appealed'
                 AND tgrelid = 'public.insurance_claims'::regclass) THEN
    CREATE TRIGGER trg_notify_insurance_claim_appealed
      AFTER UPDATE OF status ON public.insurance_claims
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_insurance_claim();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_notify_insurance_new_fraud_alert'
                 AND tgrelid = 'public.insurance_fraud_alerts'::regclass) THEN
    CREATE TRIGGER trg_notify_insurance_new_fraud_alert
      AFTER INSERT ON public.insurance_fraud_alerts
      FOR EACH ROW EXECUTE FUNCTION public.fn_notify_insurance_new_fraud_alert();
  END IF;
END;
$$;
