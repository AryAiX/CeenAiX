import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanLine } from 'lucide-react';
import { ScanCodeDialog, type ScanOutcome } from '../../components/scan/ScanCodeDialog';

// QA-626 / B-P01: "Scan prescription" on Dispensing. The prescription's QR code (or its typed number)
// finds the prescription only when it is already in this pharmacy's list.

export const PharmacyScanButton = ({
  prescriptionIds,
  onFound,
}: {
  prescriptionIds: readonly string[];
  onFound: (prescriptionId: string) => void;
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  const handleCode = (result: { kind: string; prescriptionId?: string }): ScanOutcome => {
    const wanted = result.prescriptionId?.toLowerCase();
    const match = wanted ? prescriptionIds.find((id) => id.toLowerCase() === wanted) : undefined;
    if (!match) return 'notFound';
    setOpen(false);
    onFound(match);
    return 'found';
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <ScanLine className="h-4 w-4" aria-hidden="true" />
        {t('scanCodes.pharmacy.button')}
      </button>
      {open ? (
        <ScanCodeDialog title={t('scanCodes.pharmacy.title')} expected="prescription" onCode={handleCode} onClose={close} />
      ) : null}
    </>
  );
};
