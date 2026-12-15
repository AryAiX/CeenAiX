import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';

export const ADMIN_SECURITY_KINDS = ['admin_granted', 'admin_removed', 'role_changed', 'suspended', 'reactivated'] as const;
export type AdminSecurityKind = (typeof ADMIN_SECURITY_KINDS)[number];

/** One account-security event as admin_list_security_events_page returns it. */
export interface AdminSecurityEventRow extends Record<string, unknown> {
  id: string;
  created_at: string;
  kind: AdminSecurityKind;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  target_id: string | null;
  target_name: string | null;
  target_email: string | null;
  /** Role or account status before and after. */
  from_value: string | null;
  to_value: string | null;
  reason: string | null;
}

export type AdminSecurityCounts = Record<AdminSecurityKind, number>;

const EMPTY_COUNTS: AdminSecurityCounts = {
  admin_granted: 0,
  admin_removed: 0,
  role_changed: 0,
  suspended: 0,
  reactivated: 0,
};

/**
 * QA-501: real account-security events for /admin/security (role changes, admin access
 * granted or removed, suspensions, reactivations) from the audit log, 50 at a time, with the
 * count of each kind in the last 30 days. The page showed the incidents register instead.
 */
export function useAdminSecurityList(filters: {
  kind: AdminSecurityKind | null;
  search: string;
  from: string | null;
  to: string | null;
}) {
  const term = normalizeAdminSearch(filters.search);
  const list = useAdminPagedList<AdminSecurityEventRow>(
    'admin_list_security_events_page',
    { p_kind: filters.kind, p_search: term || null, p_from: filters.from, p_to: filters.to },
    'id'
  );
  const counts = { ...EMPTY_COUNTS, ...((list.extra.counts_30d as Partial<AdminSecurityCounts> | undefined) ?? {}) };
  return { ...list, counts };
}
