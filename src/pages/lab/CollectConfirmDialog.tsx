import type { LabPortalSample } from '../../hooks';
import { SampleBatchDialog, type SampleBatchTexts } from './SampleBatchDialog';

const COLLECT_TEXTS: SampleBatchTexts = {
  title: 'lab.collect.title',
  body: 'lab.collect.body',
  confirm: 'lab.collect.confirm',
  working: 'lab.collect.working',
  summary: 'lab.collect.summary',
  failedHeading: 'lab.collect.failedHeading',
};

/**
 * QA-408: "Accept Order" / "Accept All" marked samples collected (with the collection time
 * "now") on one click. The lab user now sees which samples and confirms; each one is checked.
 */
export const CollectConfirmDialog = ({
  samples,
  markCollected,
  onClose,
}: {
  samples: LabPortalSample[];
  markCollected: (orderId: string) => Promise<void>;
  onClose: () => void;
}) => <SampleBatchDialog samples={samples} texts={COLLECT_TEXTS} run={markCollected} onClose={() => onClose()} />;
