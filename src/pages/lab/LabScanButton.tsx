import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import type { LabPortalSample } from '../../hooks';
import { ScanCodeDialog, type ScanOutcome } from '../../components/scan/ScanCodeDialog';
import { findSampleByScanCode } from './lab-scan';
import { patientLabelNumber } from './print-tube-label';
import { sampleStage, sampleStageBadge } from './sample-stage';

// QA-626 / B-P01: "Scan sample" in the lab header. A tube label's Code 128 (or its typed number)
// opens the sample only when it is in this lab's own list.

const RESULTS_STATUSES: ReadonlyArray<LabPortalSample['status']> = ['collected', 'processing', 'resulted'];

export const LabScanButton = ({ samples }: { samples: readonly LabPortalSample[] }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<LabPortalSample | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setFound(null);
  }, []);

  const handleCode = (result: { code: string }): ScanOutcome => {
    const sample = findSampleByScanCode(samples, result.code);
    setFound(sample);
    return sample ? 'found' : 'notFound';
  };

  const stage = found ? sampleStage(found) : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
        aria-label={t('scanCodes.lab.button')}
      >
        <ScanLine className="h-4 w-4" aria-hidden="true" />
        <span className="hidden md:inline">{t('scanCodes.lab.button')}</span>
      </button>
      {open ? (
        <ScanCodeDialog title={t('scanCodes.lab.title')} expected="lab-order" onCode={handleCode} onClose={close}>
          {found && stage ? (
            <section aria-label={t('scanCodes.lab.foundLabel')} className="rounded-xl border border-slate-200 p-3 text-sm" data-testid="scan-found-sample">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="font-mono text-slate-900" dir="ltr">
                  {found.orderCode}
                </b>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${sampleStageBadge[stage]}`}>
                  {t(`lab.stage.${stage}`)}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="text-slate-500">{t('lab.tubeLabel.patient')}</dt>
                <dd className="text-slate-900">{found.patientName}</dd>
                <dt className="text-slate-500">{t('scanCodes.tubeLabel.patientNumber')}</dt>
                <dd className="font-mono text-slate-900" dir="ltr">
                  {patientLabelNumber(found.patientId)}
                </dd>
                <dt className="text-slate-500">{t('lab.tubeLabel.tests')}</dt>
                <dd className="text-slate-900">{found.testNames.join(', ') || '—'}</dd>
              </dl>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    close();
                    navigate(RESULTS_STATUSES.includes(found.status) ? `/lab/results?order=${encodeURIComponent(found.id)}` : '/lab/queue');
                  }}
                  className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white"
                >
                  {RESULTS_STATUSES.includes(found.status) ? t('scanCodes.lab.openResults') : t('scanCodes.lab.openQueue')}
                </button>
              </div>
            </section>
          ) : null}
        </ScanCodeDialog>
      ) : null}
    </>
  );
};
