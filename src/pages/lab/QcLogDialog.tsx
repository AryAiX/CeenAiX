import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { labActionErrorMessage } from './lab-errors';
import {
  LAB_QC_LEVELS,
  LAB_QC_LOT_MAX_LENGTH,
  LAB_QC_NUMBER_MAX_LENGTH,
  LAB_QC_UNIT_MAX_LENGTH,
  QC_RESULT_LABEL,
  QC_STATUSES,
  parseQcNumber,
  type QcLogInput,
  type QcStatus,
} from './qc-log';

/**
 * QA-428: the "Log New QC Run" box was not a dialog (no Escape, no focus, English only), had
 * no length limits, and never saved the measured value, target or SD.
 */
export const QcLogDialog = ({
  instruments,
  onConfirm,
  onClose,
}: {
  instruments: string[];
  onConfirm: (input: QcLogInput) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const fieldId = useId();
  const [instrumentName, setInstrumentName] = useState(instruments[0] ?? '');
  const [lotNumber, setLotNumber] = useState('');
  const [levelLabel, setLevelLabel] = useState<string>(LAB_QC_LEVELS[0]);
  const [status, setStatus] = useState<QcStatus>('passed');
  const [resultValue, setResultValue] = useState('');
  const [targetValue, setTargetValue] = useState('');
  const [sdValue, setSdValue] = useState('');
  const [unit, setUnit] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLSelectElement | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    firstFieldRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus?.();
    };
  }, []);

  const handleConfirm = async () => {
    if (busy) return;
    if (!instrumentName) {
      setError(t('lab.qcLog.errors.instrument'));
      return;
    }
    if (!lotNumber.trim()) {
      setError(t('lab.qcLog.errors.lot'));
      return;
    }
    const value = parseQcNumber(resultValue);
    const target = parseQcNumber(targetValue);
    const sd = parseQcNumber(sdValue);
    if ([value, target, sd].some((number) => number !== null && Number.isNaN(number))) {
      setError(t('lab.qcLog.errors.number'));
      return;
    }
    if (sd !== null && sd <= 0) {
      setError(t('lab.qcLog.errors.sd'));
      return;
    }
    setError(null);
    setBusy(true);
    busyRef.current = true;
    try {
      await onConfirm({
        instrumentName,
        department: 'laboratory',
        lotNumber: lotNumber.trim(),
        levelLabel,
        resultLabel: QC_RESULT_LABEL[status],
        status,
        resultValue: value,
        targetValue: target,
        sdValue: sd,
        unit: unit.trim() || null,
      });
      onClose();
    } catch (caught) {
      setError(labActionErrorMessage(caught, t));
      setBusy(false);
      busyRef.current = false;
    }
  };

  const inputClass = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
  const numberField = (key: 'value' | 'target' | 'sd', current: string, set: (next: string) => void) => (
    <label className="block text-xs font-bold text-slate-600">
      {t(`lab.qcLog.${key}`)}
      <input
        value={current}
        onChange={(event) => set(event.target.value)}
        inputMode="decimal"
        maxLength={LAB_QC_NUMBER_MAX_LENGTH}
        dir="ltr"
        className={`${inputClass} text-start`}
      />
    </label>
  );

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-start shadow-2xl"
      >
        <h3 id={titleId} className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
          {t('lab.qcLog.title')}
        </h3>
        <div className="mt-4 space-y-3">
          <label className="block text-xs font-bold text-slate-600">
            {t('lab.qcLog.instrument')}
            <select
              ref={firstFieldRef}
              value={instrumentName}
              onChange={(event) => setInstrumentName(event.target.value)}
              className={inputClass}
            >
              <option value="">{t('lab.qcLog.selectInstrument')}</option>
              {instruments.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-600">
            {t('lab.qcLog.lot')}
            <input
              value={lotNumber}
              onChange={(event) => setLotNumber(event.target.value)}
              maxLength={LAB_QC_LOT_MAX_LENGTH}
              placeholder={t('lab.qcLog.lotPlaceholder')}
              className={inputClass}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-bold text-slate-600">
              {t('lab.qcLog.level')}
              <select value={levelLabel} onChange={(event) => setLevelLabel(event.target.value)} className={inputClass}>
                {LAB_QC_LEVELS.map((level, index) => (
                  <option key={level} value={level}>
                    {t('lab.qcLog.levelOption', { count: index + 1 })}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-600">
              {t('lab.qcLog.status')}
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as QcStatus)}
                className={inputClass}
              >
                {QC_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`lab.qcLog.statuses.${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset aria-describedby={`${fieldId}-hint`}>
            <legend className="text-xs font-bold text-slate-600">{t('lab.qcLog.measurement')}</legend>
            <p id={`${fieldId}-hint`} className="text-[11px] text-slate-400">
              {t('lab.qcLog.measurementHint')}
            </p>
            <div className="mt-1 grid grid-cols-2 gap-3">
              {numberField('value', resultValue, setResultValue)}
              <label className="block text-xs font-bold text-slate-600">
                {t('lab.qcLog.unit')}
                <input
                  value={unit}
                  onChange={(event) => setUnit(event.target.value)}
                  maxLength={LAB_QC_UNIT_MAX_LENGTH}
                  className={inputClass}
                />
              </label>
              {numberField('target', targetValue, setTargetValue)}
              {numberField('sd', sdValue, setSdValue)}
            </div>
          </fieldset>
        </div>
        {error ? (
          <div
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
            role="alert"
          >
            {error}
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700"
          >
            {t('lab.qcLog.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {busy ? t('lab.qcLog.saving') : t('lab.qcLog.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
