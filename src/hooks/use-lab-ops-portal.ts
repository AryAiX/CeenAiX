import { useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from './use-query';
import type { LabOrderStatus, LabOrderUrgency } from '../types';
import { fetchAllPages, fetchByIdChunks } from '../lib/supabase-batches';
import { clinicTodayKey } from '../lib/clinic-booking-time';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone } from '../lib/i18n-ui';

export type LabPriority = 'STAT' | 'Urgent' | 'Routine';
export type LabDepartment = 'laboratory' | 'radiology';
export type ImagingStatus = 'ordered' | 'scheduled' | 'scanning' | 'report_pending' | 'reported' | 'released' | 'rejected';
export type EquipmentStatus = 'online' | 'maintenance' | 'warning' | 'offline';
export type NabidhStatus = 'pending' | 'submitted' | 'failed';

export const LAB_IMAGING_RPC_NAMES = [
  'lab_set_imaging_study_status',
  'lab_reject_imaging_study',
] as const;

export interface LabFacilityProfile {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
}

export interface LabFacilityMeta {
  shortCode: string;
  arabicName: string | null;
  facilityType: string | null;
  operatingHours: string | null;
  website: string | null;
  ceenaixIntegration: string | null;
  dhaLabLicense: string | null;
  dhaLabExpiry: string | null;
  dhaLabAccreditations: string | null;
  dhaRadiologyLicense: string | null;
  dhaRadiologyExpiry: string | null;
  dhaRadiologyAccreditations: string | null;
  nabidhVendorId: string | null;
  radiologistName: string | null;
  radiologistCredentials: string | null;
  technicianName: string | null;
  technicianCredentials: string | null;
}

export interface LabPortalSampleTest {
  itemId: string;
  testName: string;
  loincCode: string | null;
  specimen: string | null;
  targetTat: string | null;
  referenceText: string | null;
  referenceMin: string | null;
  referenceMax: string | null;
  resultValue: string | null;
  resultUnit: string | null;
  flag: string | null;
  isAbnormal: boolean | null;
  status: LabOrderStatus;
  statusCategory: string | null;
  /** QA-607 (B-L01): the test's department from the test catalogue (e.g. "hematology"); null when not in it. */
  department?: string | null;
  /** QA-608 (B-L03): the lab instrument the result ran on (lab_portal_equipment id), null when not recorded. */
  equipmentId?: string | null;
  /** QA-619 (Q9): the latest correction of a released result (who, when, why, licence); null when never corrected. */
  correctedAt?: string | null;
  correctedByName?: string | null;
  correctionReason?: string | null;
  correctionLicence?: string | null;
}

export interface LabPortalSample {
  id: string;
  orderCode: string;
  patientId: string;
  patientName: string;
  patientAge: number | null;
  patientGender: string | null;
  bloodType: string | null;
  insurancePlan: string | null;
  /** QA-401: null when unknown (was "Ordering clinician"). */
  doctorName: string | null;
  doctorSpecialty: string | null;
  doctorDhaLicense: string | null;
  /** QA-401: null when unknown (was a made-up "Dubai Care Clinic" / "{city} Clinic"). */
  clinicName: string | null;
  firstTestName: string;
  tests: LabPortalSampleTest[];
  testNames: string[];
  priority: LabPriority;
  status: LabOrderStatus;
  orderedAt: string;
  collectedAt: string | null;
  /** QA-401: the recorded receive time only (was the collection or order time when missing). */
  receivedAt: string | null;
  dueBy: string | null;
  releasedAt: string | null;
  tatMinutes: number | null;
  criticalValue: string | null;
  pendingTestCount: number;
  resultedTestCount: number;
  totalTestCount: number;
  nabidhReference: string | null;
  totalCostAed: number | null;
  clinicalNotes: string | null;
  specimenSummary: string | null;
  fastingInstructions: string | null;
  preauthStatus: string | null;
  technicianName: string | null;
  technicianInitials: string | null;
  sourceLabel: string | null;
  rejectionReason: string | null;
}

export interface LabPortalImagingStudy {
  id: string;
  labId: string;
  accession: string;
  isDeleted: boolean;
  rejectionReason: string | null;
  findings: string | null;
  impression: string | null;
  recommendations: string | null;
  reportChecklist: Record<string, boolean> | null;
  patientName: string;
  patientAge: number | null;
  patientGender: string | null;
  doctorName: string;
  clinicName: string;
  modality: string;
  studyName: string;
  priority: LabPriority;
  status: ImagingStatus;
  room: string | null;
  scheduledAt: string | null;
  progressPercent: number;
  tatMinutes: number | null;
  reportStatus: string | null;
  nabidhStatus: NabidhStatus;
  alerts: string[];
  icd10Code: string | null;
  icd10Description: string | null;
  cptCode: string | null;
  clinicalIndication: string | null;
  contrast: string | null;
  prepInstructions: string | null;
  roomsAvailableSummary: string | null;
  suggestedSlot: string | null;
  preauthStatus: string | null;
  preauthCoverage: string | null;
  insurancePlan: string | null;
  doctorDhaLicense: string | null;
  doctorSpecialty: string | null;
  sourceLabel: string | null;
  /** QA-431: when the report was signed and released (the database records who). */
  releasedAt: string | null;
}

export interface LabPortalReagent {
  name: string;
  percent: number;
}

export interface LabPortalEquipment {
  id: string;
  labId: string;
  department: LabDepartment;
  name: string;
  equipmentType: string;
  room: string | null;
  status: EquipmentStatus;
  metricLabel: string | null;
  metricValue: string | null;
  qcStatus: string | null;
  reagentLevelPercent: number | null;
  alert: string | null;
  maintenanceDueAt: string | null;
  subtitle: string | null;
  todayCount: number | null;
  uptimePercent: number | null;
  qcLotNumber: string | null;
  qcPassedAtLabel: string | null;
  reagents: LabPortalReagent[];
  activeUserLabel: string | null;
  activeRemainingLabel: string | null;
}

export interface LabPortalQcRun {
  id: string;
  labId: string;
  department: LabDepartment;
  instrumentName: string;
  lotNumber: string;
  levelLabel: string;
  resultLabel: string;
  status: 'passed' | 'warning' | 'failed';
  runAt: string;
  /** QA-425: the review of a failed run (corrective action), once. */
  failureNotes: string | null;
  failureAction: 'maintenance' | 'replacement' | null;
  reviewedAt: string | null;
  /** QA-428: the measured value, target and SD, when entered. */
  resultValue: number | null;
  targetValue: number | null;
  sdValue: number | null;
  unit: string | null;
}

