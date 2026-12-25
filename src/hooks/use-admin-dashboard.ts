import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from './use-query';
import type {
  AdminAiAnalyticsPayload,
  AdminAiDashboardPayload,
  AdminAuditEventRow,
  AdminDashboardPayload,
  AdminDoctorRow,
  AdminIncident,
  AdminInsurancePartnerRow,
  AdminMetricsPayload,
  AdminPatientRow,
  AdminSystemHealthPayload,
  AdminUserRow,
  FeatureFlag,
  InsurancePlan,
  Organization,
  OrganizationStatus,
  PlatformSetting,
  UserRole,
} from '../types';
import type {
  AdminClinicDoctorRecord,
  AdminClinicRecord,
  AdminOnboardClinicInput,
  AdminOnboardClinicResult,
  AdminUnlinkedDoctorRecord,
} from '../types/admin-clinics';

/**
 * Admin platform metrics — aggregate counts powering /admin/dashboard.
 */
export function useAdminMetrics() {
  return useQuery<AdminMetricsPayload | null>(async () => {
    const { data, error } = await supabase.rpc('admin_get_metrics');
    if (error) {
      throw error;
    }
    return (data as AdminMetricsPayload | null) ?? null;
  }, []);
}

export interface UseAdminUsersArgs {
  search?: string;
  role?: string | null;
  limit?: number;
}

/**
 * Global users directory for /admin/users.
 */
export function useAdminUsers({ search = '', role = null, limit = 50 }: UseAdminUsersArgs = {}) {
  return useQuery<AdminUserRow[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_users', {
      search_text: search || null,
      filter_role: role,
      max_rows: limit,
    });
    if (error) {
      throw error;
    }
    return (data as AdminUserRow[]) ?? [];
  }, [search, role ?? '', limit]);
}

/**
 * Organizations registered on the platform (hospitals, clinics, labs, pharmacies).
 */
export function useAdminOrganizations() {
  return useQuery<Organization[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_organizations');
    if (error) {
      throw error;
    }
    return (data as Organization[]) ?? [];
  }, []);
}

export type AdminAccountStatus = 'active' | 'suspended';

export interface AdminUserAccountCounts {
  all: number;
  active: number;
  suspended: number;
  /** Since the first day of this month, Dubai time. */
  new_this_month: number;
  signed_in_30d: number;
}

/** QA-505: real account counts for one role (the Patients tiles were seeded example figures). */
export function useAdminUserAccountCounts(role: string | null) {
  return useQuery<AdminUserAccountCounts>(async () => {
    const { data, error } = await supabase.rpc('admin_user_account_counts', { p_role: role });
    if (error) throw error;
    const counts = (data ?? {}) as Partial<AdminUserAccountCounts>;
    return {
      all: Number(counts.all ?? 0),
      active: Number(counts.active ?? 0),
      suspended: Number(counts.suspended ?? 0),
      new_this_month: Number(counts.new_this_month ?? 0),
      signed_in_30d: Number(counts.signed_in_30d ?? 0),
    };
  }, [role]);
}

/** Users shown per page on /admin/users (QA-473). */
export const ADMIN_USERS_PAGE_SIZE = 50;

/** Collapse extra spaces so "  Sara   Ali " searches for "Sara Ali" (QA-473). */
export const normalizeAdminUserSearch = (value: string) => value.trim().replace(/\s+/g, ' ');

