import { supabase } from '../lib/supabase';
import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';
import { useQuery } from './use-query';

/** One clinic or lab as admin_list_nabidh_page returns it (no patient details or error texts). */
export interface AdminNabidhRow extends Record<string, unknown> {
  kind: 'clinic' | 'lab';
  id: string;
  name: string;
  /** Clinics only: whether the clinic sends to NABIDH. */
  enabled: boolean | null;
  credentials_expiry: string | null;
  queued: number;
  blocked: number;
  failed: number;
  pending: number;
  sent_today: number;
  accepted: number;
  last_failed_at: string | null;
}

export interface AdminNabidhTotals {
  clinics: number;
  clinics_enabled: number;
  labs: number;
  queued: number;
  blocked: number;
  failed: number;
  pending: number;
  sent_today: number;
}

/** QA-519: real NABIDH records for every clinic and lab, 50 at a time, places with problems first. */
export function useAdminNabidhList(search: string) {
  const term = normalizeAdminSearch(search);
  const list = useAdminPagedList<AdminNabidhRow>('admin_list_nabidh_page', { p_search: term || null }, 'id');
  const raw = (list.extra.totals as Partial<AdminNabidhTotals> | undefined) ?? {};
  const n = (key: keyof AdminNabidhTotals) => Number(raw[key] ?? 0);
  const totals: AdminNabidhTotals = {
    clinics: n('clinics'),
    clinics_enabled: n('clinics_enabled'),
    labs: n('labs'),
    queued: n('queued'),
    blocked: n('blocked'),
    failed: n('failed'),
    pending: n('pending'),
    sent_today: n('sent_today'),
  };
  return { ...list, totals };
}

/** QA-527: only the NABIDH totals (for the dashboard), without loading the list. */
export function useAdminNabidhTotals() {
  return useQuery<AdminNabidhTotals>(async () => {
    const { data, error } = await supabase.rpc('admin_list_nabidh_page', { p_search: null, p_limit: 1, p_offset: 0 });
    if (error) throw error;
    const raw = ((data ?? {}) as { totals?: Partial<AdminNabidhTotals> }).totals ?? {};
    const n = (key: keyof AdminNabidhTotals) => Number(raw[key] ?? 0);
    return {
      clinics: n('clinics'),
      clinics_enabled: n('clinics_enabled'),
      labs: n('labs'),
      queued: n('queued'),
      blocked: n('blocked'),
      failed: n('failed'),
      pending: n('pending'),
      sent_today: n('sent_today'),
    };
  }, []);
}
