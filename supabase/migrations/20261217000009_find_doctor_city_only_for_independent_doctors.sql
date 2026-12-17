-- QA-585 (backlog A-014, decided by Parnia 17 Dec): Find a Doctor showed an independent
-- doctor's own address to signed-in users.
--
-- Before: get_bookable_doctors() returned the clinic's address for a clinic doctor, and for
-- an independent doctor (no active clinic) their own user_profiles.address to anyone signed
-- in (signed-out visitors got none since 20261201000002). That is often a home address.
--
-- Now: address is the clinic's address or empty. An independent doctor is shown with the
-- city / area only, until a separate practice address field exists (backlog A-036).
-- Everything else is the same as 20261201000002 (columns, fee rule, ordering).
--
-- CREATE OR REPLACE with the same signature: safe to run twice, no DROP, grants are kept.

CREATE OR REPLACE FUNCTION public.get_bookable_doctors()
RETURNS TABLE(
  user_id uuid,
  full_name text,
  specialty text,
  specialization_ids uuid[],
  city text,
  address text,
  bio text,
  consultation_fee numeric,
  active_availability_count bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    up.user_id,
    up.full_name,
    dp.specialization AS specialty,
    COALESCE(
      array_agg(DISTINCT ds.specialization_id) FILTER (WHERE ds.specialization_id IS NOT NULL),
      ARRAY[]::uuid[]
    ) AS specialization_ids,
    COALESCE(NULLIF(btrim(clinic.city), ''), up.city) AS city,
    -- QA-585 (A-014): only a clinic's address; an independent doctor's own address (often a
    -- home address) is never returned, the city / area is.
    clinic.address AS address,
    dp.bio,
    CASE
      WHEN clinic.facility_id IS NOT NULL THEN clinic.consultation_fee
      ELSE dp.consultation_fee
    END AS consultation_fee,
    COUNT(DISTINCT da.id) AS active_availability_count
  FROM public.user_profiles up
  JOIN public.doctor_profiles dp
    ON dp.user_id = up.user_id
  LEFT JOIN LATERAL (
    SELECT fs.facility_id, f.address, f.city, fs.consultation_fee
    FROM public.facility_staff fs
    JOIN public.facilities f
      ON f.id = fs.facility_id
    WHERE fs.doctor_user_id = up.user_id
      AND fs.is_active = true
      AND fs.invitation_status::text IN ('accepted', 'active')
      AND f.is_active = true
      AND f.is_deleted = false
    ORDER BY fs.updated_at DESC
    LIMIT 1
  ) clinic ON true
  LEFT JOIN public.doctor_availability da
    ON da.doctor_id = up.user_id
   AND da.is_active = true
  LEFT JOIN public.doctor_specializations ds
    ON ds.doctor_user_id = up.user_id
  WHERE up.role = 'doctor'
  GROUP BY
    up.user_id,
    up.full_name,
    dp.specialization,
    up.city,
    dp.bio,
    dp.consultation_fee,
    clinic.facility_id,
    clinic.city,
    clinic.address,
    clinic.consultation_fee
  ORDER BY lower(up.full_name);
$function$;
