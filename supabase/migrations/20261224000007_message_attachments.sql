-- QA-622 / B-D02 (part 1): files in messages.
--
-- Parnia's rules: PDF, JPG, PNG or HEIC; at most 10 MB a file and 5 files a message; files cannot
-- be deleted; the real file type is checked on the server, not only the extension; GPS data is
-- removed from photos; a file can be opened only after a malware scan; links last 5 minutes.
--
-- How it works:
--   * The Edge Function "message-attachments" checks each file (real type from its first bytes,
--     size, GPS removed) and is the only thing that can write to the private bucket
--     "message-attachments". Nobody signed in can read, add, change or remove a file there
--     directly: there are no storage rules for this bucket.
--   * message_send_with_attachments() then sends the message with up to 5 of the files the user
--     uploaded to that conversation. Type and size come from the stored file, not from the app.
--   * Every file starts as scan_status 'pending'. Only the service role can change the status (the
--     scanner, added in part 2). message_attachment_open() refuses a file that is not 'clean', so
--     until the scanner runs, files show "waiting for scan" and cannot be opened.
--   * The Edge Function signs a 5-minute link only after message_attachment_open() says yes. Each
--     opening is written to the audit log.
-- Safe to run more than once.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'message-attachments',
  'message-attachments',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/heic']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.message_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id),
  uploaded_by uuid NOT NULL REFERENCES auth.users(id),
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/heic')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  scan_status text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
  scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS message_attachments_message_id_idx ON public.message_attachments (message_id);
CREATE INDEX IF NOT EXISTS message_attachments_conversation_id_idx ON public.message_attachments (conversation_id);

ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.message_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.message_attachments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.message_attachments TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'message_attachments'
                 AND policyname = 'message_attachments_participants_read') THEN
    CREATE POLICY message_attachments_participants_read ON public.message_attachments
      FOR SELECT TO authenticated
      USING (
        public.can_access_conversation(conversation_id)
        AND EXISTS (
          SELECT 1 FROM public.messages m
          WHERE m.id = message_attachments.message_id AND NOT m.is_deleted
        )
      );
  END IF;
END;
$$;

-- At most 5 files a message; files are never deleted; after sending, only the scan result changes.
CREATE OR REPLACE FUNCTION public.message_attachments_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Message files cannot be deleted.' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM public.messages WHERE id = NEW.message_id FOR UPDATE;
    IF (SELECT count(*) FROM public.message_attachments WHERE message_id = NEW.message_id) >= 5 THEN
      RAISE EXCEPTION 'A message can have at most 5 files.' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
     OR NEW.file_name IS DISTINCT FROM OLD.file_name
     OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only the scan result of a message file can change.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_message_attachments_guard ON public.message_attachments;
CREATE TRIGGER trg_message_attachments_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.message_attachments
  FOR EACH ROW EXECUTE FUNCTION public.message_attachments_guard();

