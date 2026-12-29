-- QA-620 (B-C04): a clinic admin invites managers and receptionists with a single-use link.
--
-- Manager decision (Parnia, 24 Dec 2026): clinic admin and super admin only. Single-use link that
-- expires in 72 hours. A clinic admin can't grant super admin. The last admin can't be removed.
-- Deactivation ends open sessions at once.
--
-- Before: only clinic admin accounts existed (a super admin onboarded each clinic with one admin,
-- QA-193). There was no way to add a manager or a receptionist, and a clinic admin could write
-- clinic_portal_members directly with any user id (no invite, no audit, no last-admin check).
--
-- 1. clinic_staff_invitations: one row per invite. Only a SHA-256 hash of the link's token is kept;
--    the token itself is returned once, to the admin who creates the invite. Invites are written only
--    through the functions below.
-- 2. clinic_create_staff_invitation(email, name, role [, facility]): a clinic admin (own clinic) or a
--    super admin (any clinic). Roles: clinic admin, manager or receptionist; nothing else (so never
--    super admin). A new invite for the same email and clinic cancels the old one (resend). Audited.
-- 3. clinic_staff_invitation_preview(token): the join page shows the clinic, role, email and whether
--    the link is still valid (used, cancelled or expired links say so). Works before sign-in.
-- 4. clinic_accept_staff_invitation(token): the signed-in account must use the invited email. A
--    clinic account joins as is; a new patient account with no health data becomes a clinic account
--    (role and login token updated). Any other account (a patient with data, a doctor, a lab, a
--    pharmacy, an insurer or a super admin), or a member of another clinic, is refused. Single use.
-- 5. clinic_list_staff(), clinic_set_staff_role(member, role), clinic_set_staff_active(member, active):
--    for the clinic admin (or a super admin). Nobody changes or deactivates themselves here.
--    Deactivating ends the person's sessions at once (auth.sessions / refresh tokens), and the
--    database already refuses an inactive member's requests.
-- 6. A trigger keeps at least one active admin per clinic for every change, by anyone.
-- 7. clinic_portal_members can no longer be written directly by a clinic admin (super admin only);
--    clinic admins go through the functions above.
--
-- New table, columns, functions and triggers; one ALTER POLICY. Safe to run twice, no DROP.

-- ---------------------------------------------------------------------------
-- 1. Invitations
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clinic_staff_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text,
  portal_role text NOT NULL,
  token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  invited_by_name text,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinic_staff_invitations_role_chk CHECK (portal_role IN ('clinic_admin', 'clinic_manager', 'clinic_receptionist')),
  CONSTRAINT clinic_staff_invitations_status_chk CHECK (status IN ('pending', 'accepted', 'cancelled')),
  CONSTRAINT clinic_staff_invitations_token_unique UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_clinic_staff_invitations_facility
  ON public.clinic_staff_invitations (facility_id, created_at DESC);

ALTER TABLE public.clinic_staff_invitations ENABLE ROW LEVEL SECURITY;

-- Every column but the token hash can be read by the clinic's admin (or a super admin).
REVOKE ALL ON public.clinic_staff_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, facility_id, email, full_name, portal_role, status, expires_at, invited_by, invited_by_name,
              accepted_by, accepted_at, cancelled_by, cancelled_at, created_at)
  ON public.clinic_staff_invitations TO authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Is the caller a super admin, or an active admin of this (active) clinic?
