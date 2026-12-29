-- QA-643 (Q7, B-M08): a patient can delete an AI chat.
--
-- Manager decision (Parnia, 24 Dec 2026): hide it at once now. The permanent delete after 30 days is
-- built but stays OFF until legal confirms it (UAE health data is kept for 25 years). Chats shared
-- with a doctor or linked to a visit are never deleted for good, and the app doesn't say "permanently
-- deleted" while this is off. Until now "Clear chat" only started a new chat.
--
-- 1. ai_chat_sessions.hidden_at: when the patient deleted the chat. The two read rules leave out
--    hidden chats, so no screen (or older app version) shows them again.
-- 2. Users can't write to the chat tables directly any more. The app never did (the ai-chat function
--    writes with the service role), but the old rules let a signed-in user change or erase messages.
-- 3. patient_hide_ai_chat(session): the patient's own chat only. What the AI only guessed from it is
--    no longer used, and its open record suggestions are dismissed. What the patient confirmed stays.
--    Audited without any chat text.
-- 4. ai_chat_purge_settings, ai_chat_set_purge(enabled), purge_hidden_ai_chats(): the permanent delete.
--    OFF. Only the database owner / service role can turn it on. The 30 days count from the later of
--    hiding the chat and turning this on. A chat is kept for good when a health fact or a record
--    change came out of it, because the patient's doctors can see those.
--
-- One new column, one new table and functions; no row changes, safe to run twice, no DROP.

ALTER TABLE public.ai_chat_sessions ADD COLUMN IF NOT EXISTS hidden_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_ai_sessions_hidden ON public.ai_chat_sessions (hidden_at) WHERE hidden_at IS NOT NULL;

COMMENT ON COLUMN public.ai_chat_sessions.hidden_at IS
  'QA-643 (B-M08): when the patient deleted this chat. It is hidden from the patient at once; the row is kept.';

ALTER POLICY "users_own_ai_sessions" ON public.ai_chat_sessions
  USING (auth.uid() = user_id AND hidden_at IS NULL);