export interface AdminUserDirectory {
  rows: AdminUserRow[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  loadMore: () => void;
  /** Reload the users already shown (after a change), keeping how many are shown. */
  refetch: () => void;
}

const fetchAdminUsersPage = async (
  search: string,
  role: string | null,
  limit: number,
  offset: number,
  status: AdminAccountStatus | null = null
) => {
  // QA-505: with an account status filter, the status-aware page function is used.
  const { data, error } = status
    ? await supabase.rpc('admin_list_users_by_status_page', {
        p_search: search || null,
        p_role: role || null,
        p_status: status,
        p_limit: limit,
        p_offset: offset,
      })
    : await supabase.rpc('admin_list_users_page', {
        p_search: search || null,
        p_role: role || null,
        p_limit: limit,
        p_offset: offset,
      });
  if (error) throw error;
  const payload = (data ?? {}) as { total?: number; rows?: AdminUserRow[] };
  return { total: Number(payload.total ?? 0), rows: payload.rows ?? [] };
};

/**
 * QA-473: every user, searched on the server, 50 at a time. The admin frame used to
 * load only the newest 120 users and the page searched inside those.
 */
export function useAdminUserDirectory({
  search,
  role = null,
  status = null,
}: {
  search: string;
  role?: string | null;
  /** QA-505: only active or only suspended accounts. */
  status?: AdminAccountStatus | null;
}): AdminUserDirectory {
  const term = normalizeAdminUserSearch(search);
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const shownRef = useRef(0);
  const lastQueryRef = useRef<string | null>(null);

  useEffect(() => {
    shownRef.current = rows.length;
  }, [rows.length]);

  // First page for a new search; after a refetch, the same number of rows as shown.
  useEffect(() => {
    const requestId = ++requestRef.current;
    const query = `${role ?? ''}\u0000${status ?? ''}\u0000${term}`;
    const sameQuery = lastQueryRef.current === query;
    lastQueryRef.current = query;
    const keep = sameQuery ? Math.max(shownRef.current, ADMIN_USERS_PAGE_SIZE) : ADMIN_USERS_PAGE_SIZE;
    setLoading(true);
    setError(null);
    const load = async () => {
      try {
        const collected: AdminUserRow[] = [];
        let count = 0;
        while (collected.length < keep) {
          const page = await fetchAdminUsersPage(term, role, Math.min(keep - collected.length, 200), collected.length, status);
          count = page.total;
          collected.push(...page.rows);
          if (page.rows.length === 0 || collected.length >= page.total) break;
        }
        if (requestId !== requestRef.current) return;
        setRows(collected);
        setTotal(count);
      } catch (caught) {
        if (requestId !== requestRef.current) return;
        console.error('[admin] users failed to load:', caught);
        setError('load_failed');
      } finally {
        if (requestId === requestRef.current) setLoading(false);
      }
    };
    void load();
  }, [term, role, status, reloadKey]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || rows.length >= total) return;
    const requestId = requestRef.current;
    setLoadingMore(true);
    void fetchAdminUsersPage(term, role, ADMIN_USERS_PAGE_SIZE, rows.length, status)
      .then((page) => {
        if (requestId !== requestRef.current) return;
        setRows((current) => {
          const seen = new Set(current.map((row) => row.user_id));
          return [...current, ...page.rows.filter((row) => !seen.has(row.user_id))];
        });
        setTotal(page.total);
      })
      .catch((caught) => {
        if (requestId !== requestRef.current) return;
        console.error('[admin] more users failed to load:', caught);
        setError('load_failed');
      })
      .finally(() => {
        if (requestId === requestRef.current) setLoadingMore(false);
      });
  }, [loading, loadingMore, rows.length, total, term, role, status]);

  const refetch = useCallback(() => setReloadKey((key) => key + 1), []);

  return { rows, total, loading, loadingMore, error, loadMore, refetch };
}

export interface CreateOrganizationInput {
  name: string;
  kind: 'hospital' | 'clinic' | 'lab' | 'pharmacy' | 'insurance';
  city?: string | null;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  notes?: string | null;
  slug?: string | null;
  status?: 'active' | 'suspended' | 'pending' | 'archived';
  seatsAllocated?: number;
}

/**
 * Insert a new organization via the admin_create_organization RPC.
 * Returns the created row so the caller can refresh local lists.
 */