-- Called by the Edge Function, as the signed-in user, before it stores a file: the user must be in
-- the conversation, and may hold at most 20 uploaded files that were never sent (last 24 hours).
CREATE OR REPLACE FUNCTION public.message_attachment_upload_check(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_unsent integer;
BEGIN
  IF v_uid IS NULL OR p_conversation_id IS NULL OR NOT public.can_access_conversation(p_conversation_id) THEN
    RAISE EXCEPTION 'You cannot send files in this conversation.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_unsent
  FROM storage.objects o
  WHERE o.bucket_id = 'message-attachments'
    AND o.name LIKE p_conversation_id::text || '/' || v_uid::text || '/%'
    AND o.created_at > now() - interval '24 hours'
    AND NOT EXISTS (SELECT 1 FROM public.message_attachments a WHERE a.storage_path = o.name);

  IF v_unsent >= 20 THEN
    RAISE EXCEPTION 'Too many files uploaded without sending. Send or wait, then try again.' USING ERRCODE = 'PT429';
  END IF;

  RETURN true;
END;
$$;

-- Sends a message with 1 to 5 files that this user uploaded to this conversation.
-- p_files: [{"path": "<conversation id>/<user id>/<file id>.<ext>", "name": "scan.pdf"}, ...]
CREATE OR REPLACE FUNCTION public.message_send_with_attachments(
  p_conversation_id uuid,
  p_body text,
  p_files jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_count integer;
  v_message_id uuid;
  v_sent_at timestamptz := now();
  v_file jsonb;
  v_path text;
  v_name text;
  v_ext text;
  v_mime text;
  v_expected_mime text;
  v_size bigint;
  v_prefix text;
BEGIN
  IF v_uid IS NULL OR p_conversation_id IS NULL OR NOT public.can_access_conversation(p_conversation_id) THEN
    RAISE EXCEPTION 'You cannot send files in this conversation.' USING ERRCODE = '42501';
  END IF;

  IF p_files IS NULL OR jsonb_typeof(p_files) <> 'array' THEN
    RAISE EXCEPTION 'No files to send.' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_files);
  IF v_count < 1 OR v_count > 5 THEN
    RAISE EXCEPTION 'A message can have 1 to 5 files.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'The message is too long.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT f->>'path') FROM jsonb_array_elements(p_files) f) <> v_count THEN
    RAISE EXCEPTION 'The same file was added twice.' USING ERRCODE = '22023';
  END IF;

  v_prefix := p_conversation_id::text || '/' || v_uid::text || '/';

  INSERT INTO public.messages (conversation_id, sender_id, body, sent_at)
  VALUES (p_conversation_id, v_uid, v_body, v_sent_at)
  RETURNING id INTO v_message_id;

  FOR v_file IN SELECT value FROM jsonb_array_elements(p_files)
  LOOP
    v_path := v_file->>'path';
    IF v_path IS NULL
       OR left(v_path, char_length(v_prefix)) <> v_prefix
       OR substr(v_path, char_length(v_prefix) + 1) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|heic)$' THEN
      RAISE EXCEPTION 'This file was not uploaded by you to this conversation.' USING ERRCODE = '42501';
    END IF;

    SELECT o.metadata->>'mimetype', (o.metadata->>'size')::bigint
    INTO v_mime, v_size
    FROM storage.objects o
    WHERE o.bucket_id = 'message-attachments' AND o.name = v_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'This file was not uploaded by you to this conversation.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.message_attachments WHERE storage_path = v_path) THEN
      RAISE EXCEPTION 'This file was already sent.' USING ERRCODE = '22023';
    END IF;

    v_ext := substring(v_path from '\.([a-z]+)$');
    v_expected_mime := (ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/heic'])[
      array_position(ARRAY['pdf', 'jpg', 'png', 'heic'], v_ext)];
    IF v_mime IS DISTINCT FROM v_expected_mime OR v_size IS NULL OR v_size < 1 OR v_size > 10485760 THEN
      RAISE EXCEPTION 'This file type or size is not allowed.' USING ERRCODE = '22023';
    END IF;

    -- Keep only a plain name: no folders, no control characters, and the real extension.
    v_name := regexp_replace(coalesce(v_file->>'name', ''), '^.*[\\/]', '');
    v_name := btrim(regexp_replace(v_name, '[[:cntrl:]]+', ' ', 'g'));
    v_name := regexp_replace(v_name, '\.[A-Za-z0-9]{1,5}$', '');
    v_name := left(nullif(btrim(v_name), ''), 190);
    v_name := coalesce(v_name, 'file') || '.' || v_ext;

    INSERT INTO public.message_attachments (
      message_id, conversation_id, uploaded_by, storage_path, file_name, mime_type, size_bytes
    )
    VALUES (v_message_id, p_conversation_id, v_uid, v_path, v_name, v_mime, v_size::integer);
  END LOOP;

  UPDATE public.conversations SET last_message_at = v_sent_at WHERE id = p_conversation_id;

  RETURN v_message_id;
END;
$$;

-- Called by the Edge Function, as the signed-in user, before it signs a 5-minute link. Only a
-- conversation member can open a file, only after the scan said it is clean. Each opening is audited.
CREATE OR REPLACE FUNCTION public.message_attachment_open(p_attachment_id uuid)
RETURNS TABLE (storage_path text, file_name text, mime_type text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.message_attachments%ROWTYPE;
BEGIN
  SELECT a.* INTO v_row
  FROM public.message_attachments a
  JOIN public.messages m ON m.id = a.message_id
  WHERE a.id = p_attachment_id AND NOT m.is_deleted;

  IF v_uid IS NULL OR NOT FOUND OR NOT public.can_access_conversation(v_row.conversation_id) THEN
    RAISE EXCEPTION 'File not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.scan_status = 'pending' THEN
    RAISE EXCEPTION 'This file is waiting for its virus scan.' USING ERRCODE = 'P0001', HINT = 'scan_pending';
  END IF;
  IF v_row.scan_status <> 'clean' THEN
    RAISE EXCEPTION 'This file was blocked by the virus scan.' USING ERRCODE = 'P0001', HINT = 'scan_blocked';
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (v_uid, 'access', 'message_attachments', v_row.id, jsonb_build_object('event', 'message_attachment_opened'));

  RETURN QUERY SELECT v_row.storage_path, v_row.file_name, v_row.mime_type;
END;
$$;

REVOKE ALL ON FUNCTION public.message_attachment_upload_check(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.message_send_with_attachments(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.message_attachment_open(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.message_attachments_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_attachment_upload_check(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.message_send_with_attachments(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.message_attachment_open(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
