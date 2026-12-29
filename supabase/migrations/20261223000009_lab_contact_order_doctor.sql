-- QA-606 (backlog B-L02): "Contact doctor" on a lab order, as an in-app message.
--
-- QA-409 removed "Contact Doctor": it opened an email with no recipient and the patient's name in
-- the subject. Now the lab sends an in-app message to the doctor who ordered the test.
--
-- lab_message_order_doctor(p_lab_order_id, p_body) -> conversation id
--   * the caller must be active staff of exactly one active lab (require_current_user_lab_id), and
--     the order must be assigned to that lab (active or rejected: the orders the lab can see);
--   * the recipient is always the order's own doctor (role doctor); the caller can't choose anyone else;
--   * the text is 1 to 2,000 characters (same limit as the Messages page);
--   * reuses the two-person conversation between the lab user and the doctor, or starts one with the
--     subject "Lab order <code>" (no patient name); then adds the message and moves the conversation
--     to the top (last_message_at).
-- Replies use the existing Messages rules (participants only). No DROP. Safe to run twice.

CREATE OR REPLACE FUNCTION public.lab_message_order_doctor(p_lab_order_id uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_lab uuid;
  v_order public.lab_orders%ROWTYPE;
  v_body text := btrim(coalesce(p_body, ''));
  v_conversation_id uuid;
  v_now timestamptz := now();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to send a message.' USING ERRCODE = '42501';
  END IF;

  v_lab := public.require_current_user_lab_id();

  SELECT * INTO v_order FROM public.lab_orders WHERE id = p_lab_order_id;
  IF NOT FOUND OR v_order.assigned_lab_id IS DISTINCT FROM v_lab THEN
    RAISE EXCEPTION 'Order not found for your lab.' USING ERRCODE = '42501';
  END IF;

  IF v_order.doctor_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.user_id = v_order.doctor_id AND up.role::text = 'doctor') THEN
    RAISE EXCEPTION 'This order has no ordering doctor to message.' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.doctor_id = v_user THEN
    RAISE EXCEPTION 'A different participant is required.' USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_body) = 0 THEN
    RAISE EXCEPTION 'Write a message first.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'The message is too long (2,000 characters at most).' USING ERRCODE = '22023';
  END IF;

  SELECT c.id
  INTO v_conversation_id
  FROM public.conversations c
  WHERE c.facility_id IS NULL
    AND jsonb_array_length(c.participant_ids) = 2
    AND c.participant_ids @> jsonb_build_array(v_user::text, v_order.doctor_id::text)
  ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC
  LIMIT 1;

  IF v_conversation_id IS NULL THEN
    INSERT INTO public.conversations (created_by, participant_ids, subject, last_message_at)
    VALUES (
      v_user,
      jsonb_build_array(v_user::text, v_order.doctor_id::text),
      'Lab order ' || coalesce(nullif(btrim(v_order.lab_order_code), ''), left(v_order.id::text, 8)),
      v_now
    )
    RETURNING id INTO v_conversation_id;
  END IF;

  INSERT INTO public.messages (conversation_id, sender_id, body, sent_at)
  VALUES (v_conversation_id, v_user, v_body, v_now);

  UPDATE public.conversations
  SET last_message_at = v_now
  WHERE id = v_conversation_id;

  RETURN v_conversation_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.lab_message_order_doctor(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lab_message_order_doctor(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lab_message_order_doctor(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.lab_message_order_doctor(uuid, text) IS
  'QA-606 (B-L02): lab staff send an in-app message to the doctor who ordered one of their lab''s orders (only that doctor).';

NOTIFY pgrst, 'reload schema';
