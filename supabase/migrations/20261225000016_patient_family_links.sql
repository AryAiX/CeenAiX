-- QA-646 (Q11, B-M02): two adult patients can link their accounts as family.
--
-- Manager decision (Parnia, 24 Dec 2026): both are 18 or older, both agree, either one can remove the
-- link at once, and everything is audited. A family member sees only the date, time and clinic of the
-- other's upcoming visits: never the specialty, the doctor or the reason. No children until guardian
-- verification exists.
--
-- Before: family members were typed into the Profile page and lost when it was closed.
--
-- 1. patient_family_links: one row per request or link. Closed table, used only through the functions.
-- 2. patient_family_overview(): the signed-in patient's links, requests to answer and requests sent.
-- 3. patient_family_request(email, relationship): asks by email. The answer is always the same, so it
--    never tells whether that email has a CeenAiX account. The request is found by the account that
--    has this confirmed email. It ends after 30 days.
-- 4. patient_family_answer(id, accept): only the person who was asked. After "no" the sender still
--    sees "waiting", and can't ask the same person again until the 30 days are over.
-- 5. patient_family_remove(id): either person ends a link at once, or the sender takes a request back.
-- 6. patient_family_appointments(id): upcoming visits of the other person: time and clinic name only,
--    no ids. Both must still be adults with an active patient account. Every look is audited.
--
-- The age comes from the date of birth on the profile, which the patient enters.
-- One new table and functions; no row of another table changes, safe to run twice, no DROP.

CREATE TABLE IF NOT EXISTS public.patient_family_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  member_email text NOT NULL,
  member_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  relationship text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT patient_family_links_relationship_chk CHECK (relationship IN ('spouse', 'parent', 'child', 'sibling', 'other')),
  CONSTRAINT patient_family_links_status_chk CHECK (status IN ('pending', 'active', 'declined', 'cancelled', 'removed')),
  CONSTRAINT patient_family_links_email_chk CHECK (member_email = lower(btrim(member_email))),
  CONSTRAINT patient_family_links_two_people_chk CHECK (member_id IS DISTINCT FROM requester_id),
  CONSTRAINT patient_family_links_member_chk CHECK (status NOT IN ('active', 'removed') OR member_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_family_links_pending
  ON public.patient_family_links (requester_id, member_email) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_family_links_active_pair
  ON public.patient_family_links (LEAST(requester_id, member_id), GREATEST(requester_id, member_id)) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_patient_family_links_requester ON public.patient_family_links (requester_id);
CREATE INDEX IF NOT EXISTS idx_patient_family_links_member ON public.patient_family_links (member_id);
CREATE INDEX IF NOT EXISTS idx_patient_family_links_email ON public.patient_family_links (member_email) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_patient_family_links_ended_by ON public.patient_family_links (ended_by);

ALTER TABLE public.patient_family_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_family_links FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.patient_family_links IS
  'QA-646 (B-M02): family requests and links between two adult patient accounts. relationship = what the member is to the requester. Closed: used only through the patient_family_* functions.';

-- 'ok', or why this account can't use family links. Internal.
CREATE OR REPLACE FUNCTION public.patient_family_check(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN p.role::text <> 'patient' OR p.account_status <> 'active' OR p.is_provisional
           OR p.merged_into_user_id IS NOT NULL THEN 'not_available'
      WHEN p.date_of_birth IS NULL THEN 'no_birth_date'
      WHEN p.date_of_birth > ((now() AT TIME ZONE 'Asia/Dubai')::date - interval '18 years')::date THEN 'under_18'
      ELSE 'ok'
    END
    FROM public.user_profiles p WHERE p.user_id = p_user_id
  ), 'not_available');
$$;