ALTER POLICY "users_own_ai_messages" ON public.ai_chat_messages
  USING (
    EXISTS (
      SELECT 1 FROM public.ai_chat_sessions
      WHERE ai_chat_sessions.id = ai_chat_messages.session_id
        AND ai_chat_sessions.user_id = auth.uid()
        AND ai_chat_sessions.hidden_at IS NULL
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ai_chat_sessions, public.ai_chat_messages FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.patient_hide_ai_chat(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_hidden_at timestamptz;
BEGIN
  SELECT s.hidden_at INTO v_hidden_at
    FROM public.ai_chat_sessions s
   WHERE s.id = p_session_id AND s.user_id = auth.uid()
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This chat was not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_hidden_at IS NOT NULL THEN
    RETURN true;
  END IF;

  UPDATE public.ai_chat_sessions SET hidden_at = now() WHERE id = p_session_id;

  -- Only guessed by the AI, never confirmed by the patient: no longer used in chats or forms.
  UPDATE public.patient_memory_facts f
     SET usable_in_chat = false, usable_in_forms = false
   WHERE f.patient_id = auth.uid()
     AND f.source_kind = 'ai_chat_message'
     AND f.status = 'suggested'
     AND f.source_record_id IN (SELECT m.id FROM public.ai_chat_messages m WHERE m.session_id = p_session_id);

  UPDATE public.patient_canonical_update_requests r
     SET status = 'dismissed', dismissed_at = now()
   WHERE r.patient_id = auth.uid()
     AND r.source_kind = 'ai_chat_message'
     AND r.status = 'pending'
     AND r.source_record_id IN (SELECT m.id FROM public.ai_chat_messages m WHERE m.session_id = p_session_id);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (auth.uid(), 'update', 'ai_chat_sessions', p_session_id, jsonb_build_object('event', 'ai_chat_hidden'));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.patient_hide_ai_chat(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_hide_ai_chat(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_hide_ai_chat(uuid) TO authenticated;

COMMENT ON FUNCTION public.patient_hide_ai_chat(uuid) IS
  'QA-643 (B-M08): hides the signed-in patient''s own AI chat at once. The chat is kept, not erased. Audited.';

CREATE TABLE IF NOT EXISTS public.ai_chat_purge_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled_at timestamptz
);
ALTER TABLE public.ai_chat_purge_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_chat_purge_settings FROM PUBLIC, anon, authenticated;
INSERT INTO public.ai_chat_purge_settings (id, enabled_at) VALUES (true, NULL) ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.ai_chat_purge_settings IS
  'QA-643 (B-M08): one row. enabled_at NULL = hidden AI chats are never deleted for good (the default, until legal confirms).';

CREATE OR REPLACE FUNCTION public.purge_hidden_ai_chats()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_enabled_at timestamptz;
  v_row record;
  v_count integer := 0;
BEGIN
  SELECT enabled_at INTO v_enabled_at FROM public.ai_chat_purge_settings;
  IF v_enabled_at IS NULL OR v_enabled_at > now() - interval '30 days' THEN
    RETURN 0;
  END IF;

  FOR v_row IN
    SELECT s.id, s.hidden_at
      FROM public.ai_chat_sessions s
     WHERE s.hidden_at <= now() - interval '30 days'
       AND NOT EXISTS (
         SELECT 1
           FROM public.ai_chat_messages m
          WHERE m.session_id = s.id
            AND (
              EXISTS (SELECT 1 FROM public.patient_memory_facts f
                       WHERE f.source_kind = 'ai_chat_message' AND f.source_record_id = m.id)
              OR EXISTS (SELECT 1 FROM public.patient_canonical_update_requests r
                          WHERE r.source_kind = 'ai_chat_message' AND r.source_record_id = m.id)
            )
       )
     ORDER BY s.hidden_at
     LIMIT 500
       FOR UPDATE SKIP LOCKED
  LOOP
    DELETE FROM public.ai_chat_sessions WHERE id = v_row.id;
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value)
    VALUES (NULL, 'delete', 'ai_chat_sessions', v_row.id,
            jsonb_build_object('event', 'ai_chat_purged', 'hidden_at', v_row.hidden_at));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_hidden_ai_chats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.purge_hidden_ai_chats() FROM anon, authenticated;

COMMENT ON FUNCTION public.purge_hidden_ai_chats() IS
  'QA-643 (B-M08): deletes hidden AI chats for good after 30 days. Does nothing while ai_chat_purge_settings is off (the default).';

CREATE OR REPLACE FUNCTION public.ai_chat_set_purge(p_enabled boolean)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old timestamptz;
  v_new timestamptz;
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Say true or false.' USING ERRCODE = '22023';
  END IF;
  SELECT enabled_at INTO v_old FROM public.ai_chat_purge_settings FOR UPDATE;
  v_new := CASE WHEN p_enabled THEN coalesce(v_old, now()) END;
  IF v_new IS NOT DISTINCT FROM v_old THEN
    RETURN v_new;
  END IF;
  UPDATE public.ai_chat_purge_settings SET enabled_at = v_new;
  INSERT INTO public.audit_logs (user_id, action, table_name, old_value, new_value)
  VALUES (auth.uid(), 'update', 'ai_chat_purge_settings',
          jsonb_build_object('enabled_at', v_old), jsonb_build_object('event', 'ai_chat_purge', 'enabled_at', v_new));

  IF p_enabled THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
      -- 02:30 in Dubai, every night.
      PERFORM cron.schedule('purge-hidden-ai-chats', '30 22 * * *', 'SELECT public.purge_hidden_ai_chats();');
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'pg_cron is not available (%); run public.purge_hidden_ai_chats() every night another way.', SQLERRM;
    END;
  END IF;
  RETURN v_new;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_chat_set_purge(boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_chat_set_purge(boolean) FROM anon, authenticated;

COMMENT ON FUNCTION public.ai_chat_set_purge(boolean) IS
  'QA-643 (B-M08): turns the permanent delete of hidden AI chats on or off. Only after legal confirms. Database owner / service role only.';

NOTIFY pgrst, 'reload schema';
