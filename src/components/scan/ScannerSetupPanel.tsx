import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import { code128Svg } from '../../lib/code128';
import { formatScanCodeForReading, SCANNER_TEST_CODE } from '../../lib/scan-codes';

// QA-626 / B-P01: the short scanner set-up page (Parnia, 24 Dec), with a test code in both
// barcode kinds we print, so a person can check their scanner before the first real scan.

const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export const ScannerSetupPanel = () => {
  const { t } = useTranslation();
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(SCANNER_TEST_CODE, { margin: 2, width: 140 })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const steps = t('scanCodes.setup.steps', { returnObjects: true });

  return (
    <div className="mt-3 grid gap-3 text-sm text-slate-700" data-testid="scanner-setup">
      <ol className="list-decimal space-y-1.5 ps-5">
        {(Array.isArray(steps) ? (steps as string[]) : []).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 p-3">
        <img
          src={svgDataUrl(code128Svg(SCANNER_TEST_CODE, { moduleWidth: 2, height: 50 }))}
          alt={t('scanCodes.setup.testBarcodeAlt')}
          className="h-[50px]"
        />
        {qr ? <img src={qr} alt={t('scanCodes.setup.testQrAlt')} className="h-[96px] w-[96px]" /> : null}
        <span className="font-mono text-xs text-slate-500" dir="ltr">
          {formatScanCodeForReading(SCANNER_TEST_CODE)}
        </span>
      </div>
      <p className="text-xs text-slate-500">{t('scanCodes.setup.troubleshoot')}</p>
    </div>
  );
};