export async function createOrganization(input: CreateOrganizationInput): Promise<Organization> {
  const { data, error } = await supabase.rpc('admin_create_organization', {
    in_name: input.name,
    in_kind: input.kind,
    in_city: input.city ?? null,
    in_primary_contact_name: input.primaryContactName ?? null,
    in_primary_contact_email: input.primaryContactEmail ?? null,
    in_notes: input.notes ?? null,
    in_slug: input.slug ?? null,
    in_status: input.status ?? 'pending',
    in_seats_allocated: input.seatsAllocated ?? 0,
  });
  if (error) {
    throw error;
  }
  // QA-490: an answer without the new organization means nothing was saved.
  const created = data as Organization | null;
  if (!created?.id) throw new AdminChangeNotSavedError();
  return created;
}

/**
 * QA-484: change an organization's status with a required reason; the database writes
 * the audit log. Nothing on the admin side could activate a new (pending) organization.
 */
export async function updateOrganizationStatus(
  orgId: string,
  status: OrganizationStatus,
  reason: string
): Promise<Organization> {
  const { data, error } = await supabase.rpc('admin_update_organization_status', {
    p_org_id: orgId,
    p_status: status,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  const saved = data as Organization | null;
  if (!saved || saved.id !== orgId) throw new AdminChangeNotSavedError();
  return saved;
}

/** One member of an organization as admin_list_organization_members returns it (QA-485). */
export interface AdminOrganizationMember {
  id: string;
  user_id: string;
  full_name: string;
  email: string | null;
  role: string | null;
  account_status: string | null;
  role_title: string;
  is_primary: boolean;
  starts_at: string;
  ends_at: string | null;
  is_current: boolean;
}

/** QA-485: current and past members of one organization. */
export function useAdminOrganizationMembers(orgId: string) {
  return useQuery<AdminOrganizationMember[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_organization_members', { p_org_id: orgId });
    if (error) throw error;
    return (data as AdminOrganizationMember[] | null) ?? [];
  }, [orgId]);
}

interface OrganizationMemberRow {
  id: string;
  organization_id: string;
  user_id: string;
  ends_at: string | null;
}

/** QA-485: add an existing user (by email) to a pharmacy or insurance organization, with a reason. */
export async function addOrganizationMember(
  orgId: string,
  email: string,
  roleTitle: string,
  reason: string
): Promise<OrganizationMemberRow> {
  const { data, error } = await supabase.rpc('admin_add_organization_member', {
    p_org_id: orgId,
    p_email: email.trim(),
    p_role_title: roleTitle.trim(),
    p_reason: reason.trim(),
  });
  if (error) throw error;
  const saved = data as OrganizationMemberRow | null;
  if (!saved || saved.organization_id !== orgId || saved.ends_at) throw new AdminChangeNotSavedError();
  return saved;
}

/** QA-485: end a membership with a reason; the member loses the organization's portal at once. */
export async function endOrganizationMember(orgId: string, userId: string, reason: string): Promise<void> {
  const { data, error } = await supabase.rpc('admin_end_organization_member', {
    p_org_id: orgId,
    p_user_id: userId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  const saved = data as OrganizationMemberRow | null;
  if (!saved || saved.user_id !== userId || !saved.ends_at) throw new AdminChangeNotSavedError();
}

/**
 * QA-487: current members per organization (the cards showed seats_used, a stored number
 * nothing updates). Same rule as the portal check: ends_at empty or in the future.
 */
export function useAdminOrganizationMemberCounts() {
  return useQuery<Record<string, number>>(async () => {
    const { data, error } = await supabase.rpc('admin_organization_member_counts');
    if (error) throw error;
    const counts: Record<string, number> = {};
    for (const row of (data as Array<{ organization_id: string; active_members: number }> | null) ?? []) {
      counts[row.organization_id] = Number(row.active_members ?? 0);
    }
    return counts;
  }, []);
}

export interface OrganizationDetailsInput {
  name: string;
  city: string;
  contactName: string;
  contactEmail: string;
  notes: string;
}

/** QA-488: edit an organization's name, city, contact and notes; the database writes the audit log. */
export async function updateOrganizationDetails(orgId: string, input: OrganizationDetailsInput): Promise<Organization> {
  const { data, error } = await supabase.rpc('admin_update_organization_details', {
    p_org_id: orgId,
    p_name: input.name.trim(),
    p_city: input.city.trim(),
    p_contact_name: input.contactName.trim(),
    p_contact_email: input.contactEmail.trim(),
    p_notes: input.notes.trim(),
  });
  if (error) throw error;
  const saved = data as Organization | null;
  if (!saved || saved.id !== orgId) throw new AdminChangeNotSavedError();
  return saved;
}

/** Longest reason the database accepts for a role or status change (QA-472). */
export const ADMIN_CHANGE_REASON_MAX_LENGTH = 500;

/** The database answered without the changed user: nothing was saved. */
export class AdminChangeNotSavedError extends Error {
  constructor() {
    super('The change was not saved.');
    this.name = 'AdminChangeNotSavedError';
  }
}

const assertSavedUser = (data: unknown, userId: string) => {
  const saved = data as { user_id?: string } | null;
  if (!saved || saved.user_id !== userId) {
    throw new AdminChangeNotSavedError();
  }
};

/**
 * QA-472: suspend or reactivate with a required reason; the database bans or
 * unbans the login (QA-471) and saves the reason in the audit log.
 */
export async function updateAdminUserAccountStatus(
  userId: string,
  accountStatus: 'active' | 'suspended',
  reason: string
): Promise<void> {
  const { data, error } = await supabase.rpc('admin_update_user_account_status', {
    p_user_id: userId,
    p_account_status: accountStatus,
    p_reason: reason.trim(),
  });
  if (error) {
    throw error;
  }
  assertSavedUser(data, userId);
}

/** QA-472: change a role with a required reason, saved in the audit log. */
export async function updateAdminUserRole(userId: string, role: UserRole, reason: string): Promise<void> {
  const { data, error } = await supabase.rpc('admin_update_user_role', {
    p_user_id: userId,
    p_role: role,
    p_reason: reason.trim(),
  });
  if (error) {
    throw error;
  }
  assertSavedUser(data, userId);
}

export function useAdminInsurancePlans() {
  return useQuery<InsurancePlan[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_insurance_plans');
    if (error) {
      throw error;
    }
    return (data as InsurancePlan[]) ?? [];
  }, []);
}

export interface AdminInsurancePlanInput {
  planId?: string | null;
  name: string;
  providerCompany: string;
  coverageType?: string | null;
  annualLimit?: number | null;
  coPayPercentage?: number | null;
  networkType?: string | null;
  /** QA-639: null when the plan has no tier. */
  tier: string | null;
  isActive: boolean;
}

export async function upsertAdminInsurancePlan(input: AdminInsurancePlanInput): Promise<InsurancePlan> {
  const { data, error } = await supabase.rpc('admin_save_insurance_plan', {
    p_plan_id: input.planId ?? null,
    p_name: input.name,
    p_provider_company: input.providerCompany,
    p_coverage_type: input.coverageType ?? null,
    p_annual_limit: input.annualLimit ?? null,
    p_co_pay_percentage: input.coPayPercentage ?? null,
    p_network_type: input.networkType ?? null,
    p_is_active: input.isActive,
    p_tier: input.tier,
  });
  if (error) {
    throw error;
  }
  // QA-510: the saved plan must come back with what was sent.
  const saved = data as InsurancePlan | null;
  if (
    !saved?.id ||
    (input.planId && saved.id !== input.planId) ||
    saved.name !== input.name.trim() ||
    saved.provider_company !== input.providerCompany.trim() ||
    (saved.tier ?? null) !== input.tier
  ) {
    throw new AdminChangeNotSavedError();
  }
  return saved;
}

/** QA-509: activate or deactivate a plan with a required reason (audited by the database). */
export async function setAdminInsurancePlanActive(planId: string, isActive: boolean, reason: string): Promise<InsurancePlan> {
  const { data, error } = await supabase.rpc('admin_set_insurance_plan_active', {
    p_plan_id: planId,
    p_is_active: isActive,
    p_reason: reason.trim(),
  });
  if (error) {
    throw error;
  }
  const saved = data as InsurancePlan | null;
  if (!saved || saved.id !== planId || saved.is_active !== isActive) throw new AdminChangeNotSavedError();
  return saved;
}

/** QA-509: how many patient insurance records use a plan (shown before deactivating it). */
export async function fetchInsurancePlanPatientCount(planId: string): Promise<number> {
  const { data, error } = await supabase.rpc('admin_insurance_plan_patient_count', { p_plan_id: planId });
  if (error) throw error;
  return Number(data ?? 0);
}

export interface AdminComplianceData {
  incidents: AdminIncident[];
  recentAuditEvents: AdminAuditEventRow[];
  auditEventCount30d: number;
  openIncidentCount: number;
}

/**
 * Incidents register + recent audit events for /admin/compliance.
 */
export function useAdminCompliance() {
  return useQuery<AdminComplianceData>(async () => {
    const [
      { data: incidents, error: incidentsError },
      { data: auditEvents, error: auditError },
      { data: metricsPayload, error: metricsError },
    ] = await Promise.all([
      supabase.rpc('admin_list_incidents'),
      supabase.rpc('admin_list_audit_events', { max_rows: 25 }),
      supabase.rpc('admin_get_metrics'),
    ]);
    if (incidentsError) throw incidentsError;
    if (auditError) throw auditError;
    if (metricsError) throw metricsError;

    const metrics = (metricsPayload as AdminMetricsPayload | null) ?? null;
    const openIncidentCount = (incidents as AdminIncident[] | null)?.filter(
      (incident) => incident.status === 'open' || incident.status === 'investigating'
    ).length ?? 0;

    return {
      incidents: (incidents as AdminIncident[]) ?? [],
      recentAuditEvents: (auditEvents as AdminAuditEventRow[]) ?? [],
      auditEventCount30d: metrics?.compliance.auditEvents30d ?? 0,
      openIncidentCount,
    };
  }, []);
}

/**
 * Latest per-service health snapshot, grouped by category.
 */
export function useAdminSystemHealth() {
  return useQuery<AdminSystemHealthPayload | null>(async () => {
    const { data, error } = await supabase.rpc('admin_get_system_health');
    if (error) {
      throw error;
    }
    return (data as AdminSystemHealthPayload | null) ?? null;
  }, []);
}

/**
 * AI usage / safety analytics for /admin/ai-analytics.
 */
export function useAdminAiAnalytics() {
  return useQuery<AdminAiAnalyticsPayload | null>(async () => {
    const { data, error } = await supabase.rpc('admin_get_ai_analytics');
    if (error) {
      throw error;
    }
    return (data as AdminAiAnalyticsPayload | null) ?? null;
  }, []);
}

export interface AdminDiagnosticsData {
  featureFlags: FeatureFlag[];
  platformSettings: PlatformSetting[];
  metrics: AdminMetricsPayload | null;
}

/**
 * Feature flags + platform settings + system metrics for /admin/diagnostics.
 */
export function useAdminDiagnostics() {
  return useQuery<AdminDiagnosticsData>(async () => {
    const [
      { data: flags, error: flagsError },
      { data: settings, error: settingsError },
      { data: metrics, error: metricsError },
    ] = await Promise.all([
      supabase.rpc('admin_list_feature_flags'),
      supabase.from('platform_settings').select('id, key, value, updated_by, updated_at').order('key'),
      supabase.rpc('admin_get_metrics'),
    ]);
    if (flagsError) throw flagsError;
    if (settingsError) throw settingsError;
    if (metricsError) throw metricsError;

    return {
      featureFlags: (flags as FeatureFlag[]) ?? [],
      platformSettings: (settings as PlatformSetting[]) ?? [],
      metrics: (metrics as AdminMetricsPayload | null) ?? null,
    };
  }, []);
}

/**
 * Comprehensive admin dashboard payload — issues banner, KPIs, portals,
 * live activity, compliance checklist, license alerts, revenue series.
 * Powers /admin/dashboard.
 */
export function useAdminDashboard() {
  return useQuery<AdminDashboardPayload | null>(async () => {
    const { data, error } = await supabase.rpc('admin_get_dashboard');
    if (error) {
      throw error;
    }
    return (data as AdminDashboardPayload | null) ?? null;
  }, []);
}

/**
 * Rich seeded doctor directory — DHA license states, ratings, expiry, flags.
 * Powers /admin/doctors.
 */
export function useAdminDoctorDirectory() {
  return useQuery<AdminDoctorRow[]>(async () => {
    const { data, error } = await supabase.rpc('admin_get_doctor_directory');
    if (error) {
      throw error;
    }
    return (data as AdminDoctorRow[]) ?? [];
  }, []);
}

/**
 * Rich seeded patient directory — insurance, location, risk, flags.
 * Powers /admin/patients.
 */
export function useAdminPatientDirectory() {
  return useQuery<AdminPatientRow[]>(async () => {
    const { data, error } = await supabase.rpc('admin_get_patient_directory');
    if (error) {
      throw error;
    }
    return (data as AdminPatientRow[]) ?? [];
  }, []);
}

/**
 * Insurance partner cards — API health, members, claims, fraud alerts.
 * Powers /admin/insurance.
 */
export function useAdminInsurancePartners() {
  return useQuery<AdminInsurancePartnerRow[]>(async () => {
    const { data, error } = await supabase.rpc('admin_get_insurance_partners');
    if (error) {
      throw error;
    }
    return (data as AdminInsurancePartnerRow[]) ?? [];
  }, []);
}

/**
 * Rich AI analytics payload — usage by language, topic, portal.
 * Powers /admin/ai.
 */
export function useAdminAiDashboard() {
  return useQuery<AdminAiDashboardPayload | null>(async () => {
    const { data, error } = await supabase.rpc('admin_get_ai_dashboard');
    if (error) {
      throw error;
    }
    return (data as AdminAiDashboardPayload | null) ?? null;
  }, []);
}

/**
 * Clinic facilities directory for /admin/clinics.
 */
export function useAdminClinics() {
  return useQuery<AdminClinicRecord[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_clinics');
    if (error) {
      throw error;
    }
    return (data as AdminClinicRecord[]) ?? [];
  }, []);
}

export function useAdminUnlinkedDoctors() {
  return useQuery<AdminUnlinkedDoctorRecord[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_unlinked_doctors');
    if (error) {
      throw error;
    }
    return (data as AdminUnlinkedDoctorRecord[]) ?? [];
  }, []);
}