export interface LabPortalNabidhEvent {
  id: string;
  labId: string;
  resourceType: string;
  referenceCode: string;
  patientName: string;
  status: NabidhStatus;
  reason: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface LabPortalSettingOption {
  id: string;
  label: string;
  isSelected: boolean;
}

export interface LabPortalSetting {
  id: string;
  labId: string;
  section: string;
  label: string;
  value: string;
  enabled: boolean;
  options: LabPortalSettingOption[];
}

export interface LabPortalCriticalValue {
  id: string;
  patientName: string;
  testName: string;
  valueLabel: string;
  notifiedInMinutes: number | null;
  status: 'pending' | 'notified';
  observedAt: string;
  /** QA-386: the lab order item (result) it came from; null for older rows. */
  labOrderItemId: string | null;
  /** QA-618 (Q5): when the doctor was alerted in the app, acknowledged it, or it was escalated. */
  doctorAlertedAt?: string | null;
  acknowledgedAt?: string | null;
  escalatedAt?: string | null;
}

export interface LabPortalTopMetric {
  id: string;
  category: 'lab_test' | 'imaging_study';
  label: string;
  value: number;
  sortOrder: number;
}

export interface LabPortalVolumeTrend {
  id: string;
  dayLabel: string;
  labVolume: number;
  radiologyVolume: number;
  sortOrder: number;
}

export interface LabPortalMaintenanceLog {
  id: string;
  equipmentId: string;
  maintenanceType: 'scheduled' | 'unscheduled';
  reason: string;
  performedBy: string | null;
  startedAt: string;
  expectedReturnAt: string | null;
  completedAt: string | null;
  notes: string | null;
  /** Only when that person is staff of the same lab. */
  loggedByName: string | null;
  completedByName: string | null;
}

export interface LabPortalStaffMember {
  fullName: string;
  roleLabel: string;
  isActive: boolean;
  memberSince: string;
  isMe: boolean;
}

export interface LabPortalData {
  facility: LabFacilityProfile | null;
  facilityMeta: LabFacilityMeta | null;
  samples: LabPortalSample[];
  rejectedSamples: LabPortalSample[];
  imagingStudies: LabPortalImagingStudy[];
  equipment: LabPortalEquipment[];
  qcRuns: LabPortalQcRun[];
  /** QA-441: every maintenance record of the lab, newest first. */
  maintenanceLogs: LabPortalMaintenanceLog[];
  maintenanceLogsLoaded: boolean;
  /** QA-457: the lab's own staff, active first. */
  staff: LabPortalStaffMember[];
  staffLoaded: boolean;
  nabidhEvents: LabPortalNabidhEvent[];
  settings: LabPortalSetting[];
  criticalValues: LabPortalCriticalValue[];
  topLabTests: LabPortalTopMetric[];
  topImagingStudies: LabPortalTopMetric[];
  volumeTrends: LabPortalVolumeTrend[];
  metrics: {
    labQueue: number;
    labOrders: number;
    labResults: number;
    qualityWarnings: number;
    imagingQueue: number;
    imagingOrders: number;
    radiologyReports: number;
    imagingEquipmentWarnings: number;
    labEquipmentWarnings: number;
    nabidhPending: number;
    nabidhSubmitted: number;
    nabidhFailed: number;
    criticalUnnotified: number;
    completedToday: number;
    sampleCountToday: number;
    studyCountToday: number;
  };
}

interface LabStaffRow {
  lab_id: string;
}

export const requireSingleActiveLabMembership = (labIds: readonly string[]): string => {
  const uniqueLabIds = Array.from(new Set(labIds));
  if (uniqueLabIds.length === 0) {
    throw new Error('No active laboratory membership is assigned to this account.');
  }
  if (uniqueLabIds.length > 1) {
    throw new Error('Select a laboratory before opening the lab operations portal.');
  }
  return uniqueLabIds[0];
};

interface LabProfileRow {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
}

interface FacilityMetaRow {
  short_code: string;
  arabic_name: string | null;
  facility_type: string | null;
  operating_hours: string | null;
  website: string | null;
  ceenaix_integration: string | null;
  dha_lab_license: string | null;
  dha_lab_expiry: string | null;
  dha_lab_accreditations: string | null;
  dha_radiology_license: string | null;
  dha_radiology_expiry: string | null;
  dha_radiology_accreditations: string | null;
  nabidh_vendor_id: string | null;
  radiologist_name: string | null;
  radiologist_credentials: string | null;
  technician_name: string | null;
  technician_credentials: string | null;
}

interface LabOrderRow {
  id: string;
  patient_id: string;
  doctor_id: string;
  status: LabOrderStatus;
  ordered_at: string;
  assigned_lab_id: string | null;
  lab_order_code: string | null;
  nabidh_reference: string | null;
  sample_collection_at: string | null;
  sample_received_at: string | null;
  results_released_at: string | null;
  rejection_reason: string | null;
  due_by: string | null;
  urgency: LabOrderUrgency | null;
  total_cost_aed: number | null;
  insurance_plan: string | null;
  blood_type: string | null;
  doctor_dha_license: string | null;
  doctor_specialty: string | null;
  clinic_name: string | null;
  clinical_notes: string | null;
  specimen_summary: string | null;
  fasting_instructions: string | null;
  preauth_status: string | null;
  technician_name: string | null;
  technician_initials: string | null;
  source_label: string | null;
  patient_display_name: string | null;
  patient_age: number | null;
  patient_gender: string | null;
}

interface LabItemRow {
  id: string;
  lab_order_id: string;
  test_name: string;
  status: LabOrderStatus;
  status_category: string | null;
  result_value: string | null;
  result_unit: string | null;
  flag: string | null;
  resulted_at: string | null;
  loinc_code: string | null;
  specimen_type: string | null;
  target_tat: string | null;
  reference_text: string | null;
  reference_min_value: string | null;
  reference_max_value: string | null;
  is_abnormal: boolean | null;
  equipment_id?: string | null;
  corrected_at?: string | null;
  corrected_by_name?: string | null;
  correction_reason?: string | null;
  correction_licence?: string | null;
  lab_test_catalog?: { category: string | null } | Array<{ category: string | null }> | null;
}

/** QA-607: the catalogue category of a test item, lower case, or null. */
const catalogDepartment = (row: LabItemRow): string | null => {
  const catalog = Array.isArray(row.lab_test_catalog) ? row.lab_test_catalog[0] : row.lab_test_catalog;
  const category = catalog?.category?.trim().toLowerCase();
  return category ? category : null;
};

interface ProfileRow {
  user_id: string;
  full_name: string | null;
  date_of_birth: string | null;
  gender: string | null;
  city: string | null;
}

interface ImagingStudyRow {
  id: string;
  lab_id: string;
  accession: string;
  is_deleted?: boolean | null;
  rejection_reason?: string | null;
  findings?: string | null;
  impression?: string | null;
  recommendations?: string | null;
  report_checklist?: Record<string, boolean> | null;
  released_at?: string | null;
  patient_name: string;
  patient_age: number | null;
  patient_gender: string | null;
  doctor_name: string;
  clinic_name: string;
  modality: string;
  study_name: string;
  priority: LabPriority;
  status: ImagingStatus;
  room: string | null;
  scheduled_at: string | null;
  progress_percent: number | null;
  tat_minutes: number | null;
  report_status: string | null;
  nabidh_status: NabidhStatus;
  alerts: string[] | null;
  icd10_code: string | null;
  icd10_description: string | null;
  cpt_code: string | null;
  clinical_indication: string | null;
  contrast: string | null;
  prep_instructions: string | null;
  rooms_available_summary: string | null;
  suggested_slot: string | null;
  preauth_status: string | null;
  preauth_coverage: string | null;
  insurance_plan: string | null;
  doctor_dha_license: string | null;
  doctor_specialty: string | null;
  source_label: string | null;
}

interface EquipmentRow {
  id: string;
  lab_id: string;
  department: LabDepartment;
  name: string;
  equipment_type: string;
  room: string | null;
  status: EquipmentStatus;
  metric_label: string | null;
  metric_value: string | null;
  qc_status: string | null;
  reagent_level_percent: number | null;
  alert: string | null;
  maintenance_due_at: string | null;
  subtitle: string | null;
  today_count: number | null;
  uptime_percent: number | null;
  qc_lot_number: string | null;
  qc_passed_at_label: string | null;
  reagents: unknown;
  active_user_label: string | null;
  active_remaining_label: string | null;
}

interface QcRunRow {
  id: string;
  lab_id: string;
  department: LabDepartment;
  instrument_name: string;
  lot_number: string;
  level_label: string;
  result_label: string;
  status: 'passed' | 'warning' | 'failed';
  run_at: string;
  failure_notes?: string | null;
  failure_action?: string | null;
  reviewed_at?: string | null;
  result_value?: number | string | null;
  target_value?: number | string | null;
  sd_value?: number | string | null;
  unit?: string | null;
}

/** numeric columns can arrive as strings; anything not a number is left out. */
const qcNumber = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

interface StaffRow {
  full_name: string;
  role_label: string;
  is_active: boolean;
  member_since: string;
  is_me: boolean;
}

interface MaintenanceLogRow {
  id: string;
  equipment_id: string;
  maintenance_type: string;
  reason: string;
  performed_by: string | null;
  started_at: string;
  expected_return_at: string | null;
  completed_at: string | null;
  notes: string | null;
  logged_by_name: string | null;
  completed_by_name: string | null;
}

interface NabidhEventRow {
  id: string;
  lab_id: string;
  resource_type: string;
  reference_code: string;
  patient_name: string;
  status: NabidhStatus;
  reason: string | null;
  submitted_at: string | null;
  created_at: string;
}

interface SettingRow {
  id: string;
  lab_id: string;
  section: string;
  label: string;
  value: string;
  enabled: boolean;
}

interface SettingOptionRow {
  id: string;
  setting_id: string;
  label: string;
  is_selected: boolean;
  sort_order: number;
}

interface CriticalValueRow {
  id: string;
  lab_id: string;
  patient_name: string;
  test_name: string;
  value_label: string;
  notified_in_minutes: number | null;
  status: 'pending' | 'notified';
  observed_at: string;
  /** QA-386: the result this critical value came from (null for older rows). */
  lab_order_item_id?: string | null;
  /** QA-618 (Q5): in-app alert to the doctor, acknowledgement and escalation. */
  doctor_alerted_at?: string | null;
  acknowledged_at?: string | null;
  escalated_at?: string | null;
}

interface TopMetricRow {
  id: string;
  lab_id: string;
  category: 'lab_test' | 'imaging_study';
  label: string;
  value: number;
  sort_order: number;
}

interface VolumeTrendRow {
  id: string;
  lab_id: string;
  day_label: string;
  lab_volume: number;
  radiology_volume: number;
  sort_order: number;
}

const minutesBetween = (start: string | null, end: string | null) => {
  if (!start || !end) return null;
  return Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
};

const normalizePriority = (urgency: LabOrderUrgency | null | undefined): LabPriority => {
  if (urgency === 'stat') return 'STAT';
  if (urgency === 'urgent') return 'Urgent';
  return 'Routine';
};

const calculateAge = (dateOfBirth: string | null) => {
  if (!dateOfBirth) return null;
  const birthDate = new Date(dateOfBirth);
  if (Number.isNaN(birthDate.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDelta = now.getMonth() - birthDate.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < birthDate.getDate())) {
    age -= 1;
  }
  return age;
};

const parseReagents = (raw: unknown): LabPortalReagent[] => {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<{ name?: string; percent?: number }>)
    .filter((entry) => entry && typeof entry.name === 'string' && typeof entry.percent === 'number')
    .map((entry) => ({ name: String(entry.name), percent: Number(entry.percent) }));
};

