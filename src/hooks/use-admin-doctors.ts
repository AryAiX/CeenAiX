import { supabase } from '../lib/supabase';
import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';
import { useQuery } from './use-query';

/** Licence groups worked out by the database by Dubai date (QA-476). */
export const ADMIN_DOCTOR_LICENCE_GROUPS = ['pending', 'active', 'expiring', 'expired', 'blocked'] as const;
export type AdminDoctorLicenceGroup = (typeof ADMIN_DOCTOR_LICENCE_GROUPS)[number];

/** One real doctor as admin_list_doctors_page returns it. */
export interface AdminDoctorListRow extends Record<string, unknown> {
  user_id: string;
  full_name: string;
  email: string | null;
  account_status: string | null;
  specialization: string | null;
  license_number: string | null;
  dha_status: 'pending' | 'active' | 'expired' | 'suspended' | 'rejected';
  license_expiry: string | null;
  dha_verification_evidence: string | null;
  dha_verified_at: string | null;
  verified_by_name: string | null;
  dha_license_verified: boolean;
  clinics: string | null;
  licence_group: AdminDoctorLicenceGroup;
}

export type AdminDoctorCounts = Record<'all' | AdminDoctorLicenceGroup, number>;

const EMPTY_COUNTS: AdminDoctorCounts = { all: 0, pending: 0, active: 0, expiring: 0, expired: 0, blocked: 0 };

/**
 * QA-476: real doctors for /admin/doctors (the page listed made-up example doctors),
 * 50 at a time, searched on the server, with the count per licence group.
 */
export function useAdminDoctorList({
  search,
  licence = null,
  specialty = null,
}: {
  search: string;
  licence?: AdminDoctorLicenceGroup | null;
  specialty?: string | null;
}) {
  const term = normalizeAdminSearch(search);
  const list = useAdminPagedList<AdminDoctorListRow>(
    'admin_list_doctors_page',
    { p_search: term || null, p_licence: licence, p_specialty: specialty },
    'user_id'
  );
  const counts = { ...EMPTY_COUNTS, ...((list.extra.counts as Partial<AdminDoctorCounts> | undefined) ?? {}) };
  const specialties = Array.isArray(list.extra.specialties) ? (list.extra.specialties as string[]) : [];
  return { ...list, counts, specialties };
}

/**
 * QA-477: licence counts for the whole platform (the Doctors page banners and tiles were
 * made up: "auto-suspended", "reminders not sent", an 8% fee, a rating, "active now").
 */
export function useAdminDoctorSummary() {
  return useQuery<AdminDoctorCounts>(async () => {
    const { data, error } = await supabase.rpc('admin_list_doctors_page', {
      p_search: null,
      p_licence: null,
      p_specialty: null,
      p_limit: 1,
      p_offset: 0,
    });
    if (error) throw error;
    const counts = ((data ?? {}) as { counts?: Partial<AdminDoctorCounts> }).counts ?? {};
    return { ...EMPTY_COUNTS, ...counts };
  }, []);
}