export async function fetchAdminClinicDoctors(facilityId: string): Promise<AdminClinicDoctorRecord[]> {
  const { data, error } = await supabase.rpc('admin_get_clinic_doctors', {
    p_facility_id: facilityId,
  });
  if (error) {
    throw error;
  }
  return (data as AdminClinicDoctorRecord[]) ?? [];
}

export async function onboardClinic(input: AdminOnboardClinicInput): Promise<AdminOnboardClinicResult> {
  const { data, error } = await supabase.rpc('admin_onboard_clinic', {
    p_name_en: input.name_en,
    p_name_ar: input.name_ar ?? null,
    p_address: input.address ?? null,
    p_city: input.city ?? 'Dubai',
    p_phone: input.phone ?? null,
    p_email: input.email ?? null,
    p_license_number: input.license_number ?? null,
    p_admin_email: input.admin_email ?? null,
    p_admin_name: input.admin_name ?? null,
    p_organization_name: input.organization_name ?? null,
  });
  if (error) {
    throw error;
  }
  return data as AdminOnboardClinicResult;
}

/** QA-494: suspend or reactivate a clinic with a required reason, saved in the audit log. */
export async function setClinicStatus(facilityId: string, isActive: boolean, reason: string) {
  const { data, error } = await supabase.rpc('admin_set_clinic_status', {
    p_facility_id: facilityId,
    p_is_active: isActive,
    p_reason: reason.trim(),
  });
  if (error) {
    throw error;
  }
  const saved = data as { success?: boolean; is_active?: boolean } | null;
  if (!saved?.success || saved.is_active !== isActive) throw new AdminChangeNotSavedError();
  return saved as { success: boolean; is_active: boolean };
}

