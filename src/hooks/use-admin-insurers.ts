import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';

/** One real insurer as admin_list_insurers_page returns it (no patient or claim details). */
export interface AdminInsurerRow extends Record<string, unknown> {
  organization_id: string;
  name: string;
  status: string;
  city: string | null;
  active_members: number;
  claims_today: number;
  claims_today_aed: number;
  claims_pending: number;
  open_fraud_alerts: number;
}

export interface AdminInsurerTotals {
  insurers: number;
  active_members: number;
  claims_today: number;
  claims_today_aed: number;
  open_fraud_alerts: number;
}

const EMPTY_TOTALS: AdminInsurerTotals = {
  insurers: 0,
  active_members: 0,
  claims_today: 0,
  claims_today_aed: 0,
  open_fraud_alerts: 0,
};

/**
 * QA-508: real insurers (insurance organizations) with figures from the insurance portal's
 * tables, 50 at a time. The page showed a seeded table of example insurers.
 */
export function useAdminInsurerList(search: string) {
  const term = normalizeAdminSearch(search);
  const list = useAdminPagedList<AdminInsurerRow>('admin_list_insurers_page', { p_search: term || null }, 'organization_id');
  const raw = (list.extra.totals as Partial<AdminInsurerTotals> | undefined) ?? {};
  const totals: AdminInsurerTotals = {
    insurers: Number(raw.insurers ?? EMPTY_TOTALS.insurers),
    active_members: Number(raw.active_members ?? 0),
    claims_today: Number(raw.claims_today ?? 0),
    claims_today_aed: Number(raw.claims_today_aed ?? 0),
    open_fraud_alerts: Number(raw.open_fraud_alerts ?? 0),
  };
  return { ...list, totals };
}
