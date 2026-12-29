import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * QA-602 (B-P04): new prescriptions for the pharmacy, live (Supabase Realtime).
 *
 * Listens for new dispensing tasks of this pharmacy (organization_id filter; row level security
 * sends only rows the person may read) and counts the prescriptions that are not in the list on
 * screen yet. A prescription leaves the count once the list has it (after "Refresh" or the
 * page's own 60-second refresh).
 */
export function usePharmacyLiveQueue(organizationId: string | null | undefined, shownPrescriptionIds: readonly string[]) {
  const [arrived, setArrived] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setArrived(new Set());
    if (!organizationId) return;
    const channel = supabase
      .channel(`pharmacy-queue:${organizationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'pharmacy_dispensing_tasks',
          filter: `organization_id=eq.${organizationId}`,
        },
        (payload) => {
          const row = payload.new as {
            organization_id?: string | null;
            prescription_id?: string | null;
            external_ref?: string | null;
            id?: string;
          };
          if (row.organization_id && row.organization_id !== organizationId) return;
          // the same key the list uses for a prescription (prescription id, else the external reference)
          const key = row.prescription_id ?? row.external_ref ?? row.id;
          if (!key) return;
          setArrived((current) => (current.has(key) ? current : new Set([...current, key])));
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [organizationId]);

  const shown = useMemo(() => new Set(shownPrescriptionIds), [shownPrescriptionIds]);
  const newCount = useMemo(() => [...arrived].filter((id) => !shown.has(id)).length, [arrived, shown]);
  return { newCount };
}
