import type { LabPortalCriticalValue, LabPortalSample } from '../../hooks';

/** Why a sample can't be released from the queue, or null when it can. */
export type ReleaseBlock = 'released' | 'reviewed' | 'notReady' | 'criticalPending' | null;

/** Results (order items) that still have a critical value the doctor hasn't been told about. */
export const pendingCriticalItemIds = (criticalValues: readonly LabPortalCriticalValue[]): Set<string> =>
  new Set(
    criticalValues
      .filter((value) => value.status === 'pending' && value.labOrderItemId)
      .map((value) => value.labOrderItemId as string)
  );

/**
 * QA-396: only samples the database will really release can be ticked: every test
 * has a result, not released or reviewed yet, and no critical value still waiting
 * for the doctor to be told (same rule as lab_release_order).
 */
export const releaseBlock = (sample: LabPortalSample, criticalItemIds: ReadonlySet<string>): ReleaseBlock => {
  if (sample.status === 'reviewed') return 'reviewed';
  if (sample.releasedAt) return 'released';
  if (sample.totalTestCount === 0 || sample.pendingTestCount > 0) return 'notReady';
  if (sample.tests.some((test) => criticalItemIds.has(test.itemId))) return 'criticalPending';
  return null;
};

/** QA-406: only an order with no results can be rejected (same rule as lab_reject_order). */
export const canRejectLabOrder = (sample: LabPortalSample): boolean =>
  (sample.status === 'ordered' || sample.status === 'collected') &&
  !sample.releasedAt &&
  !sample.tests.some((test) => (test.resultValue ?? '').trim() !== '');
