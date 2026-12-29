import type { InsuranceClaim } from '../../hooks';
import { supabase } from '../../lib/supabase';

/**
 * QA-617 (Q5, B-I07): claim payment targets.
 *
 * Manager decision (Parnia, 24 Dec 2026), from Dubai's claims rules (PD-05-2025): 45 days after the
 * first submission, 30 days after a resubmission (a claim that moved to "appealed"). The database
 * works out the due date; the page only shows it, as a target, never as "DHA requires".
 */
export const CLAIM_PAYMENT_TARGET_DAYS = { first: 45, resubmission: 30 } as const;

export type ClaimPaymentState = 'none' | 'paid' | 'paidLate' | 'overdue' | 'due' | 'unknown';

const time = (value: string | null | undefined) => {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

/** Where a claim stands against its payment target. A denied claim has nothing to pay. */
export const claimPaymentState = (claim: InsuranceClaim, now: number = Date.now()): ClaimPaymentState => {
  if (claim.status === 'denied') return 'none';
  const due = time(claim.paymentDueAt);
  const paid = time(claim.paidAt);
  if (paid != null) return due != null && paid > due ? 'paidLate' : 'paid';
  if (due == null) return 'unknown';
  return now > due ? 'overdue' : 'due';
};

export const isClaimPaymentOverdue = (claim: InsuranceClaim, now: number = Date.now()) => claimPaymentState(claim, now) === 'overdue';

/** Only an approved claim that isn't paid yet can be marked as paid. */
export const canMarkClaimPaid = (claim: InsuranceClaim) => claim.status === 'approved' && !claim.paidAt;

/** Records the payment; paidOn is a Dubai day (YYYY-MM-DD), or null for now. */
export async function markClaimPaid(claimId: string, paidOn: string | null): Promise<string | null> {
  const { data, error } = await supabase.rpc('insurance_mark_claim_paid', { p_claim_id: claimId, p_paid_on: paidOn });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

export const claimPaymentErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  if (raw?.code === '42501') return 'insurance.claimPayment.noPermission';
  if (raw?.code === '22023') return 'insurance.claimPayment.badDate';
  if (raw?.code === 'P0001' && (raw.message ?? '').includes('already')) return 'insurance.claimPayment.alreadyPaid';
  if (raw?.code === 'P0001') return 'insurance.claimPayment.notApproved';
  return 'insurance.claimPayment.failed';
};
