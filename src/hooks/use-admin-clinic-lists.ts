import type { AdminClinicRecord, AdminUnlinkedDoctorRecord } from '../types';
import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';

export type AdminClinicListRow = AdminClinicRecord & Record<string, unknown>;
export type AdminUnlinkedDoctorListRow = AdminUnlinkedDoctorRecord & Record<string, unknown>;

/** QA-497: clinics for /admin/clinics, 50 at a time, searched on the server (the page loaded every clinic). */
export function useAdminClinicList(search: string) {
  const term = normalizeAdminSearch(search);
  return useAdminPagedList<AdminClinicListRow>('admin_list_clinics_page', { p_search: term || null }, 'facility_id');
}

/** QA-497: doctors without a clinic for the "link a doctor" picker, 50 at a time, searched on the server. */
export function useAdminUnlinkedDoctorList(search: string) {
  const term = normalizeAdminSearch(search);
  return useAdminPagedList<AdminUnlinkedDoctorListRow>(
    'admin_list_unlinked_doctors_page',
    { p_search: term || null },
    'doctor_user_id'
  );
}
