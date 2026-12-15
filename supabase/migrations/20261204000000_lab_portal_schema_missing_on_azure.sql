-- Restores lab portal schema that never reached the Azure UAE production database.
--
-- 20260504000000_extend_lab_portal_seed_data mixes schema with demo seed rows and
-- was recorded as applied on Azure without running, so its column additions and
-- four of its tables are missing there. The lab portal migrations that follow
-- (20261204000001 onwards) depend on them. This repeats only the schema parts of
-- that migration; every statement is idempotent, so databases that already have
-- them are unchanged. lab_portal_facility_meta is left out: it already exists.

-- ============================================================================
-- 1. Schema additions on existing tables
-- ============================================================================

ALTER TABLE public.lab_orders
  ADD COLUMN IF NOT EXISTS insurance_plan text,
  ADD COLUMN IF NOT EXISTS blood_type text,
  ADD COLUMN IF NOT EXISTS doctor_dha_license text,
  ADD COLUMN IF NOT EXISTS doctor_specialty text,
  ADD COLUMN IF NOT EXISTS clinic_name text,
  ADD COLUMN IF NOT EXISTS clinical_notes text,
  ADD COLUMN IF NOT EXISTS specimen_summary text,
  ADD COLUMN IF NOT EXISTS fasting_instructions text,
  ADD COLUMN IF NOT EXISTS preauth_status text,
  ADD COLUMN IF NOT EXISTS technician_name text,
  ADD COLUMN IF NOT EXISTS technician_initials text,
  ADD COLUMN IF NOT EXISTS source_label text,
  ADD COLUMN IF NOT EXISTS patient_display_name text,
  ADD COLUMN IF NOT EXISTS patient_age integer,
  ADD COLUMN IF NOT EXISTS patient_gender text;

ALTER TABLE public.lab_order_items
  ADD COLUMN IF NOT EXISTS specimen_type text,
  ADD COLUMN IF NOT EXISTS target_tat text,
  ADD COLUMN IF NOT EXISTS reference_min_value text,
  ADD COLUMN IF NOT EXISTS reference_max_value text;

ALTER TABLE public.lab_portal_imaging_studies
  ADD COLUMN IF NOT EXISTS icd10_code text,
  ADD COLUMN IF NOT EXISTS icd10_description text,
  ADD COLUMN IF NOT EXISTS cpt_code text,
  ADD COLUMN IF NOT EXISTS clinical_indication text,
  ADD COLUMN IF NOT EXISTS contrast text,
  ADD COLUMN IF NOT EXISTS prep_instructions text,
  ADD COLUMN IF NOT EXISTS rooms_available_summary text,
  ADD COLUMN IF NOT EXISTS suggested_slot text,
  ADD COLUMN IF NOT EXISTS preauth_status text,
  ADD COLUMN IF NOT EXISTS preauth_coverage text,
  ADD COLUMN IF NOT EXISTS insurance_plan text,
  ADD COLUMN IF NOT EXISTS doctor_dha_license text,
  ADD COLUMN IF NOT EXISTS doctor_specialty text,
  ADD COLUMN IF NOT EXISTS source_label text;

ALTER TABLE public.lab_portal_equipment
  ADD COLUMN IF NOT EXISTS subtitle text,
  ADD COLUMN IF NOT EXISTS today_count integer,
  ADD COLUMN IF NOT EXISTS uptime_percent integer,
  ADD COLUMN IF NOT EXISTS qc_lot_number text,
  ADD COLUMN IF NOT EXISTS qc_passed_at_label text,
  ADD COLUMN IF NOT EXISTS reagents jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS active_user_label text,
  ADD COLUMN IF NOT EXISTS active_remaining_label text;

-- ============================================================================
-- 2. New tables for hosted-only UI surfaces
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.lab_portal_critical_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  patient_name text NOT NULL,
  test_name text NOT NULL,
  value_label text NOT NULL,
  notified_in_minutes integer,
  status text NOT NULL DEFAULT 'pending',
  observed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_portal_critical_values_status_chk CHECK (status IN ('pending', 'notified'))
);

CREATE INDEX IF NOT EXISTS idx_lab_portal_critical_values_lab
  ON public.lab_portal_critical_values(lab_id, observed_at DESC);

ALTER TABLE public.lab_portal_critical_values ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_portal_critical_values_read_lab" ON public.lab_portal_critical_values;
CREATE POLICY "lab_portal_critical_values_read_lab"
  ON public.lab_portal_critical_values
  FOR SELECT
  USING (
    public.is_current_user_super_admin()
    OR public.is_current_user_in_lab(lab_id)
  );

CREATE TABLE IF NOT EXISTS public.lab_portal_top_metrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  category text NOT NULL,
  label text NOT NULL,
  value integer NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_portal_top_metrics_category_chk CHECK (category IN ('lab_test', 'imaging_study')),
  CONSTRAINT lab_portal_top_metrics_unique UNIQUE (lab_id, category, label)
);

CREATE INDEX IF NOT EXISTS idx_lab_portal_top_metrics_lab
  ON public.lab_portal_top_metrics(lab_id, category, sort_order);

ALTER TABLE public.lab_portal_top_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_portal_top_metrics_read_lab" ON public.lab_portal_top_metrics;
CREATE POLICY "lab_portal_top_metrics_read_lab"
  ON public.lab_portal_top_metrics
  FOR SELECT
  USING (
    public.is_current_user_super_admin()
    OR public.is_current_user_in_lab(lab_id)
  );

CREATE TABLE IF NOT EXISTS public.lab_portal_volume_trends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lab_id uuid NOT NULL REFERENCES public.lab_profiles(id) ON DELETE CASCADE,
  day_label text NOT NULL,
  lab_volume integer NOT NULL DEFAULT 0,
  radiology_volume integer NOT NULL DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_portal_volume_trends_unique UNIQUE (lab_id, day_label)
);

CREATE INDEX IF NOT EXISTS idx_lab_portal_volume_trends_lab
  ON public.lab_portal_volume_trends(lab_id, sort_order);

ALTER TABLE public.lab_portal_volume_trends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_portal_volume_trends_read_lab" ON public.lab_portal_volume_trends;
CREATE POLICY "lab_portal_volume_trends_read_lab"
  ON public.lab_portal_volume_trends
  FOR SELECT
  USING (
    public.is_current_user_super_admin()
    OR public.is_current_user_in_lab(lab_id)
  );

CREATE TABLE IF NOT EXISTS public.lab_portal_setting_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_id uuid NOT NULL REFERENCES public.lab_portal_settings(id) ON DELETE CASCADE,
  label text NOT NULL,
  is_selected boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_portal_setting_options_unique UNIQUE (setting_id, label)
);

CREATE INDEX IF NOT EXISTS idx_lab_portal_setting_options_setting
  ON public.lab_portal_setting_options(setting_id, sort_order);

ALTER TABLE public.lab_portal_setting_options ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_portal_setting_options_read_lab" ON public.lab_portal_setting_options;
CREATE POLICY "lab_portal_setting_options_read_lab"
  ON public.lab_portal_setting_options
  FOR SELECT
  USING (true);
