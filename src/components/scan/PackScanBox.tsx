import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanLine } from 'lucide-react';
import { CameraScan } from './CameraScan';
import { isSeparatorKey, PACK_SEPARATOR, parsePackCode, TEST_PACK, testPackSvg, type PackCode } from '../../lib/pack-codes';

// QA-649 / B-P01 part 2: scans a medicine pack inside a stock form. It is not a form of its own: the
// Enter a scanner adds reads the code here and never submits the stock form around it.

export interface PackScanMessage {
  tone: 'ok' | 'warning' | 'error';
  text: ReactNode;
}

const TONES: Record<PackScanMessage['tone'], string> = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  error: 'border-red-200 bg-red-50 text-red-800',
};

export const PackScanBox = ({
  onPack,
  message,
  help,
  disabled,
}: {
  onPack: (pack: PackCode) => void;
  /** What the form made of the last pack. */
  message: PackScanMessage | null;
  help: string;
  disabled?: boolean;
}) => {
  const { t } = useTranslation();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [ownMessage, setOwnMessage] = useState<PackScanMessage | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const shown = ownMessage ?? message;

  const read = (raw: string) => {
    setValue('');
    inputRef.current?.focus();
    const result = parsePackCode(raw);
    if (!result.ok) {
      setOwnMessage(
        result.reason === 'testCode'
          ? { tone: 'ok', text: t('scanCodes.testOk') }
          : { tone: 'error', text: t(`packScan.errors.${result.reason}`) }
      );
      return;
    }
    const { pack } = result;
    if (pack.gtin === TEST_PACK.gtin) {
      const complete = pack.batch === TEST_PACK.batch && pack.serial === TEST_PACK.serial;
      setOwnMessage({ tone: complete ? 'ok' : 'warning', text: t(complete ? 'packScan.test.ok' : 'packScan.test.separatorLost') });
      return;
    }
    setOwnMessage(null);
    onPack(pack);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isSeparatorKey(event)) {
      event.preventDefault();
      setValue((current) => current + PACK_SEPARATOR);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      read(event.currentTarget.value);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
        <ScanLine className="h-4 w-4" aria-hidden="true" />
        {t('packScan.label')}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={id}
          ref={inputRef}
          type="text"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={200}
          dir="ltr"
          disabled={disabled}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => read(value)}
          className="rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {t('packScan.read')}
        </button>
      </div>
      <p className="mt-1 text-xs text-slate-500">{help}</p>
      <CameraScan codes="packs" onText={read} disabled={disabled} />
      {shown ? (
        <p role={shown.tone === 'error' ? 'alert' : 'status'} className={`mt-2 rounded-lg border px-3 py-2 text-sm ${TONES[shown.tone]}`}>
          {shown.text}
        </p>
      ) : null}
      <button
        type="button"
        aria-expanded={setupOpen}
        onClick={() => setSetupOpen((open) => !open)}
        className="mt-2 text-xs font-semibold text-indigo-700 hover:underline"
      >
        {t('packScan.test.toggle')}
      </button>
      {setupOpen ? (
        <div className="mt-2 flex items-start gap-3 text-xs text-slate-600" data-testid="pack-scanner-test">
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(testPackSvg())}`}
            alt={t('packScan.test.alt')}
            className="h-28 w-28 shrink-0 rounded border border-slate-200"
          />
          <div className="space-y-1.5">
            <p>{t('packScan.test.steps')}</p>
            <p>{t('packScan.test.fix')}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
};
