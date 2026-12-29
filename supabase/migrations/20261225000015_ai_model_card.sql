-- QA-645 (Q7, B-A03): the AI model card on the admin AI Analytics page. Built, NOT published.
--
-- Manager decision (Parnia, 24 Dec 2026): build a plain model card, and don't publish it until Tooraj
-- confirms (1) where Microsoft processes the requests, (2) whether Microsoft approved modified abuse
-- monitoring, and (3) whether any other AI provider is used in production.
--
-- QA-514 removed made-up model, vendor and region claims from this page. So those facts are not
-- written in the app: they are one confirmed row per environment, with who confirmed it and when.
--
-- 1. ai_model_card: closed table with one row. confirmed_at NULL = not published (the default).
-- 2. admin_ai_model_card(): super admins. While it is not published it returns only {"published": false}.
-- 3. ai_model_card_publish(...) and ai_model_card_unpublish(): database owner / service role only, audited.
--
-- One new table and functions; no row of another table changes, safe to run twice, no DROP.

CREATE TABLE IF NOT EXISTS public.ai_model_card (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  model text,
  processing text CHECK (processing IN ('regional', 'data_zone', 'global')),
  abuse_monitoring text CHECK (abuse_monitoring IN ('standard', 'modified')),
  other_provider text CHECK (other_provider IN ('none', 'openai')),
  confirmed_by text,
  confirmed_at timestamptz,
  CONSTRAINT ai_model_card_published_is_complete CHECK (
    confirmed_at IS NULL
    OR (model IS NOT NULL AND processing IS NOT NULL AND abuse_monitoring IS NOT NULL
        AND other_provider IS NOT NULL AND confirmed_by IS NOT NULL)
  )
);
ALTER TABLE public.ai_model_card ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_model_card FROM PUBLIC, anon, authenticated;
INSERT INTO public.ai_model_card (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.ai_model_card IS
  'QA-645 (B-A03): one row of confirmed facts about the AI provider. confirmed_at NULL = the card is not published.';

CREATE OR REPLACE FUNCTION public.admin_ai_model_card()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_card public.ai_model_card;
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super admins can read the AI model card.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_card FROM public.ai_model_card;
  IF v_card.confirmed_at IS NULL THEN
    RETURN jsonb_build_object('published', false);
  END IF;
  RETURN jsonb_build_object(
    'published', true,
    'model', v_card.model,
    'processing', v_card.processing,
    'abuse_monitoring', v_card.abuse_monitoring,
    'other_provider', v_card.other_provider,
    'confirmed_by', v_card.confirmed_by,
    'confirmed_at', v_card.confirmed_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_ai_model_card() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_ai_model_card() FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_ai_model_card() TO authenticated;

COMMENT ON FUNCTION public.admin_ai_model_card() IS
  'QA-645 (B-A03): the confirmed AI model card for super admins, or only published = false.';

CREATE OR REPLACE FUNCTION public.ai_model_card_publish(
  p_model text,
  p_processing text,
  p_abuse_monitoring text,
  p_other_provider text,
  p_confirmed_by text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_model text := NULLIF(btrim(p_model), '');
  v_confirmed_by text := NULLIF(btrim(p_confirmed_by), '');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF v_model IS NULL OR v_confirmed_by IS NULL
     OR length(v_model) > 100 OR length(v_confirmed_by) > 100
     OR (p_processing IN ('regional', 'data_zone', 'global')) IS NOT TRUE
     OR (p_abuse_monitoring IN ('standard', 'modified')) IS NOT TRUE
     OR (p_other_provider IN ('none', 'openai')) IS NOT TRUE THEN
    RAISE EXCEPTION 'Give the model, regional | data_zone | global, standard | modified, none | openai, and who confirmed it.'
      USING ERRCODE = '22023';
  END IF;

  SELECT to_jsonb(c) INTO v_old FROM public.ai_model_card c FOR UPDATE;
  UPDATE public.ai_model_card c
     SET model = v_model, processing = p_processing, abuse_monitoring = p_abuse_monitoring,
         other_provider = p_other_provider, confirmed_by = v_confirmed_by, confirmed_at = now()
   WHERE c.id
  RETURNING to_jsonb(c) INTO v_new;
  INSERT INTO public.audit_logs (user_id, action, table_name, old_value, new_value)
  VALUES (NULL, 'update', 'ai_model_card', v_old, v_new || '{"event": "ai_model_card_published"}');
END;
$$;

REVOKE ALL ON FUNCTION public.ai_model_card_publish(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_model_card_publish(text, text, text, text, text) FROM anon, authenticated;

COMMENT ON FUNCTION public.ai_model_card_publish(text, text, text, text, text) IS
  'QA-645 (B-A03): publishes the AI model card with the facts Tooraj confirmed. Owner / service role only. Audited.';

CREATE OR REPLACE FUNCTION public.ai_model_card_unpublish()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old jsonb;
BEGIN
  SELECT to_jsonb(c) INTO v_old FROM public.ai_model_card c WHERE c.confirmed_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE public.ai_model_card SET confirmed_at = NULL WHERE id;
  INSERT INTO public.audit_logs (user_id, action, table_name, old_value, new_value)
  VALUES (NULL, 'update', 'ai_model_card', v_old, '{"event": "ai_model_card_unpublished"}');
END;
$$;

REVOKE ALL ON FUNCTION public.ai_model_card_unpublish() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_model_card_unpublish() FROM anon, authenticated;

COMMENT ON FUNCTION public.ai_model_card_unpublish() IS
  'QA-645 (B-A03): hides the AI model card again, for example before the model changes. Owner / service role only. Audited.';
