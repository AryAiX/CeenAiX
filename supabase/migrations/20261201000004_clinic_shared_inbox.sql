-- QA-221 (product decision, Slack #aryaix_ceenaix 2026-11-30): shared clinic inbox (CHECKLIST CLN-06).
--
--   * A conversation between a clinic and someone outside it (patient, doctor, pharmacy) belongs to
--     the clinic: conversations.facility_id + counterparty_user_id (the outside person). Every
--     active clinic portal member can read and answer it; staff who leave the clinic lose access at
--     once, and the thread stays with the clinic. The counterparty keeps access as before.
--   * assigned_staff_id / assigned_at: who on the clinic side handles the thread. Members assign
--     themselves; clinic admins and managers assign anyone in the clinic (clinic_assign_conversation).
--   * Read receipts are per side: staff opening the thread mark the counterparty's messages read,
--     never a colleague's message to the patient.
--   * get_or_create_direct_conversation opens (or creates) the clinic thread whenever one side is a
--     clinic member and the other is not a member of that clinic (the most recently used thread
--     when there are several). Existing two-person threads with a clinic member (current or former)
--     are moved to the clinic.
--   * Clients cannot set or change facility_id, counterparty_user_id or the assignment directly,
--     and can no longer delete conversations (the old policy allowed it for any participant).
--
-- No data is deleted. Safe to run more than once.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS facility_id uuid REFERENCES public.facilities(id),
  ADD COLUMN IF NOT EXISTS counterparty_user_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS assigned_staff_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_clinic_thread_chk') THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_clinic_thread_chk
      CHECK ((facility_id IS NULL) = (counterparty_user_id IS NULL)
             AND (assigned_staff_id IS NULL OR facility_id IS NOT NULL));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conversations_facility ON public.conversations(facility_id) WHERE facility_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_clinic_counterparty
  ON public.conversations(facility_id, counterparty_user_id) WHERE facility_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 1. Access
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_active_clinic_member_of(p_facility_id uuid, p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p_facility_id IS NOT NULL AND p_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    WHERE cpm.facility_id = p_facility_id AND cpm.user_id = p_user_id AND cpm.is_active
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_clinic_member_of(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_clinic_member_of(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_active_clinic_member_of(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_conversation_row(
  p_created_by uuid,
  p_participant_ids jsonb,
  p_facility_id uuid,
  p_counterparty_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN false
    WHEN p_facility_id IS NULL THEN p_created_by = auth.uid() OR coalesce(p_participant_ids ? auth.uid()::text, false)
    ELSE p_counterparty_user_id = auth.uid() OR public.is_active_clinic_member_of(p_facility_id)
  END;
$$;

REVOKE ALL ON FUNCTION public.can_access_conversation_row(uuid, jsonb, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_conversation_row(uuid, jsonb, uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation_row(uuid, jsonb, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce((
    SELECT public.can_access_conversation_row(c.created_by, c.participant_ids, c.facility_id, c.counterparty_user_id)
    FROM public.conversations c
    WHERE c.id = p_conversation_id
  ), false);
$$;

REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(uuid) TO authenticated;

-- Read and update only: conversations are clinical records and are never deleted by clients
-- (inserts already go through get_or_create_direct_conversation, QA-073).
DROP POLICY IF EXISTS participants_access_conversations ON public.conversations;
DROP POLICY IF EXISTS participants_read_conversations ON public.conversations;
CREATE POLICY participants_read_conversations ON public.conversations
  FOR SELECT TO authenticated
  USING (public.can_access_conversation_row(created_by, participant_ids, facility_id, counterparty_user_id));

DROP POLICY IF EXISTS participants_update_conversations ON public.conversations;
CREATE POLICY participants_update_conversations ON public.conversations
  FOR UPDATE TO authenticated
  USING (public.can_access_conversation_row(created_by, participant_ids, facility_id, counterparty_user_id))
  WITH CHECK (public.can_access_conversation_row(created_by, participant_ids, facility_id, counterparty_user_id));

DROP POLICY IF EXISTS participants_read_messages ON public.messages;
CREATE POLICY participants_read_messages ON public.messages
  FOR SELECT TO authenticated
  USING (public.can_access_conversation(conversation_id));

DROP POLICY IF EXISTS participants_send_messages ON public.messages;
CREATE POLICY participants_send_messages ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = sender_id AND public.can_access_conversation(conversation_id));

DROP POLICY IF EXISTS senders_soft_delete_own_messages ON public.messages;
CREATE POLICY senders_soft_delete_own_messages ON public.messages
  FOR UPDATE TO authenticated
  USING (sender_id = auth.uid() AND public.can_access_conversation(conversation_id))
  WITH CHECK (sender_id = auth.uid() AND public.can_access_conversation(conversation_id));

-- ---------------------------------------------------------------------------
-- 2. Clinic fields are server-owned
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.conversations_guard_clinic_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- current_user is 'authenticated' only for direct client writes (SECURITY DEFINER functions run
  -- as their owner), so this must stay SECURITY INVOKER.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.facility_id := NULL;
    NEW.counterparty_user_id := NULL;
    NEW.assigned_staff_id := NULL;
    NEW.assigned_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.facility_id IS DISTINCT FROM OLD.facility_id
     OR NEW.counterparty_user_id IS DISTINCT FROM OLD.counterparty_user_id
     OR NEW.assigned_staff_id IS DISTINCT FROM OLD.assigned_staff_id
     OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at THEN
    RAISE EXCEPTION 'Conversation ownership cannot be changed.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_conversations_guard_clinic_fields ON public.conversations;
CREATE TRIGGER trg_conversations_guard_clinic_fields
  BEFORE INSERT OR UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.conversations_guard_clinic_fields();

-- ---------------------------------------------------------------------------
-- 3. Messaging functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_conversation_messages_read(p_conversation_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_user_id uuid := auth.uid();
  v_conversation public.conversations%ROWTYPE;
  v_updated_count integer := 0;
BEGIN
  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.';
  END IF;

  SELECT * INTO v_conversation FROM public.conversations WHERE id = p_conversation_id;
  IF NOT FOUND OR NOT public.can_access_conversation(p_conversation_id) THEN
    RAISE EXCEPTION 'Conversation not found.';
  END IF;

  IF v_conversation.facility_id IS NOT NULL AND v_conversation.counterparty_user_id <> v_current_user_id THEN
    UPDATE public.messages
    SET read_at = now()
    WHERE conversation_id = p_conversation_id
      AND sender_id = v_conversation.counterparty_user_id
      AND read_at IS NULL;
  ELSE
    UPDATE public.messages
    SET read_at = now()
    WHERE conversation_id = p_conversation_id
      AND sender_id <> v_current_user_id
      AND read_at IS NULL;
  END IF;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_conversation_counterparty_profiles(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, full_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT up.user_id, up.full_name
  FROM public.user_profiles up
  WHERE auth.uid() IS NOT NULL
    AND p_user_ids IS NOT NULL
    AND cardinality(p_user_ids) BETWEEN 1 AND 100
    AND up.user_id = ANY(p_user_ids)
    AND up.user_id <> auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE public.can_access_conversation_row(c.created_by, c.participant_ids, c.facility_id, c.counterparty_user_id)
        AND (
          c.created_by = up.user_id
          OR c.participant_ids ? up.user_id::text
          OR c.counterparty_user_id = up.user_id
          OR c.assigned_staff_id = up.user_id
        )
    )
  ORDER BY up.full_name, up.user_id;
$$;

-- The clinic a user acts for in messaging: their most recent active membership.
CREATE OR REPLACE FUNCTION public.messaging_clinic_facility_id(p_user_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT cpm.facility_id
  FROM public.clinic_portal_members cpm
  WHERE cpm.user_id = p_user_id AND cpm.is_active
  ORDER BY cpm.updated_at DESC, cpm.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.messaging_clinic_facility_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.messaging_clinic_facility_id(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.messaging_clinic_facility_id(uuid) FROM authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(p_other_user_id uuid, p_subject text DEFAULT NULL::text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_user_id uuid := auth.uid();
  v_conversation_id uuid;
  v_my_facility uuid;
  v_other_facility uuid;
  v_facility uuid;
  v_counterparty uuid;
BEGIN
  IF v_current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.';
  END IF;

  IF p_other_user_id IS NULL OR p_other_user_id = v_current_user_id THEN
    RAISE EXCEPTION 'A different participant is required.';
  END IF;

  v_my_facility := public.messaging_clinic_facility_id(v_current_user_id);
  v_other_facility := public.messaging_clinic_facility_id(p_other_user_id);

  IF v_my_facility IS NOT NULL AND NOT public.is_active_clinic_member_of(v_my_facility, p_other_user_id) THEN
    v_facility := v_my_facility;
    v_counterparty := p_other_user_id;
  ELSIF v_other_facility IS NOT NULL AND NOT public.is_active_clinic_member_of(v_other_facility, v_current_user_id) THEN
    v_facility := v_other_facility;
    v_counterparty := v_current_user_id;
  END IF;

  IF v_facility IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('clinic-thread:' || v_facility::text || ':' || v_counterparty::text, 0));
    SELECT id INTO v_conversation_id
    FROM public.conversations
    WHERE facility_id = v_facility AND counterparty_user_id = v_counterparty
    ORDER BY last_message_at DESC NULLS LAST, created_at DESC
    LIMIT 1;
  ELSE
    -- An existing conversation between the two still opens, so older threads keep working.
    SELECT id INTO v_conversation_id
    FROM public.conversations
    WHERE facility_id IS NULL
      AND jsonb_array_length(participant_ids) = 2
      AND participant_ids @> jsonb_build_array(v_current_user_id::text, p_other_user_id::text)
    ORDER BY last_message_at DESC NULLS LAST, created_at DESC
    LIMIT 1;
  END IF;

  IF v_conversation_id IS NOT NULL THEN
    RETURN v_conversation_id;
  END IF;

  IF NOT public.can_start_direct_conversation(v_current_user_id, p_other_user_id) THEN
    RAISE EXCEPTION 'You can only start a conversation with your care team.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.conversations (created_by, participant_ids, subject, last_message_at, facility_id, counterparty_user_id)
  VALUES (
    v_current_user_id,
    jsonb_build_array(v_current_user_id::text, p_other_user_id::text),
    COALESCE(NULLIF(btrim(p_subject), ''), 'Care conversation'),
    NULL,
    v_facility,
    v_counterparty
  )
  RETURNING id INTO v_conversation_id;

  RETURN v_conversation_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Clinic inbox: details, staff list, assignment
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_conversation_clinic_details(p_conversation_ids uuid[])
RETURNS TABLE(conversation_id uuid, facility_id uuid, facility_name text, assigned_staff_id uuid, assigned_staff_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.id, c.facility_id, f.name, c.assigned_staff_id, sp.full_name
  FROM public.conversations c
  JOIN public.facilities f ON f.id = c.facility_id
  LEFT JOIN public.user_profiles sp ON sp.user_id = c.assigned_staff_id
  WHERE p_conversation_ids IS NOT NULL
    AND cardinality(p_conversation_ids) <= 500
    AND c.id = ANY(p_conversation_ids)
    AND c.facility_id IS NOT NULL
    AND public.can_access_conversation_row(c.created_by, c.participant_ids, c.facility_id, c.counterparty_user_id);
$$;

REVOKE ALL ON FUNCTION public.get_conversation_clinic_details(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_conversation_clinic_details(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_conversation_clinic_details(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.clinic_inbox_staff()
RETURNS TABLE(user_id uuid, full_name text, portal_role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT cpm.user_id, up.full_name, cpm.portal_role
  FROM public.clinic_portal_members cpm
  LEFT JOIN public.user_profiles up ON up.user_id = cpm.user_id
  WHERE cpm.is_active
    AND cpm.facility_id = public.messaging_clinic_facility_id(auth.uid())
  ORDER BY up.full_name NULLS LAST, cpm.user_id;
$$;

REVOKE ALL ON FUNCTION public.clinic_inbox_staff() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_inbox_staff() FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_inbox_staff() TO authenticated;

CREATE OR REPLACE FUNCTION public.clinic_assign_conversation(p_conversation_id uuid, p_staff_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_conversation public.conversations%ROWTYPE;
  v_role text;
BEGIN
  SELECT * INTO v_conversation FROM public.conversations WHERE id = p_conversation_id FOR UPDATE;
  IF NOT FOUND OR v_conversation.facility_id IS NULL THEN
    RAISE EXCEPTION 'Clinic conversation not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT cpm.portal_role INTO v_role
  FROM public.clinic_portal_members cpm
  WHERE cpm.facility_id = v_conversation.facility_id AND cpm.user_id = v_caller AND cpm.is_active
  LIMIT 1;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Only staff of this clinic can assign its conversations.' USING ERRCODE = '42501';
  END IF;

  IF p_staff_user_id IS DISTINCT FROM v_caller
     AND v_role NOT IN ('clinic_admin', 'clinic_manager')
     AND NOT (p_staff_user_id IS NULL AND v_conversation.assigned_staff_id = v_caller) THEN
    RAISE EXCEPTION 'Only clinic admins and managers can assign conversations to others.' USING ERRCODE = '42501';
  END IF;

  IF p_staff_user_id IS NOT NULL AND NOT public.is_active_clinic_member_of(v_conversation.facility_id, p_staff_user_id) THEN
    RAISE EXCEPTION 'That person is not active staff of this clinic.' USING ERRCODE = '22023';
  END IF;

  IF p_staff_user_id IS NOT DISTINCT FROM v_conversation.assigned_staff_id THEN
    RETURN;
  END IF;

  UPDATE public.conversations
  SET assigned_staff_id = p_staff_user_id,
      assigned_at = CASE WHEN p_staff_user_id IS NULL THEN NULL ELSE now() END
  WHERE id = p_conversation_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (v_caller, 'update', 'conversations', p_conversation_id,
          jsonb_build_object('assigned_staff_id', v_conversation.assigned_staff_id),
          jsonb_build_object('assigned_staff_id', p_staff_user_id));

  IF p_staff_user_id IS NOT NULL AND p_staff_user_id <> v_caller THEN
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (p_staff_user_id, 'system', 'Conversation assigned to you',
            coalesce(v_conversation.subject, 'A clinic conversation') || ' was assigned to you.',
            '/clinic/messages/' || p_conversation_id::text);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_assign_conversation(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_assign_conversation(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.clinic_assign_conversation(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Move existing clinic threads to the clinic
-- ---------------------------------------------------------------------------

-- Two-person threads where exactly one side is (or was) a clinic portal member and the other is not
-- a member of that clinic. Former staff count too: their threads stay with the clinic.
WITH staff_side AS (
  SELECT
    c.id,
    p.user_id AS staff_id,
    (SELECT cpm.facility_id
       FROM public.clinic_portal_members cpm
       WHERE cpm.user_id = p.user_id
       ORDER BY cpm.is_active DESC, cpm.updated_at DESC
       LIMIT 1) AS facility_id,
    (SELECT o.value::uuid
       FROM jsonb_array_elements_text(c.participant_ids) o
       WHERE o.value <> p.user_id::text
       LIMIT 1) AS other_id
  FROM public.conversations c
  CROSS JOIN LATERAL (
    SELECT e.value::uuid AS user_id
    FROM jsonb_array_elements_text(c.participant_ids) e
    WHERE EXISTS (SELECT 1 FROM public.clinic_portal_members m WHERE m.user_id::text = e.value)
  ) p
  WHERE c.facility_id IS NULL
    AND jsonb_array_length(c.participant_ids) = 2
),
candidates AS (
  SELECT s.*
  FROM staff_side s
  WHERE s.facility_id IS NOT NULL
    AND s.other_id IS NOT NULL
    AND (SELECT count(*) FROM staff_side s2 WHERE s2.id = s.id) = 1
    AND NOT EXISTS (
      SELECT 1 FROM public.clinic_portal_members m
      WHERE m.user_id = s.other_id AND m.facility_id = s.facility_id
    )
)
UPDATE public.conversations conv
SET facility_id = c.facility_id,
    counterparty_user_id = c.other_id
FROM candidates c
WHERE conv.id = c.id;
