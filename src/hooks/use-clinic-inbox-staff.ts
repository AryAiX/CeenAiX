import { supabase } from '../lib/supabase';
import { useQuery } from './use-query';

export interface ClinicInboxStaffMember {
  userId: string;
  fullName: string | null;
  portalRole: 'clinic_admin' | 'clinic_manager' | 'clinic_receptionist';
}

interface StaffRow {
  user_id: string;
  full_name: string | null;
  portal_role: ClinicInboxStaffMember['portalRole'];
}

/** CLN-06: active staff of the signed-in user's clinic, for assigning shared inbox threads. */
export const useClinicInboxStaff = (enabled: boolean) =>
  useQuery<ClinicInboxStaffMember[]>(async () => {
    if (!enabled) return [];
    const { data, error } = await supabase.rpc('clinic_inbox_staff');
    if (error) throw error;
    return ((data ?? []) as StaffRow[]).map((row) => ({
      userId: row.user_id,
      fullName: row.full_name,
      portalRole: row.portal_role,
    }));
  }, [enabled]);