CREATE OR REPLACE FUNCTION public.clinic_staff_can_manage(p_facility_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p_facility_id IS NOT NULL AND (
    public.is_current_user_super_admin() IS TRUE
    OR (
      public.is_active_clinic_member_of(p_facility_id) IS TRUE
      AND EXISTS (
        SELECT 1 FROM public.clinic_portal_members cpm
        WHERE cpm.facility_id = p_facility_id AND cpm.user_id = auth.uid() AND cpm.is_active
          AND cpm.portal_role = 'clinic_admin'
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.clinic_staff_can_manage(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clinic_staff_can_manage(uuid) TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policy WHERE polname = 'clinic_staff_invitations_admin_read' AND polrelid = 'public.clinic_staff_invitations'::regclass
  ) THEN
    CREATE POLICY clinic_staff_invitations_admin_read ON public.clinic_staff_invitations
      FOR SELECT TO authenticated
      USING (public.clinic_staff_can_manage(facility_id));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.clinic_staff_token_hash(p_token text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

REVOKE ALL ON FUNCTION public.clinic_staff_token_hash(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. At least one active admin per clinic
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_clinic_keep_one_active_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT (OLD.is_active AND OLD.portal_role = 'clinic_admin') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.is_active AND NEW.portal_role = 'clinic_admin' AND NEW.facility_id = OLD.facility_id THEN
    RETURN NEW;
  END IF;
  -- The clinic itself is being deleted (cascade): nothing to keep.
  IF NOT EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = OLD.facility_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    WHERE cpm.facility_id = OLD.facility_id AND cpm.id <> OLD.id AND cpm.is_active AND cpm.portal_role = 'clinic_admin'
  ) THEN
    RAISE EXCEPTION 'A clinic needs at least one active admin. Make someone else admin first.' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_clinic_keep_one_active_admin' AND tgrelid = 'public.clinic_portal_members'::regclass
  ) THEN
    CREATE TRIGGER trg_clinic_keep_one_active_admin
      BEFORE UPDATE OR DELETE ON public.clinic_portal_members
      FOR EACH ROW EXECUTE FUNCTION public.fn_clinic_keep_one_active_admin();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Clinic admins change membership only through the functions below.
-- ---------------------------------------------------------------------------

ALTER POLICY "clinic_portal_members_admin_manage" ON public.clinic_portal_members
  USING (public.is_current_user_super_admin())
  WITH CHECK (public.is_current_user_super_admin());

-- ---------------------------------------------------------------------------
-- The profile role guard lets an accepted invite turn a new patient account into a clinic account.
-- Same as 20260719071500, plus that one exception (set only inside clinic_accept_staff_invitation).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prevent_user_profile_privilege_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Changing profile ownership is not allowed.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    -- QA-620: accepting a clinic staff invite (patient -> clinic, own account only).
    IF current_setting('ceenaix.clinic_staff_invite_accept', true) = 'on'
       AND OLD.role = 'patient' AND NEW.role = 'clinic' AND NEW.user_id = auth.uid() THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Changing profile role is not allowed.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Create and cancel
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clinic_create_staff_invitation(
  p_email text,
  p_full_name text,
  p_portal_role text,
  p_facility_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility uuid := coalesce(p_facility_id, public.current_user_clinic_facility_id());
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_role text := lower(btrim(coalesce(p_portal_role, '')));
  v_token text;
  v_row public.clinic_staff_invitations;
BEGIN
  IF auth.uid() IS NULL OR NOT public.clinic_staff_can_manage(v_facility) THEN
    RAISE EXCEPTION 'Only a clinic admin or a super admin can invite clinic staff.' USING ERRCODE = '42501';
  END IF;
  IF v_role IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Super admin can''t be granted from a clinic.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('clinic_admin', 'clinic_manager', 'clinic_receptionist') THEN
    RAISE EXCEPTION 'Choose admin, manager or receptionist.' USING ERRCODE = '22023';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'Enter a valid email address.' USING ERRCODE = '22023';
  END IF;
  IF v_name IS NOT NULL AND length(v_name) > 120 THEN
    RAISE EXCEPTION 'The name is too long (120 characters at most).' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    JOIN auth.users u ON u.id = cpm.user_id
    WHERE cpm.facility_id = v_facility AND cpm.is_active AND lower(u.email) = v_email
  ) THEN
    RAISE EXCEPTION 'This person is already on the clinic team.' USING ERRCODE = 'P0001';
  END IF;

  -- Resend: a new link replaces any open one for the same person.
  UPDATE public.clinic_staff_invitations
  SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now()
  WHERE facility_id = v_facility AND lower(email) = v_email AND status = 'pending';

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  INSERT INTO public.clinic_staff_invitations (
    facility_id, email, full_name, portal_role, token_hash, expires_at, invited_by, invited_by_name
  )
  VALUES (
    v_facility, v_email, v_name, v_role, public.clinic_staff_token_hash(v_token), now() + interval '72 hours',
    auth.uid(), (SELECT up.full_name FROM public.user_profiles up WHERE up.user_id = auth.uid())
  )
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(), 'create', 'clinic_staff_invitations', v_row.id, NULL,
    jsonb_build_object('event', 'clinic_staff_invited', 'facility_id', v_facility, 'email', v_email,
                       'portal_role', v_role, 'expires_at', v_row.expires_at)
  );

  RETURN jsonb_build_object('id', v_row.id, 'token', v_token, 'expires_at', v_row.expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.clinic_cancel_staff_invitation(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.clinic_staff_invitations;
BEGIN
  SELECT * INTO v_row FROM public.clinic_staff_invitations WHERE id = p_invitation_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT public.clinic_staff_can_manage(v_row.facility_id) THEN
    RAISE EXCEPTION 'Only a clinic admin or a super admin can cancel this invite.' USING ERRCODE = '42501';
  END IF;
  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'This invite was already used or cancelled.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.clinic_staff_invitations
  SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now()
  WHERE id = p_invitation_id;
  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), 'update', 'clinic_staff_invitations', p_invitation_id,
          jsonb_build_object('status', 'pending'),
          jsonb_build_object('event', 'clinic_staff_invite_cancelled', 'status', 'cancelled'));
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Preview (join page, before or after sign-in)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clinic_staff_invitation_preview(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN i.id IS NULL THEN jsonb_build_object('state', 'invalid')
  ELSE jsonb_build_object(
    'state', CASE
      WHEN i.status = 'accepted' THEN 'used'
      WHEN i.status = 'cancelled' THEN 'cancelled'
      WHEN i.expires_at <= now() THEN 'expired'
      ELSE 'valid' END,
    'clinic_name', coalesce(f.name_en, f.name),
    'portal_role', i.portal_role,
    'email', i.email,
    'full_name', i.full_name,
    'expires_at', i.expires_at
  ) END
  FROM (SELECT 1) one
  LEFT JOIN public.clinic_staff_invitations i ON i.token_hash = public.clinic_staff_token_hash(p_token)
  LEFT JOIN public.facilities f ON f.id = i.facility_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. Accept
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clinic_accept_staff_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.clinic_staff_invitations;
  v_email text;
  v_role text;
  v_table text;
  v_has_data boolean := false;
  v_member_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM public.clinic_staff_invitations
  WHERE token_hash = public.clinic_staff_token_hash(p_token)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This invite link is not valid.' USING ERRCODE = 'P0002';
  END IF;
  IF v_inv.status = 'accepted' THEN
    RAISE EXCEPTION 'This invite link was already used.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.status = 'cancelled' THEN
    RAISE EXCEPTION 'This invite was cancelled. Ask the clinic admin for a new link.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite link has expired. Ask the clinic admin for a new link.' USING ERRCODE = 'P0001';
  END IF;

  SELECT lower(u.email) INTO v_email FROM auth.users u WHERE u.id = v_uid;
  IF v_email IS DISTINCT FROM lower(v_inv.email) THEN
    RAISE EXCEPTION 'Sign in with the invited email address.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = v_inv.facility_id AND f.is_active AND NOT coalesce(f.is_deleted, false)) THEN
    RAISE EXCEPTION 'This clinic is not active.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    WHERE cpm.user_id = v_uid AND cpm.is_active AND cpm.facility_id <> v_inv.facility_id
  ) THEN
    RAISE EXCEPTION 'This account already works for another clinic. Use another email.' USING ERRCODE = 'P0001';
  END IF;

  SELECT up.role::text INTO v_role FROM public.user_profiles up WHERE up.user_id = v_uid FOR UPDATE;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Finish creating your account first, then open the link again.' USING ERRCODE = 'P0001';
  END IF;

  IF v_role = 'patient' THEN
    -- Only a new account with no health data may become a clinic account.
    FOREACH v_table IN ARRAY ARRAY[
      'appointments', 'prescriptions', 'lab_orders', 'medical_conditions', 'allergies', 'patient_vitals',
      'vaccinations', 'patient_document_files', 'patient_insurance', 'medication_logs', 'patient_reported_medications'
    ] LOOP
      IF to_regclass('public.' || v_table) IS NOT NULL THEN
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE patient_id = $1)', v_table) INTO v_has_data USING v_uid;
        EXIT WHEN v_has_data;
      END IF;
    END LOOP;
    IF v_has_data THEN
      RAISE EXCEPTION 'This email belongs to a patient account with health records. Ask the clinic admin to invite another email.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM set_config('ceenaix.clinic_staff_invite_accept', 'on', true);
    UPDATE public.user_profiles SET role = 'clinic' WHERE user_id = v_uid;
    PERFORM set_config('ceenaix.clinic_staff_invite_accept', 'off', true);
    -- The next login token says the same (QA-470).
    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'clinic')
    WHERE id = v_uid;
  ELSIF v_role <> 'clinic' THEN
    RAISE EXCEPTION 'This email belongs to another kind of account. Ask the clinic admin to invite another email.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.clinic_portal_members (facility_id, user_id, portal_role, is_active)
  VALUES (v_inv.facility_id, v_uid, v_inv.portal_role, true)
  ON CONFLICT (facility_id, user_id)
  DO UPDATE SET portal_role = EXCLUDED.portal_role, is_active = true
  RETURNING id INTO v_member_id;

  UPDATE public.clinic_staff_invitations
  SET status = 'accepted', accepted_by = v_uid, accepted_at = now()
  WHERE id = v_inv.id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (v_uid, 'create', 'clinic_portal_members', v_member_id,
          jsonb_build_object('account_role', v_role),
          jsonb_build_object('event', 'clinic_staff_invite_accepted', 'invitation_id', v_inv.id,
                             'facility_id', v_inv.facility_id, 'portal_role', v_inv.portal_role));

  RETURN jsonb_build_object('facility_id', v_inv.facility_id, 'portal_role', v_inv.portal_role, 'role_changed', v_role = 'patient');
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Team list, role and active
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clinic_list_staff(p_facility_id uuid DEFAULT NULL)
RETURNS TABLE (
  member_id uuid,
  user_id uuid,
  full_name text,
  email text,
  portal_role text,
  is_active boolean,
  member_since timestamptz,
  is_me boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_facility uuid := coalesce(p_facility_id, public.current_user_clinic_facility_id());
BEGIN
  IF auth.uid() IS NULL OR NOT public.clinic_staff_can_manage(v_facility) THEN
    RAISE EXCEPTION 'Only a clinic admin or a super admin can see the clinic team.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT cpm.id, cpm.user_id, up.full_name, coalesce(up.email, u.email)::text, cpm.portal_role, cpm.is_active,
         cpm.created_at, cpm.user_id = auth.uid()
  FROM public.clinic_portal_members cpm
  LEFT JOIN public.user_profiles up ON up.user_id = cpm.user_id
  LEFT JOIN auth.users u ON u.id = cpm.user_id
  WHERE cpm.facility_id = v_facility
  ORDER BY cpm.is_active DESC, CASE cpm.portal_role WHEN 'clinic_admin' THEN 0 WHEN 'clinic_manager' THEN 1 ELSE 2 END,
           lower(coalesce(up.full_name, u.email));
END;
$$;

CREATE OR REPLACE FUNCTION public.clinic_set_staff_role(p_member_id uuid, p_portal_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.clinic_portal_members;
  v_role text := lower(btrim(coalesce(p_portal_role, '')));
BEGIN
  SELECT * INTO v_row FROM public.clinic_portal_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT public.clinic_staff_can_manage(v_row.facility_id) THEN
    RAISE EXCEPTION 'Only a clinic admin or a super admin can change clinic roles.' USING ERRCODE = '42501';
  END IF;
  IF v_role IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Super admin can''t be granted from a clinic.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('clinic_admin', 'clinic_manager', 'clinic_receptionist') THEN
    RAISE EXCEPTION 'Choose admin, manager or receptionist.' USING ERRCODE = '22023';
  END IF;
  IF v_row.user_id = auth.uid() THEN
    RAISE EXCEPTION 'You can''t change your own role. Ask another admin.' USING ERRCODE = 'P0001';
  END IF;
  IF v_row.portal_role = v_role THEN
    RETURN;
  END IF;
  UPDATE public.clinic_portal_members SET portal_role = v_role WHERE id = p_member_id;
  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), 'update', 'clinic_portal_members', p_member_id,
          jsonb_build_object('portal_role', v_row.portal_role),
          jsonb_build_object('event', 'clinic_staff_role_changed', 'portal_role', v_role));
END;
$$;

CREATE OR REPLACE FUNCTION public.clinic_set_staff_active(p_member_id uuid, p_active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.clinic_portal_members;
BEGIN
  SELECT * INTO v_row FROM public.clinic_portal_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT public.clinic_staff_can_manage(v_row.facility_id) THEN
    RAISE EXCEPTION 'Only a clinic admin or a super admin can change the clinic team.' USING ERRCODE = '42501';
  END IF;
  IF p_active IS NULL THEN
    RAISE EXCEPTION 'Say whether the person is active.' USING ERRCODE = '22023';
  END IF;
  IF v_row.user_id = auth.uid() THEN
    RAISE EXCEPTION 'You can''t deactivate yourself. Ask another admin.' USING ERRCODE = 'P0001';
  END IF;
  IF v_row.is_active = p_active THEN
    RETURN;
  END IF;
  IF p_active AND EXISTS (
    SELECT 1 FROM public.clinic_portal_members cpm
    WHERE cpm.user_id = v_row.user_id AND cpm.is_active AND cpm.facility_id <> v_row.facility_id
  ) THEN
    RAISE EXCEPTION 'This person now works for another clinic.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.clinic_portal_members SET is_active = p_active WHERE id = p_member_id;

  IF NOT p_active THEN
    -- End the person's open sessions at once: no refresh, so they are signed out when the current
    -- login token runs out, and the database already refuses an inactive member's requests.
    IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
      DELETE FROM auth.refresh_tokens WHERE user_id = v_row.user_id::text;
    END IF;
    IF to_regclass('auth.sessions') IS NOT NULL THEN
      DELETE FROM auth.sessions WHERE user_id = v_row.user_id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (auth.uid(), 'update', 'clinic_portal_members', p_member_id,
          jsonb_build_object('is_active', v_row.is_active),
          jsonb_build_object('event', CASE WHEN p_active THEN 'clinic_staff_reactivated' ELSE 'clinic_staff_deactivated' END,
                             'is_active', p_active, 'sessions_ended', NOT p_active));
END;
$$;

REVOKE ALL ON FUNCTION public.clinic_create_staff_invitation(text, text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_cancel_staff_invitation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_staff_invitation_preview(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clinic_accept_staff_invitation(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_list_staff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_set_staff_role(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clinic_set_staff_active(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_clinic_keep_one_active_admin() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.clinic_create_staff_invitation(text, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_cancel_staff_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_staff_invitation_preview(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_accept_staff_invitation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_list_staff(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_set_staff_role(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_set_staff_active(uuid, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
