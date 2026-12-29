import { toBookedValueReport, type BookedValueDays, type BookedValueReport } from '../lib/booked-value';
import { supabase } from '../lib/supabase';
import { useQuery } from './use-query';

/** QA-637: booked value (not payments) of a period: the whole platform, or the signed-in doctor. */
export function useBookedValue(scope: 'admin' | 'doctor', days: BookedValueDays) {
  return useQuery<BookedValueReport>(async () => {
    const { data, error } = await supabase.rpc(scope === 'admin' ? 'admin_booked_value' : 'doctor_booked_value', { p_days: days });
    if (error) throw error;
    return toBookedValueReport(data);
  }, [scope, days]);
}