export function useLabOpsPortal(userId: string | null | undefined) {
  const memoizedUserId = userId ?? null;

  return useQuery<LabPortalData | null>(async () => {
    if (!memoizedUserId) {
      return null;
    }

    const { data: staffRows, error: staffError } = await supabase
      .from('lab_staff')
      .select('lab_id')
      .eq('user_id', memoizedUserId)
      .eq('is_active', true);
    if (staffError) throw staffError;

    const labId = requireSingleActiveLabMembership(
      ((staffRows ?? []) as LabStaffRow[]).map((row) => row.lab_id),
    );

    const profileResponse = await supabase
      .from('lab_profiles')
      .select('id, slug, name, city, address, phone, email')
      .eq('id', labId)
      .eq('is_active', true)
      .maybeSingle();
    if (profileResponse.error) throw profileResponse.error;

    const profileRow = profileResponse.data as LabProfileRow | null;
    if (!profileRow) {
      throw new Error('The assigned laboratory is inactive or unavailable.');
    }

    let facility: LabFacilityProfile | null = null;
    if (profileRow) {
      facility = {
        id: profileRow.id,
        slug: profileRow.slug,
        name: profileRow.name,
        city: profileRow.city,
        address: profileRow.address,
        phone: profileRow.phone,
        email: profileRow.email,
      };
    }

    let facilityMeta: LabFacilityMeta | null = null;
    if (labId) {
      const { data: metaData } = await supabase
        .from('lab_portal_facility_meta')
        .select('*')
        .eq('lab_id', labId)
        .maybeSingle();
      if (metaData) {
        const m = metaData as FacilityMetaRow;
        facilityMeta = {
          shortCode: m.short_code,
          arabicName: m.arabic_name,
          facilityType: m.facility_type,
          operatingHours: m.operating_hours,
          website: m.website,
          ceenaixIntegration: m.ceenaix_integration,
          dhaLabLicense: m.dha_lab_license,
          dhaLabExpiry: m.dha_lab_expiry,
          dhaLabAccreditations: m.dha_lab_accreditations,
          dhaRadiologyLicense: m.dha_radiology_license,
          dhaRadiologyExpiry: m.dha_radiology_expiry,
          dhaRadiologyAccreditations: m.dha_radiology_accreditations,
          nabidhVendorId: m.nabidh_vendor_id,
          radiologistName: m.radiologist_name,
          radiologistCredentials: m.radiologist_credentials,
          technicianName: m.technician_name,
          technicianCredentials: m.technician_credentials,
        };
      }
    }

    const orderSelect =
      'id, patient_id, doctor_id, status, ordered_at, assigned_lab_id, lab_order_code, nabidh_reference, sample_collection_at, sample_received_at, results_released_at, rejection_reason, due_by, urgency, total_cost_aed, insurance_plan, blood_type, doctor_dha_license, doctor_specialty, clinic_name, clinical_notes, specimen_summary, fasting_instructions, preauth_status, technician_name, technician_initials, source_label, patient_display_name, patient_age, patient_gender';

    // QA-400: every active order, page by page (was the newest 150 only).
    const ordersQuery = fetchAllPages<LabOrderRow>((from, to) =>
      supabase
        .from('lab_orders')
        .select(orderSelect)
        .eq('is_deleted', false)
        .eq('assigned_lab_id', labId)
        .order('ordered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    ).then(
      ({ rows }) => ({ data: rows, error: null }),
      (error: unknown) => ({ data: null, error })
    );

    // QA-412: every rejected order, page by page (was the newest 50 only).
    const rejectedOrdersQuery = fetchAllPages<LabOrderRow>((from, to) =>
      supabase
        .from('lab_orders')
        .select(orderSelect)
        .eq('is_deleted', true)
        .eq('assigned_lab_id', labId)
        .order('ordered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    ).then(
      ({ rows }) => ({ data: rows, error: null }),
      (error: unknown) => ({ data: null, error })
    );

    const [
      { data: orderData, error: ordersError },
      { data: rejectedOrderData, error: rejectedOrdersError },
      { data: imagingData, error: imagingError },
      { data: equipmentData, error: equipmentError },
      { data: qcData, error: qcError },
      { data: nabidhData, error: nabidhError },
      { data: settingsData, error: settingsError },
      { data: criticalData, error: criticalError },
      { data: topMetricsData, error: topMetricsError },
      { data: volumeData, error: volumeError },
      maintenanceResult,
      staffResult,
    ] = await Promise.all([
      ordersQuery,
      rejectedOrdersQuery,
      labId
        ? // QA-436: every imaging study, page by page (stopped at the first 1,000).
          fetchAllPages<ImagingStudyRow>((from, to) =>
            supabase
              .from('lab_portal_imaging_studies')
              .select('*')
              .eq('lab_id', labId)
              .order('scheduled_at', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
          ).then(({ rows }) => ({ data: rows, error: null }), (error: unknown) => ({ data: null, error }))
        : supabase.from('lab_portal_imaging_studies').select('*').limit(0),
      labId
        ? supabase.from('lab_portal_equipment').select('*').eq('lab_id', labId).order('department', { ascending: true })
        : supabase.from('lab_portal_equipment').select('*').limit(0),
      // QA-427: every QC run, page by page (was the newest 24, shown as "today").
      fetchAllPages<QcRunRow>((from, to) =>
        supabase
          .from('lab_portal_qc_runs')
          .select('*')
          .eq('lab_id', labId)
          .order('run_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to)
      ).then(
        ({ rows }) => ({ data: rows, error: null }),
        (error: unknown) => ({ data: null, error })
      ),
      labId
        ? // QA-447: every NABIDH event, page by page (was the newest 50, counted as the totals).
          fetchAllPages<NabidhEventRow>((from, to) =>
            supabase
              .from('lab_portal_nabidh_events')
              .select('*')
              .eq('lab_id', labId)
              .order('created_at', { ascending: false })
              .order('id', { ascending: true })
              .range(from, to)
          ).then(({ rows }) => ({ data: rows, error: null }), (error: unknown) => ({ data: null, error }))
        : supabase.from('lab_portal_nabidh_events').select('*').limit(0),
      labId
        ? supabase.from('lab_portal_settings').select('*').eq('lab_id', labId).order('section', { ascending: true })
        : supabase.from('lab_portal_settings').select('*').limit(0),
      labId
        ? // QA-393: every critical value, page by page (stopped at the first 1,000, so the banner and
          // the counts could miss pending values).
          fetchAllPages<CriticalValueRow>((from, to) =>
            supabase
              .from('lab_portal_critical_values')
              .select('*')
              .eq('lab_id', labId)
              .order('observed_at', { ascending: false })
              .order('id', { ascending: true })
              .range(from, to)
          ).then(({ rows }) => ({ data: rows, error: null }), (error: unknown) => ({ data: null, error }))
        : supabase.from('lab_portal_critical_values').select('*').limit(0),
      labId
        ? supabase.from('lab_portal_top_metrics').select('*').eq('lab_id', labId).order('sort_order', { ascending: true })
        : supabase.from('lab_portal_top_metrics').select('*').limit(0),
      labId
        ? supabase.from('lab_portal_volume_trends').select('*').eq('lab_id', labId).order('sort_order', { ascending: true })
        : supabase.from('lab_portal_volume_trends').select('*').limit(0),
      // QA-441: the maintenance records with who logged and closed each one, page by page.
      // Not fatal: the rest of the portal still loads when the history can't.
      labId
        ? fetchAllPages<MaintenanceLogRow>((from, to) => supabase.rpc('lab_list_maintenance_logs').range(from, to)).then(
            ({ rows }) => ({ rows, loaded: true }),
            (error: unknown) => {
              console.error('[lab] maintenance history not loaded:', error);
              return { rows: [] as MaintenanceLogRow[], loaded: false };
            },
          )
        : Promise.resolve({ rows: [] as MaintenanceLogRow[], loaded: true }),
      // QA-457: the lab's own staff (names and roles only). Not fatal, like the history above.
      labId
        ? fetchAllPages<StaffRow>((from, to) => supabase.rpc('lab_list_staff').range(from, to)).then(
            ({ rows }) => ({ rows, loaded: true }),
            (error: unknown) => {
              console.error('[lab] staff list not loaded:', error);
              return { rows: [] as StaffRow[], loaded: false };
            },
          )
        : Promise.resolve({ rows: [] as StaffRow[], loaded: true }),
    ]);

    if (ordersError) throw ordersError;
    if (rejectedOrdersError) throw rejectedOrdersError;
    if (imagingError) throw imagingError;
    if (equipmentError) throw equipmentError;
    if (qcError) throw qcError;
    if (nabidhError) throw nabidhError;
    if (settingsError) throw settingsError;
    if (criticalError) throw criticalError;
    if (topMetricsError) throw topMetricsError;
    if (volumeError) throw volumeError;

    const orders = (orderData ?? []) as LabOrderRow[];
    const rejectedOrders = (rejectedOrderData ?? []) as LabOrderRow[];
    const orderIds = Array.from(new Set([...orders, ...rejectedOrders].map((order) => order.id)));

    // QA-400: tests in batches of orders, each batch page by page (no long web address, no 1,000-row cut).
    const itemRows: LabItemRow[] = await fetchByIdChunks<LabItemRow>(orderIds, async (chunk) => {
      const { rows } = await fetchAllPages<LabItemRow>((from, to) =>
        supabase
          .from('lab_order_items')
          .select('id, lab_order_id, test_name, status, status_category, result_value, result_unit, flag, resulted_at, loinc_code, specimen_type, target_tat, reference_text, reference_min_value, reference_max_value, is_abnormal, equipment_id, corrected_at, corrected_by_name, correction_reason, correction_licence, lab_test_catalog:lab_test_catalog_id(category)')
          .in('lab_order_id', chunk)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      );
      return { data: rows, error: null };
    });

    const participantIds = Array.from(
      new Set([...orders, ...rejectedOrders].flatMap((order) => [order.patient_id, order.doctor_id])),
    );
    const profilesById = new Map<string, ProfileRow>();
    if (participantIds.length > 0) {
      const profiles = await fetchByIdChunks<ProfileRow>(participantIds, (chunk) =>
        supabase.from('user_profiles').select('user_id, full_name, date_of_birth, gender, city').in('user_id', chunk)
      );
      profiles.forEach((profile) => profilesById.set(profile.user_id, profile));
    }

    const itemsByOrder = new Map<string, LabItemRow[]>();
    itemRows.forEach((item) => {
      const existing = itemsByOrder.get(item.lab_order_id) ?? [];
      existing.push(item);
      itemsByOrder.set(item.lab_order_id, existing);
    });

    const mapOrderToSample = (order: LabOrderRow): LabPortalSample => {
      const items = itemsByOrder.get(order.id) ?? [];
      const patient = profilesById.get(order.patient_id);
      const doctor = profilesById.get(order.doctor_id);
      const criticalItem = items.find((item) => item.status_category === 'critical' || item.flag === 'HH' || item.flag === 'LL');
      const resulted = items.filter((item) => item.status === 'resulted' || item.status === 'reviewed').length;
      const pending = Math.max(0, items.length - resulted);

      return {
        id: order.id,
        orderCode: order.lab_order_code ?? `LAB-${order.id.slice(0, 8).toUpperCase()}`,
        patientId: order.patient_id,
        patientName: order.patient_display_name ?? patient?.full_name ?? 'Unassigned patient',
        patientAge: order.patient_age ?? calculateAge(patient?.date_of_birth ?? null),
        patientGender: order.patient_gender ?? patient?.gender ?? null,
        bloodType: order.blood_type,
        insurancePlan: order.insurance_plan,
        doctorName: doctor?.full_name ?? null,
        doctorSpecialty: order.doctor_specialty,
        doctorDhaLicense: order.doctor_dha_license,
        clinicName: order.clinic_name ?? null,
        firstTestName: items[0]?.test_name ?? 'Diagnostic panel',
        tests: items.map((item) => ({
          itemId: item.id,
          testName: item.test_name,
          loincCode: item.loinc_code,
          specimen: item.specimen_type,
          targetTat: item.target_tat,
          referenceText: item.reference_text,
          referenceMin: item.reference_min_value,
          referenceMax: item.reference_max_value,
          resultValue: item.result_value,
          resultUnit: item.result_unit,
          flag: item.flag,
          isAbnormal: item.is_abnormal,
          status: item.status,
          statusCategory: item.status_category,
          department: catalogDepartment(item),
          equipmentId: item.equipment_id ?? null,
          correctedAt: item.corrected_at ?? null,
          correctedByName: item.corrected_by_name ?? null,
          correctionReason: item.correction_reason ?? null,
          correctionLicence: item.correction_licence ?? null,
        })),
        testNames: items.map((item) => item.test_name),
        priority: normalizePriority(order.urgency),
        status: order.status,
        orderedAt: order.ordered_at,
        collectedAt: order.sample_collection_at,
        receivedAt: order.sample_received_at,
        dueBy: order.due_by,
        releasedAt: order.results_released_at,
        tatMinutes: minutesBetween(order.sample_collection_at ?? order.ordered_at, order.results_released_at ?? new Date().toISOString()),
        criticalValue: criticalItem
          ? `${criticalItem.test_name}: ${[criticalItem.result_value, criticalItem.result_unit].filter(Boolean).join(' ')}`
          : null,
        pendingTestCount: pending,
        resultedTestCount: resulted,
        totalTestCount: items.length,
        nabidhReference: order.nabidh_reference,
        totalCostAed: order.total_cost_aed,
        clinicalNotes: order.clinical_notes,
        specimenSummary: order.specimen_summary,
        fastingInstructions: order.fasting_instructions,
        preauthStatus: order.preauth_status,
        technicianName: order.technician_name,
        technicianInitials: order.technician_initials,
        sourceLabel: order.source_label,
        rejectionReason: order.rejection_reason,
      };
    };

    const samples: LabPortalSample[] = orders.map(mapOrderToSample);
    const rejectedSamples: LabPortalSample[] = rejectedOrders.map(mapOrderToSample);

    const imagingStudies: LabPortalImagingStudy[] = ((imagingData ?? []) as ImagingStudyRow[]).map((study) => ({
      id: study.id,
      labId: study.lab_id,
      accession: study.accession,
      isDeleted: study.is_deleted ?? false,
      rejectionReason: study.rejection_reason ?? null,
      findings: study.findings ?? null,
      impression: study.impression ?? null,
      recommendations: study.recommendations ?? null,
      reportChecklist: study.report_checklist ?? null,
      patientName: study.patient_name,
      patientAge: study.patient_age,
      patientGender: study.patient_gender,
      doctorName: study.doctor_name,
      clinicName: study.clinic_name,
      modality: study.modality,
      studyName: study.study_name,
      priority: study.priority,
      status: study.status,
      room: study.room,
      scheduledAt: study.scheduled_at,
      progressPercent: study.progress_percent ?? 0,
      tatMinutes: study.tat_minutes,
      reportStatus: study.report_status,
      nabidhStatus: study.nabidh_status,
      alerts: study.alerts ?? [],
      icd10Code: study.icd10_code,
      icd10Description: study.icd10_description,
      cptCode: study.cpt_code,
      clinicalIndication: study.clinical_indication,
      contrast: study.contrast,
      prepInstructions: study.prep_instructions,
      roomsAvailableSummary: study.rooms_available_summary,
      suggestedSlot: study.suggested_slot,
      preauthStatus: study.preauth_status,
      preauthCoverage: study.preauth_coverage,
      insurancePlan: study.insurance_plan,
      doctorDhaLicense: study.doctor_dha_license,
      doctorSpecialty: study.doctor_specialty,
      sourceLabel: study.source_label,
      releasedAt: study.released_at ?? null,
    }));

    const equipment: LabPortalEquipment[] = ((equipmentData ?? []) as EquipmentRow[]).map((item) => ({
      id: item.id,
      labId: item.lab_id,
      department: item.department,
      name: item.name,
      equipmentType: item.equipment_type,
      room: item.room,
      status: item.status,
      metricLabel: item.metric_label,
      metricValue: item.metric_value,
      qcStatus: item.qc_status,
      reagentLevelPercent: item.reagent_level_percent,
      alert: item.alert,
      maintenanceDueAt: item.maintenance_due_at,
      subtitle: item.subtitle,
      todayCount: item.today_count,
      uptimePercent: item.uptime_percent,
      qcLotNumber: item.qc_lot_number,
      qcPassedAtLabel: item.qc_passed_at_label,
      reagents: parseReagents(item.reagents),
      activeUserLabel: item.active_user_label,
      activeRemainingLabel: item.active_remaining_label,
    }));

    const qcRuns: LabPortalQcRun[] = ((qcData ?? []) as QcRunRow[]).map((run) => ({
      id: run.id,
      labId: run.lab_id,
      department: run.department,
      instrumentName: run.instrument_name,
      lotNumber: run.lot_number,
      levelLabel: run.level_label,
      resultLabel: run.result_label,
      status: run.status,
      runAt: run.run_at,
      failureNotes: run.failure_notes ?? null,
      failureAction: run.failure_action === 'maintenance' || run.failure_action === 'replacement' ? run.failure_action : null,
      reviewedAt: run.reviewed_at ?? null,
      resultValue: qcNumber(run.result_value),
      targetValue: qcNumber(run.target_value),
      sdValue: qcNumber(run.sd_value),
      unit: run.unit ?? null,
    }));

    const nabidhEvents: LabPortalNabidhEvent[] = ((nabidhData ?? []) as NabidhEventRow[]).map((event) => ({
      id: event.id,
      labId: event.lab_id,
      resourceType: event.resource_type,
      referenceCode: event.reference_code,
      patientName: event.patient_name,
      status: event.status,
      reason: event.reason,
      submittedAt: event.submitted_at,
      createdAt: event.created_at,
    }));

    const settingRows = (settingsData ?? []) as SettingRow[];
    let settingOptions: SettingOptionRow[] = [];
    if (settingRows.length > 0) {
      const { data: optionData } = await supabase
        .from('lab_portal_setting_options')
        .select('id, setting_id, label, is_selected, sort_order')
        .in('setting_id', settingRows.map((s) => s.id))
        .order('sort_order', { ascending: true });
      settingOptions = (optionData ?? []) as SettingOptionRow[];
    }
    const optionsBySetting = new Map<string, SettingOptionRow[]>();
    settingOptions.forEach((option) => {
      const existing = optionsBySetting.get(option.setting_id) ?? [];
      existing.push(option);
      optionsBySetting.set(option.setting_id, existing);
    });
    const settings: LabPortalSetting[] = settingRows.map((setting) => ({
      id: setting.id,
      labId: setting.lab_id,
      section: setting.section,
      label: setting.label,
      value: setting.value,
      enabled: setting.enabled,
      options: (optionsBySetting.get(setting.id) ?? []).map((option) => ({
        id: option.id,
        label: option.label,
        isSelected: option.is_selected,
      })),
    }));

    const criticalValues: LabPortalCriticalValue[] = ((criticalData ?? []) as CriticalValueRow[]).map((row) => ({
      id: row.id,
      patientName: row.patient_name,
      testName: row.test_name,
      valueLabel: row.value_label,
      notifiedInMinutes: row.notified_in_minutes,
      status: row.status,
      observedAt: row.observed_at,
      labOrderItemId: row.lab_order_item_id ?? null,
      doctorAlertedAt: row.doctor_alerted_at ?? null,
      acknowledgedAt: row.acknowledged_at ?? null,
      escalatedAt: row.escalated_at ?? null,
    }));

    const topMetrics = ((topMetricsData ?? []) as TopMetricRow[]).map((row) => ({
      id: row.id,
      category: row.category,
      label: row.label,
      value: row.value,
      sortOrder: row.sort_order,
    }));

    const volumeTrends: LabPortalVolumeTrend[] = ((volumeData ?? []) as VolumeTrendRow[]).map((row) => ({
      id: row.id,
      dayLabel: row.day_label,
      labVolume: row.lab_volume,
      radiologyVolume: row.radiology_volume,
      sortOrder: row.sort_order,
    }));

    // QA-464: "today" is the Dubai calendar day (it counted from the device's midnight, and
    // studies scheduled for any later day counted as today).
    const todayKey = clinicTodayKey();
    const isToday = (iso: string | null | undefined) =>
      Boolean(iso) && calendarDayKeyInTimeZone(iso as string, CLINIC_TIME_ZONE) === todayKey;
    const labEquipmentWarnings = equipment.filter((item) => item.department === 'laboratory' && item.status !== 'online').length;
    const imagingEquipmentWarnings = equipment.filter((item) => item.department === 'radiology' && item.status !== 'online').length;
    // Pending = strictly status='pending'. The previous version included
    // 'failed' rows too, which double-counted them across pendingNabidh and
    // failedNabidh and made the "Pending" KPI lie.
    const pendingNabidh = nabidhEvents.filter((event) => event.status === 'pending').length;
    const submittedNabidh = nabidhEvents.filter((event) => event.status === 'submitted').length;
    const failedNabidh = nabidhEvents.filter((event) => event.status === 'failed').length;

    return {
      facility,
      facilityMeta,
      samples,
      rejectedSamples,
      imagingStudies,
      equipment,
      qcRuns,
      maintenanceLogs: maintenanceResult.rows.map((row) => ({
        id: row.id,
        equipmentId: row.equipment_id,
        maintenanceType: row.maintenance_type === 'unscheduled' ? 'unscheduled' : 'scheduled',
        reason: row.reason,
        performedBy: row.performed_by,
        startedAt: row.started_at,
        expectedReturnAt: row.expected_return_at,
        completedAt: row.completed_at,
        notes: row.notes,
        loggedByName: row.logged_by_name,
        completedByName: row.completed_by_name,
      })),
      maintenanceLogsLoaded: maintenanceResult.loaded,
      staff: staffResult.rows.map((row) => ({
        fullName: row.full_name,
        roleLabel: row.role_label,
        isActive: row.is_active,
        memberSince: row.member_since,
        isMe: row.is_me,
      })),
      staffLoaded: staffResult.loaded,
      nabidhEvents,
      settings,
      criticalValues,
      topLabTests: topMetrics.filter((m) => m.category === 'lab_test'),
      topImagingStudies: topMetrics.filter((m) => m.category === 'imaging_study'),
      volumeTrends,
      metrics: {
        labQueue: samples.filter((sample) => sample.status !== 'reviewed').length,
        labOrders: samples.filter((sample) => sample.status === 'ordered').length,
        labResults: samples.filter((sample) => sample.status === 'resulted' || sample.status === 'reviewed').length,
        qualityWarnings: qcRuns.filter((run) => run.status !== 'passed').length,
        imagingQueue: imagingStudies.filter((study) => study.status === 'scanning' || study.status === 'scheduled' || study.status === 'report_pending').length,
        imagingOrders: imagingStudies.filter((study) => study.status === 'ordered').length,
        radiologyReports: imagingStudies.filter((study) => study.status === 'report_pending' || study.status === 'reported').length,
        imagingEquipmentWarnings,
        labEquipmentWarnings,
        nabidhPending: pendingNabidh,
        nabidhSubmitted: submittedNabidh,
        nabidhFailed: failedNabidh,
        criticalUnnotified: criticalValues.filter((c) => c.status === 'pending').length,
        completedToday: samples.filter((sample) => isToday(sample.releasedAt)).length,
        sampleCountToday: samples.filter((sample) => isToday(sample.orderedAt)).length,
        studyCountToday: imagingStudies.filter((study) => study.status !== 'rejected' && isToday(study.scheduledAt)).length,
      },
    };
  }, [memoizedUserId]);
}

/** Same limit as the database (QA-425). */
export const LAB_QC_REVIEW_NOTES_MAX_LENGTH = 1000;

/**
 * QA-425: records the corrective action for a failed QC run, once (the database refuses a
 * second review and empty notes). No row, or no review time, means it was not saved.
 */
export async function reviewLabQcFailure(input: {
  runId: string;
  failureNotes: string;
  action: 'maintenance' | 'replacement';
}): Promise<void> {
  const notes = input.failureNotes.trim();
  if (!notes) throw new Error('Describe the corrective action.');
  if (notes.length > LAB_QC_REVIEW_NOTES_MAX_LENGTH) throw new Error('The notes are too long (1000 characters at most).');
  const { data, error } = await supabase.rpc('lab_review_qc_failure', {
    p_run_id: input.runId,
    p_failure_notes: notes,
    p_action: input.action,
  });
  if (error) throw new Error(error.message || 'The QC review was not saved.');
  const saved = data as { id?: string; reviewed_at?: string | null } | null;
  if (saved?.id !== input.runId || !saved.reviewed_at) throw new Error('The QC review was not saved.');
}

/** Shown when the database returns no saved QC run. */
export const LAB_QC_RUN_NOT_SAVED_MESSAGE = 'The QC run was not saved.';

/**
 * QA-424: logs a QC run. The database saves who logged it and the real time (no run time is
 * sent: it used to be taken from the browser, so a run could be backdated). No row = not saved.
 */
export async function logLabQcRun(input: {
  instrumentName: string;
  department: string;
  lotNumber: string;
  levelLabel: string;
  resultLabel: string;
  status: 'passed' | 'warning' | 'failed';
  resultValue?: number | null;
  targetValue?: number | null;
  sdValue?: number | null;
  unit?: string | null;
}): Promise<void> {
  const { data, error } = await supabase.rpc('lab_log_qc_run', {
    p_instrument_name: input.instrumentName,
    p_department: input.department,
    p_lot_number: input.lotNumber,
    p_level_label: input.levelLabel,
    p_result_label: input.resultLabel,
    p_status: input.status,
    p_result_value: input.resultValue ?? null,
    p_target_value: input.targetValue ?? null,
    p_sd_value: input.sdValue ?? null,
    p_unit: input.unit ?? null,
  });
  if (error) throw new Error(error.message || LAB_QC_RUN_NOT_SAVED_MESSAGE);
  if (!(data as { id?: string } | null)?.id) throw new Error(LAB_QC_RUN_NOT_SAVED_MESSAGE);
}

/** Shown when the database returns no saved study. */
export const LAB_IMAGING_NOT_SAVED_MESSAGE = 'The imaging study was not saved.';

export type LabImagingReportContent = {
  findings?: string | null;
  impression?: string | null;
  recommendations?: string | null;
  reportChecklist?: Record<string, boolean> | null;
};

/**
 * QA-430: moves an imaging study on and saves the report text with it (the reporting
 * buttons sent only the status, so a report was released without what was typed).
 * No returned row = not saved.
 */
export async function setLabImagingStudyStatus(
  studyId: string,
  status: Exclude<ImagingStatus, 'rejected'>,
  reportStatus?: string | null,
  reportContent?: LabImagingReportContent,
): Promise<void> {
  const { data, error } = await supabase.rpc('lab_set_imaging_study_status', {
    p_study_id: studyId,
    p_status: status,
    p_report_status: reportStatus ?? null,
    p_findings: reportContent?.findings ?? null,
    p_impression: reportContent?.impression ?? null,
    p_recommendations: reportContent?.recommendations ?? null,
    p_report_checklist: reportContent?.reportChecklist ?? null,
  });
  if (error) throw new Error(error.message || LAB_IMAGING_NOT_SAVED_MESSAGE);
  if (!(data as { id?: string } | null)?.id) throw new Error(LAB_IMAGING_NOT_SAVED_MESSAGE);
}

/** N normal, H high, L low, HH critical high, LL critical low (same values as the database). */
export type LabResultFlag = 'N' | 'H' | 'L' | 'HH' | 'LL';

/** Shown when the database returns no saved result. */
export const LAB_RESULT_NOT_SAVED_MESSAGE = 'The result was not saved.';

/**
 * QA-415: saves one result through lab_record_item_result, which stores the flag and the
 * category (the old save never did, so a critical result was never "critical"). flag null =
 * the database works it out from the stored reference range. No returned row = not saved.
 * QA-608 (B-L03): with equipmentId (an id, or null for none) it also records the instrument
 * the result ran on; without it the saved instrument is kept.
 */
export async function recordLabItemResult(input: {
  itemId: string;
  resultValue: string;
  resultUnit: string | null;
  flag: LabResultFlag | null;
  equipmentId?: string | null;
}): Promise<void> {
  const value = input.resultValue.trim();
  if (!value) throw new Error('Enter a result value.');
  const { data, error } = await supabase.rpc('lab_record_item_result', {
    target_item_id: input.itemId,
    result_value: value,
    result_unit: input.resultUnit,
    result_flag: input.flag,
    ...(input.equipmentId !== undefined ? { p_equipment_id: input.equipmentId } : {}),
  });
  if (error) throw new Error(error.message || LAB_RESULT_NOT_SAVED_MESSAGE);
  const saved = data as { id?: string; status?: string } | null;
  if (saved?.id !== input.itemId || saved.status !== 'resulted') throw new Error(LAB_RESULT_NOT_SAVED_MESSAGE);
}

/** Shown when the database returns no changed order: the sample was not marked collected. */
export const LAB_SAMPLE_NOT_COLLECTED_MESSAGE = 'The sample was not marked as collected.';

/**
 * QA-408: what "Accept Order" really did: take the order for this lab (lab_claim_order) and
 * mark its sample collected now (lab_confirm_specimen, which sets the collection time).
 * Each step returns the order; no row, or a status other than "collected", means it was not saved.
 */
export async function markLabSampleCollected(orderId: string): Promise<void> {
  const claimed = await supabase.rpc('lab_claim_order', { target_order_id: orderId });
  if (claimed.error) throw new Error(claimed.error.message || LAB_SAMPLE_NOT_COLLECTED_MESSAGE);
  if ((claimed.data as { id?: string } | null)?.id !== orderId) throw new Error(LAB_SAMPLE_NOT_COLLECTED_MESSAGE);

  const confirmed = await supabase.rpc('lab_confirm_specimen', { target_order_id: orderId });
  if (confirmed.error) throw new Error(confirmed.error.message || LAB_SAMPLE_NOT_COLLECTED_MESSAGE);
  const row = confirmed.data as { id?: string; status?: string } | null;
  if (row?.id !== orderId || row.status !== 'collected') throw new Error(LAB_SAMPLE_NOT_COLLECTED_MESSAGE);
}

/** Same limit as the database (QA-406). */
export const LAB_REJECT_REASON_MAX_LENGTH = 500;

/**
 * QA-406: rejects (soft-deletes) an order that has no results yet. The reason is
 * required: the old "No reason provided" default is gone, and the database refuses
 * an order with results. The database raises when nothing was changed.
 */
export async function rejectLabOrder(orderId: string, reason: string): Promise<void> {
  const trimmed = reason.trim();
  if (!trimmed) throw new Error('Give a reason for rejecting this order.');
  if (trimmed.length > LAB_REJECT_REASON_MAX_LENGTH) {
    throw new Error('The reason is too long (500 characters at most).');
  }
  const { error } = await supabase.rpc('lab_reject_order', {
    target_order_id: orderId,
    rejection_reason: trimmed,
  });
  if (error) throw new Error(error.message || 'The order was not rejected.');
}

/** Shown when the database returns no rejected study. */
export const LAB_IMAGING_NOT_REJECTED_MESSAGE = 'The imaging order was not rejected.';

/**
 * QA-433: rejects a new imaging order with a required reason (it saved "No reason
 * provided" when the prompt was empty). No returned row = not rejected.
 */
export async function rejectLabImagingStudy(studyId: string, reason: string): Promise<void> {
  const trimmed = reason.trim();
  if (!trimmed) throw new Error('Give a reason for rejecting this imaging order.');
  if (trimmed.length > LAB_REJECT_REASON_MAX_LENGTH) {
    throw new Error('The reason is too long (500 characters at most).');
  }
  const { data, error } = await supabase.rpc('lab_reject_imaging_study', {
    p_study_id: studyId,
    p_rejection_reason: trimmed,
  });
  if (error) throw new Error(error.message || LAB_IMAGING_NOT_REJECTED_MESSAGE);
  if (!(data as { id?: string } | null)?.id) throw new Error(LAB_IMAGING_NOT_REJECTED_MESSAGE);
}

/** Same limits as lab_log_maintenance (QA-440). */
export const LAB_MAINTENANCE_REASON_MAX_LENGTH = 500;
export const LAB_MAINTENANCE_PERFORMED_BY_MAX_LENGTH = 100;
export const LAB_MAINTENANCE_NOTES_MAX_LENGTH = 1000;
export const LAB_MAINTENANCE_NOT_SAVED_MESSAGE = 'The maintenance was not saved.';

/**
 * QA-440: logs maintenance (scheduled or unscheduled, reason required, limits as the
 * database). No returned log = not saved.
 */
export async function logLabMaintenance(input: {
  equipmentId: string;
  maintenanceType: 'scheduled' | 'unscheduled';
  reason: string;
  performedBy?: string | null;
  expectedReturnAt?: string | null;
  notes?: string | null;
}): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('Maintenance reason is required.');
  if (reason.length > LAB_MAINTENANCE_REASON_MAX_LENGTH) throw new Error('The reason is too long (500 characters at most).');
  const { data, error } = await supabase.rpc('lab_log_maintenance', {
    p_equipment_id: input.equipmentId,
    p_maintenance_type: input.maintenanceType,
    p_reason: reason,
    p_performed_by: input.performedBy?.trim() || null,
    p_expected_return_at: input.expectedReturnAt ?? null,
    p_notes: input.notes?.trim() || null,
  });
  if (error) throw new Error(error.message || LAB_MAINTENANCE_NOT_SAVED_MESSAGE);
  if (!(data as { id?: string } | null)?.id) throw new Error(LAB_MAINTENANCE_NOT_SAVED_MESSAGE);
}

/** Shown when the database returns no instrument: it is not back online. */
export const LAB_EQUIPMENT_NOT_ONLINE_MESSAGE = 'The instrument was not brought back online.';

/**
 * QA-439: brings an instrument back online. The database refuses unless a QC run of that
 * instrument passed after it went out of use, and records who did it. No row = not saved.
 */
export async function markLabEquipmentOnline(equipmentId: string, notes?: string | null): Promise<void> {
  const { data, error } = await supabase.rpc('lab_mark_equipment_online', {
    p_equipment_id: equipmentId,
    p_notes: notes?.trim() || null,
  });
  if (error) throw new Error(error.message || LAB_EQUIPMENT_NOT_ONLINE_MESSAGE);
  if (!(data as { id?: string } | null)?.id) throw new Error(LAB_EQUIPMENT_NOT_ONLINE_MESSAGE);
}

/** Shown when the database returns no row: nothing was released. */
export const LAB_ORDER_NOT_RELEASED_MESSAGE = 'The order was not released.';

/**
 * QA-396: releases an order's results to the patient (the database notifies the
 * patient once). The database refuses while a critical value on the order is still
 * pending. It returns the order; no row, or no release time, means nothing was released.
 */
export async function releaseLabOrder(orderId: string): Promise<void> {
  const { data, error } = await supabase.rpc('lab_release_order', { target_order_id: orderId });
  if (error) throw new Error(error.message || LAB_ORDER_NOT_RELEASED_MESSAGE);
  const saved = data as { id?: string; results_released_at?: string | null } | null;
  if (!saved || saved.id !== orderId || !saved.results_released_at) {
    throw new Error(LAB_ORDER_NOT_RELEASED_MESSAGE);
  }
}

/** Same limit as the database (QA-383). */
export const LAB_CRITICAL_NOTIFIED_TO_MAX_LENGTH = 200;

/** Shown when the database returns no row: nothing was saved. */
export const LAB_CRITICAL_VALUE_NOT_SAVED_MESSAGE = 'The critical value notification was not saved.';

/**
 * QA-383: "Mark Doctor Notified" updated lab_portal_critical_values directly. The table
 * is read-only for lab staff, so 0 rows changed, no error came back and nothing was
 * saved. The database function now checks the lab membership, allows pending -> notified
 * once, requires who was told and records who / when. It returns the updated row;
 * no row means nothing was saved.
 */
export async function markLabCriticalValueNotified(criticalValueId: string, notifiedTo: string): Promise<void> {
  const who = notifiedTo.trim();
  if (!who) {
    throw new Error('Say who was told about this critical value.');
  }
  if (who.length > LAB_CRITICAL_NOTIFIED_TO_MAX_LENGTH) {
    throw new Error('The name is too long (200 characters at most).');
  }
  const { data, error } = await supabase.rpc('lab_mark_critical_value_notified', {
    p_critical_value_id: criticalValueId,
    p_notified_to: who,
  });
  if (error) throw new Error(error.message || LAB_CRITICAL_VALUE_NOT_SAVED_MESSAGE);
  const saved = data as { id?: string; status?: string } | null;
  if (!saved || saved.id !== criticalValueId || saved.status !== 'notified') {
    throw new Error(LAB_CRITICAL_VALUE_NOT_SAVED_MESSAGE);
  }
}

export function useLabOpsActions(onChange: () => void) {
  // QA-420: the unchecked claimSample / confirmSpecimen / startProcessing / saveItemResult
  // actions were removed (no page used them any more; they threw raw errors, did not check the
  // returned row, and saveItemResult saved results without a flag). Use markSampleCollected
  // (QA-408) and recordItemResult (QA-415).
  const releaseOrder = useCallback(
    async (orderId: string) => {
      await releaseLabOrder(orderId);
      onChange();
    },
    [onChange],
  );

  // QA-445: markNabidhSubmitted / markNabidhSubmittedBulk removed. They marked events as
  // submitted to NABIDH without sending anything; only the server records a submission now.

  /**
   * Advance an imaging study's lifecycle status (e.g. report_pending →
   * reported → released). Used by the radiology reporting workspace's
   * Save Draft / Submit Preliminary / Verify & Sign buttons.
   */
  const setImagingStudyStatus = useCallback(
    async (
      studyId: string,
      status: Exclude<ImagingStatus, 'rejected'>,
      reportStatus?: string | null,
      reportContent?: LabImagingReportContent,
    ) => {
      await setLabImagingStudyStatus(studyId, status, reportStatus, reportContent);
      onChange();
    },
    [onChange],
  );

  const rejectImagingStudy = useCallback(
    async (studyId: string, reason: string) => {
      await rejectLabImagingStudy(studyId, reason);
      onChange();
    },
    [onChange],
  );

  /**
   * Soft-delete a lab order via lab_reject_order (SECURITY DEFINER with
   * membership + assignment checks). Never hard-delete clinical records.
   */
  const rejectOrder = useCallback(
    async (orderId: string, reason: string) => {
      await rejectLabOrder(orderId, reason);
      onChange();
    },
    [onChange],
  );

  const logQcRun = useCallback(
    async (input: {
      instrumentName: string;
      department: string;
      lotNumber: string;
      levelLabel: string;
      resultLabel: string;
      status: 'passed' | 'warning' | 'failed';
      resultValue?: number | null;
      targetValue?: number | null;
      sdValue?: number | null;
      unit?: string | null;
    }) => {
      await logLabQcRun(input);
      onChange();
    },
    [onChange],
  );

  const reviewQcFailure = useCallback(
    async (input: {
      runId: string;
      failureNotes: string;
      action: 'maintenance' | 'replacement';
    }) => {
      await reviewLabQcFailure(input);
      onChange();
    },
    [onChange],
  );

  const logMaintenance = useCallback(
    async (input: {
      equipmentId: string;
      maintenanceType: 'scheduled' | 'unscheduled';
      reason: string;
      performedBy?: string | null;
      expectedReturnAt?: string | null;
      notes?: string | null;
    }) => {
      await logLabMaintenance(input);
      onChange();
    },
    [onChange],
  );

  const markEquipmentOnline = useCallback(
    async (equipmentId: string, notes?: string | null) => {
      await markLabEquipmentOnline(equipmentId, notes);
      onChange();
    },
    [onChange],
  );

  /** QA-415: see recordLabItemResult. */
  const recordItemResult = useCallback(
    async (input: Parameters<typeof recordLabItemResult>[0]) => {
      await recordLabItemResult(input);
    },
    [],
  );

  /** QA-408: see markLabSampleCollected. */
  const markSampleCollected = useCallback(
    async (orderId: string) => {
      await markLabSampleCollected(orderId);
      onChange();
    },
    [onChange],
  );

  /** QA-383: saved by the database function; see markLabCriticalValueNotified. */
  const markCriticalValueNotified = useCallback(
    async (criticalValueId: string, notifiedTo: string) => {
      await markLabCriticalValueNotified(criticalValueId, notifiedTo);
      onChange();
    },
    [onChange],
  );

  return useMemo(
    () => ({
      markSampleCollected,
      recordItemResult,
      releaseOrder,
      rejectOrder,
      logQcRun,
      reviewQcFailure,
      logMaintenance,
      markEquipmentOnline,
      markCriticalValueNotified,
      setImagingStudyStatus,
      rejectImagingStudy,
    }),
    [
      markSampleCollected,
      recordItemResult,
      releaseOrder,
      rejectOrder,
      logQcRun,
      reviewQcFailure,
      logMaintenance,
      markEquipmentOnline,
      markCriticalValueNotified,
      setImagingStudyStatus,
      rejectImagingStudy,
    ],
  );
}
