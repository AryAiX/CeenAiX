import { describe, expect, it } from 'vitest';
import { canRejectLabOrder, pendingCriticalItemIds, releaseBlock } from './queue-release';
import { labCriticalValue, labSample, labSampleTest } from './test-fixtures';

describe('queue release rule (QA-396)', () => {
  const none = new Set<string>();

  it('allows a sample whose tests all have results and that is not released', () => {
    expect(releaseBlock(labSample(), none)).toBeNull();
  });

  it('blocks released, reviewed and incomplete samples', () => {
    expect(releaseBlock(labSample({ releasedAt: '2026-12-04T05:00:00.000Z' }), none)).toBe('released');
    expect(releaseBlock(labSample({ status: 'reviewed' }), none)).toBe('reviewed');
    expect(releaseBlock(labSample({ status: 'processing', tests: [labSampleTest({ status: 'processing' })] }), none)).toBe('notReady');
    expect(releaseBlock(labSample({ tests: [] }), none)).toBe('notReady');
  });

  it('blocks a sample with a critical value the doctor has not been told about', () => {
    const sample = labSample({ tests: [labSampleTest({ itemId: 'item-k' })] });
    const pending = pendingCriticalItemIds([
      labCriticalValue({ labOrderItemId: 'item-k', status: 'pending' }),
      labCriticalValue({ id: 'other', labOrderItemId: 'item-x', status: 'notified' }),
      labCriticalValue({ id: 'seeded', labOrderItemId: null, status: 'pending' }),
    ]);

    expect([...pending]).toEqual(['item-k']);
    expect(releaseBlock(sample, pending)).toBe('criticalPending');
  });
});

describe('reject rule (QA-406)', () => {
  it('allows only orders without results', () => {
    const noResult = [labSampleTest({ status: 'ordered', resultValue: null })];
    expect(canRejectLabOrder(labSample({ status: 'ordered', tests: noResult }))).toBe(true);
    expect(canRejectLabOrder(labSample({ status: 'collected', tests: noResult }))).toBe(true);
    expect(canRejectLabOrder(labSample({ status: 'collected', tests: [labSampleTest({ resultValue: '5.1' })] }))).toBe(false);
    expect(canRejectLabOrder(labSample({ status: 'processing', tests: noResult }))).toBe(false);
    expect(canRejectLabOrder(labSample({ status: 'resulted' }))).toBe(false);
    expect(canRejectLabOrder(labSample({ status: 'ordered', tests: noResult, releasedAt: '2026-12-06T05:00:00.000Z' }))).toBe(false);
  });
});