/** QA-494: link a doctor to a clinic with a required reason, saved in the audit log. */
export async function linkDoctorToClinic(facilityId: string, doctorUserId: string, reason: string) {
  const { data, error } = await supabase.rpc('admin_link_doctor_to_clinic', {
    p_facility_id: facilityId,
    p_doctor_user_id: doctorUserId,
    p_reason: reason.trim(),
  });
  if (error) {
    throw error;
  }
  const saved = data as { success?: boolean; staff_id?: string } | null;
  if (!saved?.success || !saved.staff_id) throw new AdminChangeNotSavedError();
  return saved as { success: boolean; staff_id: string };
}

export interface AdminRecordIncidentInput {
  title: string;
  summary: string;
  severity: AdminIncident['severity'];
  /** ISO time; null for now. */
  detectedAt: string | null;
  affectedRecords: number;
  regulatorReported: boolean;
}

/** QA-502: record an incident (audited by the database). */
export async function recordIncident(input: AdminRecordIncidentInput) {
  const { data, error } = await supabase.rpc('admin_record_incident', {
    p_title: input.title.trim(),
    p_summary: input.summary.trim(),
    p_severity: input.severity,
    p_detected_at: input.detectedAt,
    p_affected_records: input.affectedRecords,
    p_regulator_reported: input.regulatorReported,
  });
  if (error) throw error;
  const saved = data as AdminIncident | null;
  if (!saved?.id || saved.title !== input.title.trim() || saved.status !== 'open') throw new AdminChangeNotSavedError();
  return saved;
}

