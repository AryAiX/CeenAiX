import type { LabPortalSample } from '../../hooks';
import { SampleBatchDialog, type SampleBatchTexts } from './SampleBatchDialog';

const RELEASE_TEXTS: SampleBatchTexts = {
  title: 'lab.release.title',
  body: 'lab.release.body',
  confirm: 'lab.release.confirm',
  working: 'lab.release.releasing',
  summary: 'lab.release.summary',
  failedHeading: 'lab.release.notReleased',
};

/**
 * QA-396: "Bulk Release" sent results to patients (and notified them) on one click.
 * The lab user now sees the list and confirms; each release is checked, and the
 * dialog says which were released and why the others were not.
 */
export const ReleaseConfirmDialog = ({
  samples,
  release,
  onClose,
}: {
  samples: LabPortalSample[];
  release: (orderId: string) => Promise<void>;
  onClose: (releasedIds: string[]) => void;
}) => <SampleBatchDialog samples={samples} texts={RELEASE_TEXTS} run={release} onClose={onClose} />;
