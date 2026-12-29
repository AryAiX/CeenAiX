import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QrCode } from 'lucide-react';
import { qrSvg } from '../../lib/qr-matrix';
import { formatScanCodeForReading, prescriptionScanCode } from '../../lib/scan-codes';

// QA-626 / B-P01: the patient shows this QR code at the pharmacy (Parnia, 24 Dec: "Prescriptions: QR").
// It holds only the prescription's number and a check digit, never a medicine or a name.

export const PrescriptionScanCode = ({ prescriptionId }: { prescriptionId: string }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const code = useMemo(() => prescriptionScanCode(prescriptionId), [prescriptionId]);
  const image = useMemo(
    () => (open && code ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(code, 4))}` : null),
    [open, code],
  );
  if (!code) return null;

  return (
    <div className="mt-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 text-[13px] font-bold text-[#4C2A9E] hover:underline"
      >
        <QrCode className="h-4 w-4" aria-hidden="true" />
        {open ? t('scanCodes.prescription.hide') : t('scanCodes.prescription.show')}
      </button>
      {open && image ? (
        <div className="mt-2 grid justify-items-center gap-1.5 rounded-[14px] border border-slate-200 bg-white p-3" data-testid="prescription-scan-code">
          <img src={image} alt={t('scanCodes.prescription.alt')} className="h-40 w-40" />
          <span className="font-mono text-[11px] text-slate-500" dir="ltr">
            {formatScanCodeForReading(code)}
          </span>
          <p className="text-center text-[12px] text-slate-500">{t('scanCodes.prescription.help')}</p>
        </div>
      ) : null}
    </div>
  );
};