/** QA-502: change an incident's status (and whether it was reported to the regulator) with a reason. */
export async function updateIncident(
  incidentId: string,
  status: AdminIncident['status'],
  reason: string,
  regulatorReported: boolean
) {
  const { data, error } = await supabase.rpc('admin_update_incident', {
    p_incident_id: incidentId,
    p_status: status,
    p_reason: reason.trim(),
    p_regulator_reported: regulatorReported,
  });
  if (error) throw error;
  const saved = data as AdminIncident | null;
  if (!saved || saved.id !== incidentId || saved.status !== status || saved.regulator_reported !== regulatorReported) {
    throw new AdminChangeNotSavedError();
  }
  return saved;
}

/** QA-513: real AI chat counts (sessions, questions, replies, ratings); no message text. */
export interface AdminAiUsage {
  sessions_today: number;
  sessions_7d: number;
  sessions_30d: number;
  signed_in_30d: number;
  guest_30d: number;
  questions_30d: number;
  replies_30d: number;
  helpful_30d: number;
  not_helpful_30d: number;
}

export function useAdminAiUsage() {
  return useQuery<AdminAiUsage>(async () => {
    const { data, error } = await supabase.rpc('admin_get_ai_usage');
    if (error) throw error;
    const raw = (data ?? {}) as Partial<Record<keyof AdminAiUsage, number>>;
    const n = (key: keyof AdminAiUsage) => Number(raw[key] ?? 0);
    return {
      sessions_today: n('sessions_today'),
      sessions_7d: n('sessions_7d'),
      sessions_30d: n('sessions_30d'),
      signed_in_30d: n('signed_in_30d'),
      guest_30d: n('guest_30d'),
      questions_30d: n('questions_30d'),
      replies_30d: n('replies_30d'),
      helpful_30d: n('helpful_30d'),
      not_helpful_30d: n('not_helpful_30d'),
    };
  }, []);
}
