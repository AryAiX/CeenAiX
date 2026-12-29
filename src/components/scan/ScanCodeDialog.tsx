import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ScanLine, X } from 'lucide-react';
import { parseScanCode, type ScanKind, type ScanResult } from '../../lib/scan-codes';
import { CameraScan } from './CameraScan';
import { ScannerSetupPanel } from './ScannerSetupPanel';

// QA-626 / B-P01: one scan box for a keyboard-mode scanner or typing (Parnia, 24 Dec: any 2D imager
// in keyboard (HID) mode with Enter after each scan; fallback typing; check digit always verified).

export type ScanOutcome = 'found' | 'notFound';

export interface ScanCodeDialogProps {
  title: string;
  /** The kind of code this screen opens; another kind gets a clear message. */
  expected: ScanKind;
  /** Looks the code up in what the user's own list shows. */
  onCode: (result: Extract<ScanResult, { ok: true; kind: ScanKind }>) => ScanOutcome;
  onClose: () => void;
  /** What was found, shown under the scan box (e.g. the sample). */
  children?: ReactNode;
}

export const ScanCodeDialog = ({ title, expected, onCode, onClose, children }: ScanCodeDialogProps) => {
  const { t } = useTranslation();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const read = (raw: string) => {
    const result = parseScanCode(raw);
    setValue('');
    inputRef.current?.focus();
    if (!result.ok) {
      setMessage({ tone: 'error', text: t(`scanCodes.errors.${result.reason}`) });
      return;
    }
    if (result.kind === 'test') {
      setMessage({ tone: 'ok', text: t('scanCodes.testOk') });
      return;
    }
    if (result.kind !== expected) {
      setMessage({ tone: 'error', text: t(`scanCodes.errors.wrongKind.${expected}`) });
      return;
    }
    const outcome = onCode(result);
    setMessage(outcome === 'found' ? null : { tone: 'error', text: t(`scanCodes.errors.notFound.${expected}`) });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    read(value);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <ScanLine className="h-5 w-5" aria-hidden="true" />
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('scanCodes.close')}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form className="mt-4 grid gap-2" onSubmit={handleSubmit}>
          <label htmlFor={`${titleId}-input`} className="text-sm font-semibold text-slate-700">
            {t('scanCodes.inputLabel')}
          </label>
          <div className="flex gap-2">
            <input
              id={`${titleId}-input`}
              ref={inputRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              maxLength={120}
              dir="ltr"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
            />
            <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
              {t('scanCodes.find')}
            </button>
          </div>
          <p className="text-xs text-slate-500">{t('scanCodes.inputHelp')}</p>
        </form>
        <CameraScan codes="our-codes" onText={read} />

        {message ? (
          <p
            role={message.tone === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
              message.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {message.text}
          </p>
        ) : null}

        {children ? <div className="mt-4">{children}</div> : null}

        <div className="mt-4 border-t border-slate-100 pt-3">
          <button
            type="button"
            aria-expanded={setupOpen}
            onClick={() => setSetupOpen((open) => !open)}
            className="text-sm font-semibold text-indigo-700 hover:underline"
          >
            {t('scanCodes.setup.toggle')}
          </button>
          {setupOpen ? <ScannerSetupPanel /> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};
