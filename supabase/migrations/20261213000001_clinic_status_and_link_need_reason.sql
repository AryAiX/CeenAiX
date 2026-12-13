-- QA-494: suspending / reactivating a clinic and linking a doctor to a clinic need a reason,
-- saved with the change in the audit log.
--
-- Before: admin_set_clinic_status(facility, active) and
-- admin_link_doctor_to_clinic(facility, doctor, fees...) ran on one click from /admin/clinics
-- with no confirmation, no reason and no audit row.
--
-- Now:
--   * admin_set_clinic_status(facility, active, reason): reason required (1-500); the same
--     status again is refused; the clinic's organization follows (active / suspended) as
--     before; the change and the reason go to audit_logs;
--   * admin_link_doctor_to_clinic(facility, doctor, reason): reason required; the doctor
--     must be an active doctor account; an existing current link is refused; an ended or
--     pending link is made active again; the link and the reason go to audit_logs;
--   * the old versions without a reason refuse ("A reason is required."), so the reason
--     cannot be skipped (same approach as QA-472).
--
-- Safe to run twice: CREATE OR REPLACE only.

CREATE OR REPLACE FUNCTION public.admin_set_clinic_status(p_facility_id uuid, p_is_active boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  clinic public.facilities%ROWTYPE;
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can update clinic status.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;
  IF p_is_active IS NULL THEN
    RAISE EXCEPTION 'Invalid clinic status.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO clinic
  FROM public.facilities f
  WHERE f.id = p_facility_id AND f.facility_type = 'clinic' AND f.is_deleted = false
  FOR UPDATE;
  IF clinic.id IS NULL THEN
    RAISE EXCEPTION 'Clinic facility not found.' USING ERRCODE = 'P0002';
  END IF;
  IF clinic.is_active = p_is_active THEN
    RAISE EXCEPTION 'The clinic already has this status.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.facilities
  SET is_active = p_is_active, updated_at = now()
  WHERE id = clinic.id;

  IF clinic.organization_id IS NOT NULL THEN
    UPDATE public.organizations
    SET status = CASE WHEN p_is_active THEN 'active' ELSE 'suspended' END,
        updated_at = now()
    WHERE id = clinic.organization_id;
  END IF;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    'update',
    'facilities',
    clinic.id,
    jsonb_build_object('is_active', clinic.is_active),
    jsonb_build_object('is_active', p_is_active, 'reason', clean_reason)
  );

  RETURN jsonb_build_object('success', true, 'facility_id', clinic.id, 'is_active', p_is_active);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_link_doctor_to_clinic(p_facility_id uuid, p_doctor_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  existing public.facility_staff%ROWTYPE;
  v_staff_id uuid;
  clean_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF public.is_current_user_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Only super_admin users can link doctors to clinics.' USING ERRCODE = 'P0001';
  END IF;
  IF clean_reason = '' THEN
    RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(clean_reason) > 500 THEN
    RAISE EXCEPTION 'The reason is too long.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.facilities f
    WHERE f.id = p_facility_id AND f.facility_type = 'clinic' AND f.is_deleted = false
  ) THEN
    RAISE EXCEPTION 'Clinic facility not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = p_doctor_user_id AND up.role = 'doctor'
  ) THEN
    RAISE EXCEPTION 'Doctor profile not found.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_profiles up
    WHERE up.user_id = p_doctor_user_id AND up.account_status IS DISTINCT FROM 'active'
  ) THEN
    RAISE EXCEPTION 'The doctor''s account is not active.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO existing
  FROM public.facility_staff
  WHERE facility_id = p_facility_id AND doctor_user_id = p_doctor_user_id
  FOR UPDATE;
  IF existing.id IS NOT NULL AND existing.is_active AND existing.invitation_status IN ('accepted', 'active') THEN
    RAISE EXCEPTION 'This doctor is already linked to this clinic.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.facility_staff (
    facility_id,
    doctor_user_id,
    invitation_status,
    clinic_managed_pricing,
    is_available,
    is_active
  )
  VALUES (p_facility_id, p_doctor_user_id, 'active', true, true, true)
  ON CONFLICT (facility_id, doctor_user_id) DO UPDATE SET
    invitation_status = 'active',
    clinic_managed_pricing = true,
    is_active = true,
    updated_at = now()
  RETURNING id INTO v_staff_id;

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (
    auth.uid(),
    (CASE WHEN existing.id IS NULL THEN 'create' ELSE 'update' END)::public.audit_action,
    'facility_staff',
    v_staff_id,
    CASE WHEN existing.id IS NULL THEN NULL
         ELSE jsonb_build_object('invitation_status', existing.invitation_status, 'is_active', existing.is_active) END,
    jsonb_build_object(
      'facility_id', p_facility_id,
      'doctor_user_id', p_doctor_user_id,
      'invitation_status', 'active',
      'linked_by', 'admin',
      'reason', clean_reason
    )
  );

  RETURN jsonb_build_object('success', true, 'staff_id', v_staff_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_clinic_status(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_set_clinic_status(uuid, boolean, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_set_clinic_status(uuid, boolean, text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_link_doctor_to_clinic(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_link_doctor_to_clinic(uuid, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_link_doctor_to_clinic(uuid, uuid, text) TO authenticated;

-- Old versions without a reason: refuse, so the reason cannot be skipped.
CREATE OR REPLACE FUNCTION public.admin_set_clinic_status(p_facility_id uuid, p_is_active boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_link_doctor_to_clinic(
  p_facility_id uuid,
  p_doctor_user_id uuid,
  p_consultation_fee numeric DEFAULT NULL::numeric,
  p_telemedicine_fee numeric DEFAULT NULL::numeric,
  p_follow_up_fee numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001';
END;
$function$;
