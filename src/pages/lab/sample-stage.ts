import type { LabPortalSample } from '../../hooks';

/** Where a sample really is in the lab workflow. */
export const SAMPLE_STAGES = ['ordered', 'collected', 'processing', 'resulted', 'released', 'reviewed'] as const;
export type SampleStage = (typeof SAMPLE_STAGES)[number];

/**
 * QA-399: the queue showed "Ordered" as "Received", "Collected" as "Accessioned", and a
 * released order as "Pending Verify" (release keeps the order status "resulted" and sets
 * results_released_at). The stage now comes from the status and the release time.
 */
export const sampleStage = (sample: Pick<LabPortalSample, 'status' | 'releasedAt'>): SampleStage => {
  if (sample.status === 'reviewed') return 'reviewed';
  if (sample.releasedAt) return 'released';
  return sample.status;
};

/** Badge colours per stage. */
export const sampleStageBadge: Record<SampleStage, string> = {
  ordered: 'bg-amber-50 text-amber-700 ring-amber-200',
  collected: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
  processing: 'bg-blue-50 text-blue-700 ring-blue-200',
  resulted: 'bg-violet-50 text-violet-700 ring-violet-200',
  released: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  reviewed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};
