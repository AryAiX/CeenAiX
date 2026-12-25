import { supabase } from '../../lib/supabase';

/**
 * QA-642 (Q6, B-I01): approve several pre-authorizations at once, without AI. The database decides
 * which rows can be chosen, checks each one again when approving, and writes one audit entry each.
 */

/** Same limits as the database. */
export const BULK_APPROVE_MAX = 25;
export const BULK_APPROVE_REASON_MAX_LENGTH = 1000;

const REASON_KEYS = {
  fraud_alert: 'insurance.bulkApprove.reasons.fraudAlert',
  in_review: 'insurance.bulkApprove.reasons.inReview',
  missing_details: 'insurance.bulkApprove.reasons.missingDetails',
  not_covered: 'insurance.bulkApprove.reasons.notCovered',
  amount: 'insurance.bulkApprove.reasons.amount',
  changed: 'insurance.bulkApprove.reasons.changed',
  decided: 'insurance.bulkApprove.reasons.decided',
  not_found: 'insurance.bulkApprove.reasons.notFound',
} as const;

export const bulkReasonKey = (reason: string): string =>
  (REASON_KEYS as Record<string, string>)[reason] ?? 'insurance.bulkApprove.reasons.other';

export interface BulkReadyRow {
  id: string;
  version: string;
  ref: string;
  patient: string;
  clinician: string;
  provider: string;
  procedure: string;
  icd: string;
  coverage: string;
  priority: 'urgent' | 'high' | 'routine';
  amount: number;
  due_at: string;
}

export interface BulkLeftOutRow {
  id: string;
  ref: string | null;
  patient: string | null;
  reasons: string[];
}

export interface BulkApprovalList {
  ready: BulkReadyRow[];
  ready_total: number;
  blocked: BulkLeftOutRow[];
  blocked_total: number;
  unmatched_alerts: number;
}

export interface BulkApprovalResult {
  approved: Array<{ id: string; ref: string; patient: string; amount: number }>;
  left_out: BulkLeftOutRow[];
}

/** An empty answer is a failure, never "nothing to approve". */
export async function loadBulkApprovalList(organizationId: string): Promise<BulkApprovalList> {
  const { data, error } = await supabase.rpc('insurance_bulk_approval_list', { p_organization_id: organizationId });
  if (error) throw error;
  const list = data as BulkApprovalList | null;
  if (!list || !Array.isArray(list.ready) || !Array.isArray(list.blocked)) throw new Error('No list was returned.');
  return list;
}

export async function bulkApprovePreAuthorizations(
  organizationId: string,
  rows: ReadonlyArray<Pick<BulkReadyRow, 'id' | 'version'>>,
  reason: string,
  documentsChecked: boolean
): Promise<BulkApprovalResult> {
  const { data, error } = await supabase.rpc('insurance_bulk_approve_pre_authorizations', {
    p_organization_id: organizationId,
    p_items: rows.map(({ id, version }) => ({ id, version })),
    p_reason: reason.trim(),
    p_documents_checked: documentsChecked,
  });
  if (error) throw error;
  const result = data as BulkApprovalResult | null;
  if (!result || !Array.isArray(result.approved) || !Array.isArray(result.left_out)) throw new Error('No result was returned.');
  return result;
}