-- The confirmed email of an account, in lower case. Internal.
CREATE OR REPLACE FUNCTION public.patient_family_email(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT lower(btrim(u.email)) FROM auth.users u
   WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL AND btrim(u.email) <> '';
$$;

REVOKE ALL ON FUNCTION public.patient_family_check(uuid), public.patient_family_email(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_family_check(uuid), public.patient_family_email(uuid) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.patient_family_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_email text := public.patient_family_email(auth.uid());
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'can_link', public.patient_family_check(v_me),
    'members', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'name', p.full_name,
        -- As the reader sees the other person: a parent's "child" sees a "parent".
        'relationship', CASE WHEN l.requester_id = v_me THEN l.relationship
                             WHEN l.relationship = 'parent' THEN 'child'
                             WHEN l.relationship = 'child' THEN 'parent'
                             ELSE l.relationship END,
        'since', l.answered_at
      ) ORDER BY l.answered_at, l.id)
      FROM public.patient_family_links l
      JOIN public.user_profiles p
        ON p.user_id = CASE WHEN l.requester_id = v_me THEN l.member_id ELSE l.requester_id END
      WHERE l.status = 'active' AND v_me IN (l.requester_id, l.member_id)
    ), '[]'::jsonb),
    'incoming', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id,
        'name', p.full_name,
        'email', public.patient_family_email(l.requester_id),
        'relationship', CASE l.relationship WHEN 'parent' THEN 'child' WHEN 'child' THEN 'parent' ELSE l.relationship END,
        'expires_at', l.expires_at
      ) ORDER BY l.created_at DESC, l.id)
      FROM public.patient_family_links l
      JOIN public.user_profiles p ON p.user_id = l.requester_id
      WHERE l.status = 'pending' AND l.expires_at > now() AND l.member_email = v_email
        AND l.requester_id <> v_me AND public.patient_family_check(l.requester_id) = 'ok'
    ), '[]'::jsonb),
    'sent', COALESCE((
      -- A declined request still shows as waiting, so the other person is never put on the spot.
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'email', l.member_email, 'relationship', l.relationship, 'expires_at', l.expires_at
      ) ORDER BY l.created_at DESC, l.id)
      FROM public.patient_family_links l
      WHERE l.requester_id = v_me AND l.status IN ('pending', 'declined') AND l.ended_at IS NULL AND l.expires_at > now()
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_family_request(p_email text, p_relationship text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_email text := lower(btrim(p_email));
  v_check text := public.patient_family_check(auth.uid());
  v_old public.patient_family_links;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '42501';
  END IF;
  IF v_check <> 'ok' THEN
    RAISE EXCEPTION '%', v_check USING ERRCODE = 'P0001';
  END IF;
  -- Without a confirmed email, the other person could not see who is really asking.
  IF public.patient_family_email(v_me) IS NULL THEN
    RAISE EXCEPTION 'no_email' USING ERRCODE = 'P0001';
  END IF;
  IF v_email IS NULL OR length(v_email) > 254 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'bad_email' USING ERRCODE = '22023';
  END IF;
  IF (p_relationship IN ('spouse', 'parent', 'child', 'sibling', 'other')) IS NOT TRUE THEN
    RAISE EXCEPTION 'bad_relationship' USING ERRCODE = '22023';
  END IF;
  IF v_email = public.patient_family_email(v_me) THEN
    RAISE EXCEPTION 'own_email' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('patient_family:' || v_me::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.patient_family_links l
     WHERE l.status = 'active' AND v_me IN (l.requester_id, l.member_id)
       AND public.patient_family_email(CASE WHEN l.requester_id = v_me THEN l.member_id ELSE l.requester_id END) = v_email
  ) THEN
    RAISE EXCEPTION 'already_linked' USING ERRCODE = 'P0001';
  END IF;

  -- Still open, or answered "no" less than 30 days after it was sent: the other person is not asked again.
  SELECT * INTO v_old FROM public.patient_family_links l
   WHERE l.requester_id = v_me AND l.member_email = v_email
     AND l.status IN ('pending', 'declined') AND l.expires_at > now()
   ORDER BY l.created_at DESC LIMIT 1
     FOR UPDATE;
  IF FOUND THEN
    UPDATE public.patient_family_links SET relationship = p_relationship, ended_at = NULL WHERE id = v_old.id;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.patient_family_links l
       WHERE l.requester_id = v_me
         AND (l.created_at > now() - interval '1 day' OR (l.status IN ('pending', 'declined') AND l.expires_at > now()))) >= 10 THEN
    RAISE EXCEPTION 'limit_reached' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.patient_family_links SET status = 'cancelled', ended_at = expires_at
   WHERE requester_id = v_me AND member_email = v_email AND status = 'pending';
  INSERT INTO public.patient_family_links (requester_id, member_email, relationship)
  VALUES (v_me, v_email, p_relationship)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (v_me, 'create', 'patient_family_links', v_id,
          jsonb_build_object('event', 'family_requested', 'relationship', p_relationship));

  -- No name here: phones may show it on a locked screen.
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  SELECT u.id, 'system', 'New family request', 'Someone asked to link with you as family. Open your profile to answer.', '/patient/profile#profile-family'
    FROM auth.users u
   WHERE lower(btrim(u.email)) = v_email AND public.patient_family_check(u.id) <> 'not_available'
     AND u.email_confirmed_at IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_family_answer(p_id uuid, p_accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_link public.patient_family_links;
  v_check text;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '42501';
  END IF;
  IF p_accept IS NULL THEN
    RAISE EXCEPTION 'bad_answer' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_link FROM public.patient_family_links l
   WHERE l.id = p_id AND l.status = 'pending' AND l.expires_at > now()
     AND l.requester_id <> v_me AND l.member_email = public.patient_family_email(v_me)
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT p_accept THEN
    UPDATE public.patient_family_links SET status = 'declined', member_id = v_me, answered_at = now() WHERE id = p_id;
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
    VALUES (v_me, 'update', 'patient_family_links', p_id, jsonb_build_object('event', 'family_declined'));
    RETURN;
  END IF;

  v_check := public.patient_family_check(v_me);
  IF v_check <> 'ok' THEN
    RAISE EXCEPTION '%', v_check USING ERRCODE = 'P0001';
  END IF;
  IF public.patient_family_check(v_link.requester_id) <> 'ok' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  BEGIN
    UPDATE public.patient_family_links SET status = 'active', member_id = v_me, answered_at = now() WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'already_linked' USING ERRCODE = 'P0001';
  END;
  -- A request the other way round is not needed any more.
  UPDATE public.patient_family_links SET status = 'cancelled', ended_at = now(), ended_by = v_me
   WHERE requester_id = v_me AND status = 'pending' AND member_email = public.patient_family_email(v_link.requester_id);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (v_me, 'update', 'patient_family_links', p_id,
          jsonb_build_object('event', 'family_accepted', 'requester_id', v_link.requester_id, 'member_id', v_me));
  INSERT INTO public.notifications (user_id, type, title, body, action_url)
  VALUES (v_link.requester_id, 'system', 'Family request accepted', 'Your family request was accepted. Open your profile to see it.', '/patient/profile#profile-family');
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_family_remove(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_link public.patient_family_links;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_link FROM public.patient_family_links l
   WHERE l.id = p_id
     AND ((l.status IN ('active', 'removed') AND v_me IN (l.requester_id, l.member_id))
          OR (l.status IN ('pending', 'declined', 'cancelled') AND l.requester_id = v_me))
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_link.ended_at IS NOT NULL THEN
    RETURN;
  END IF;

  -- A declined request stays declined; it only leaves the sender's list.
  UPDATE public.patient_family_links
     SET status = CASE v_link.status WHEN 'active' THEN 'removed' WHEN 'pending' THEN 'cancelled' ELSE v_link.status END,
         ended_at = now(), ended_by = v_me
   WHERE id = p_id;
  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (v_me, 'update', 'patient_family_links', p_id,
          jsonb_build_object('event', CASE v_link.status WHEN 'active' THEN 'family_removed' ELSE 'family_request_cancelled' END));
END;
$$;

CREATE OR REPLACE FUNCTION public.patient_family_appointments(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_other uuid;
  v_rows jsonb;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '42501';
  END IF;
  SELECT CASE WHEN l.requester_id = v_me THEN l.member_id ELSE l.requester_id END INTO v_other
    FROM public.patient_family_links l
   WHERE l.id = p_id AND l.status = 'active' AND v_me IN (l.requester_id, l.member_id);
  IF v_other IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_family_check(v_me) <> 'ok' OR public.patient_family_check(v_other) <> 'ok' THEN
    RAISE EXCEPTION 'not_available' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('at', v.scheduled_at, 'clinic', v.clinic, 'clinic_ar', v.clinic_ar)
                            ORDER BY v.scheduled_at, v.clinic), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT a.scheduled_at, f.name AS clinic, f.name_ar AS clinic_ar
        FROM public.appointments a
        LEFT JOIN public.facilities f ON f.id = a.facility_id
       WHERE a.patient_id = v_other AND NOT a.is_deleted
         AND a.status IN ('scheduled', 'confirmed') AND a.scheduled_at >= now()
       ORDER BY a.scheduled_at
       LIMIT 50
    ) v;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
  VALUES (v_me, 'access', 'patient_family_links', p_id,
          jsonb_build_object('event', 'family_appointments_viewed', 'patient_id', v_other, 'count', jsonb_array_length(v_rows)));
  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.patient_family_overview(), public.patient_family_request(text, text),
  public.patient_family_answer(uuid, boolean), public.patient_family_remove(uuid),
  public.patient_family_appointments(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.patient_family_overview(), public.patient_family_request(text, text),
  public.patient_family_answer(uuid, boolean), public.patient_family_remove(uuid),
  public.patient_family_appointments(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.patient_family_overview(), public.patient_family_request(text, text),
  public.patient_family_answer(uuid, boolean), public.patient_family_remove(uuid),
  public.patient_family_appointments(uuid) TO authenticated;

COMMENT ON FUNCTION public.patient_family_overview() IS
  'QA-646 (B-M02): the signed-in patient''s family links, requests to answer and requests sent.';
COMMENT ON FUNCTION public.patient_family_request(text, text) IS
  'QA-646 (B-M02): asks an adult to link as family, by email. Never tells whether the email has an account. Audited.';
COMMENT ON FUNCTION public.patient_family_answer(uuid, boolean) IS
  'QA-646 (B-M02): the person who was asked agrees or not. Audited.';
COMMENT ON FUNCTION public.patient_family_remove(uuid) IS
  'QA-646 (B-M02): either person ends the link at once, or the sender takes the request back. Audited.';
COMMENT ON FUNCTION public.patient_family_appointments(uuid) IS
  'QA-646 (B-M02): the other person''s upcoming visits: time and clinic name only. Every look is audited.';
