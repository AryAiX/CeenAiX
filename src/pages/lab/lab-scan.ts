import type { LabPortalSample } from '../../hooks';
import { labOrderScanCode } from '../../lib/scan-codes';

/** QA-626 (B-P01): the sample whose tube label carries this scan code, only from the lab's own list. */
export const findSampleByScanCode = (samples: readonly LabPortalSample[], code: string): LabPortalSample | null =>
  samples.find((sample) => labOrderScanCode(sample.orderCode) === code) ?? null;
