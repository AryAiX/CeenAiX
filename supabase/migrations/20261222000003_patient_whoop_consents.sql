-- QA-597 (B-M09): record each WHOOP consent (Parnia, 22 Dec 2026).
--
-- Parnia asked that we keep, for every consent, the time, the language and the version of the
-- text the patient agreed to. The `whoop` Edge Function now calls whoop_begin_connect_with_consent
-- when the patient ticks "I agree" and presses Continue: it stores the consent and the one-time
-- WHOOP state in the same transaction, so there is no WHOOP sign-in without a consent record.
--
--  * patient_whoop_consents: one row per consent. No WHOOP data, only who / when / language /
--    text version. Rows stay after a disconnect (they show what the patient agreed to and when)
--    and are removed with the patient's account (ON DELETE CASCADE). Browsers have no access
--    (RLS on, no policies, no grants); only the Edge Function (service_role) writes them.
--  * The QA-597 Edge Function calls only the new function to start a connection (tested in
--    src/lib/whoop-edge-function.test.ts). Run this migration before deploying that function.
--
-- Safe to run twice: IF NOT EXISTS, CREATE OR REPLACE, GRANT / REVOKE. No DROP.

CREATE TABLE IF NOT EXISTS public.patient_whoop_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 64),
  language text NOT NULL CHECK (language IN ('en', 'ar')),
  consented_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.patient_whoop_consents IS
  'QA-597: each WHOOP consent (time, language, consent text version). No WHOOP data. Service role only.';

CREATE INDEX IF NOT EXISTS idx_patient_whoop_consents_patient
  ON public.patient_whoop_consents (patient_id, consented_at DESC);

ALTER TABLE public.patient_whoop_consents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.patient_whoop_consents FROM PUBLIC;
REVOKE ALL ON TABLE public.patient_whoop_consents FROM anon;
REVOKE ALL ON TABLE public.patient_whoop_consents FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.patient_whoop_consents TO service_role;

-- Store the consent and start the WHOOP sign-in (state + return path) in one transaction.
-- whoop_begin_connect checks the feature flag (P0001) and that the caller is an active patient
-- (42501); if it refuses, the consent row is rolled back with it.
CREATE OR REPLACE FUNCTION public.whoop_begin_connect_with_consent(
  p_patient_id uuid,
  p_state text,
  p_return_path text,
  p_consent_version text,
  p_consent_language text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_consent_version IS NULL OR char_length(btrim(p_consent_version)) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'Consent version is required.' USING ERRCODE = '22023';
  END IF;
  IF p_consent_language IS NULL OR p_consent_language NOT IN ('en', 'ar') THEN
    RAISE EXCEPTION 'Consent language must be en or ar.' USING ERRCODE = '22023';
  END IF;

  PERFORM public.whoop_begin_connect(p_patient_id, p_state, p_return_path);

  INSERT INTO public.patient_whoop_consents (patient_id, consent_version, language)
  VALUES (p_patient_id, btrim(p_consent_version), p_consent_language);
END;
$$;

REVOKE ALL ON FUNCTION public.whoop_begin_connect_with_consent(uuid, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.whoop_begin_connect_with_consent(uuid, text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.whoop_begin_connect_with_consent(uuid, text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.whoop_begin_connect_with_consent(uuid, text, text, text, text) TO service_role;
