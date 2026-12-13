import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';

export const ADMIN_AUDIT_ACTIONS = ['create', 'update', 'delete', 'access'] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

/** One audit event as admin_list_audit_events_page returns it (field names only, never values). */
export interface AdminAuditListRow extends Record<string, unknown> {
  id: string;
  user_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  action: AdminAuditAction;
  table_name: string;
  record_id: string | null;
  created_at: string;
  /** QA-500: the reason saved with an admin change, if any. */
  reason: string | null;
  /** QA-500: names of the fields a change ('update') changed; never their values. */
  changed_fields: string[];
}

export interface AdminAuditFilters {
  search: string;
  action: AdminAuditAction | null;
  table: string | null;
  /** Dubai dates, YYYY-MM-DD. */
  from: string | null;
  to: string | null;
}

/**
 * QA-499: the whole audit log for /admin/audit (the page showed the latest 25 events only),
 * 50 at a time, searched and filtered on the server, days in Dubai time.
 */
export function useAdminAuditList(filters: AdminAuditFilters) {
  const term = normalizeAdminSearch(filters.search);
  const list = useAdminPagedList<AdminAuditListRow>(
    'admin_list_audit_events_page',
    {
      p_search: term || null,
      p_action: filters.action,
      p_table: filters.table,
      p_from: filters.from,
      p_to: filters.to,
    },
    'id'
  );
  const tables = Array.isArray(list.extra.tables) ? (list.extra.tables as string[]) : [];
  return { ...list, tables };
}
