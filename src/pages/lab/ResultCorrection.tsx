import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { LabPortalSample, LabResultFlag } from '../../hooks';

type LabPortalSampleTest = LabPortalSample['tests'][number];
import { formatLabDayMonth, formatLabTime } from './lab-format';
import { RESULT_FLAG_CHOICES, autoResultFlag } from './result-flag';
import {
  CORRECTION_LICENCE_MAX,
  CORRECTION_REASON_MAX,
  correctLabResult,
  loadLabResultVersions,
  resultCorrectionErrorKey,
  type LabResultVersion,
} from './result-corrections';

const K = 'lab.resultCorrection';

const valueText = (value: string | null, unit: string | null) => [value ?? '—', unit].filter(Boolean).join(' ');

/** QA-619: "Corrected" with when, who and why, and every version (the original first) on request. */
export const ResultCorrectionNote = ({ test }: { test: LabPortalSampleTest }) => {
  const { t, i18n } = useTranslation();
  const [versions, setVersions] = useState<LabResultVersion[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  if (!test.correctedAt) return null;

  const toggle = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (versions) return;
    try {
      setVersions(await loadLabResultVersions(test.itemId));
      setError(false);
    } catch (caught) {
      console.error('[lab] result versions failed:', caught);
      setError(true);
    }
  };

  const when = (value: string) => ({ date: formatLabDayMonth(value, i18n.language), time: formatLabTime(value, i18n.language) });
  return (
    <div data-testid="result-correction" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">{t(`${K}.badge`)}</span>
      <p className="mt-1">
        {t(`${K}.summary`, {
          ...when(test.correctedAt),
          name: test.correctedByName ?? '—',
          licence: test.correctionLicence ?? '—',
        })}
      </p>
      {test.correctionReason ? <p className="mt-0.5 break-words">{t(`${K}.reason`, { reason: test.correctionReason })}</p> : null}
      <button type="button" onClick={() => void toggle()} aria-expanded={open} className="mt-1 font-semibold text-amber-900 underline">
        {open ? t(`${K}.hideVersions`) : t(`${K}.showVersions`)}
      </button>
      {open ? (
        error ? (
          <p role="alert" className="mt-1 text-red-700">{t(`${K}.versionsFailed`)}</p>
        ) : versions ? (
          <ol data-testid="result-versions" className="mt-1 space-y-1">
            {versions.map((version) => (
              <li key={version.versionNo} className="rounded bg-white/70 px-2 py-1">
                <span className="font-semibold">
                  {version.kind === 'original' ? t(`${K}.original`) : t(`${K}.version`, { number: version.versionNo })}
                </span>
                {': '}
                <bdi>{valueText(version.resultValue, version.resultUnit)}</bdi>
                {version.flag ? ` (${t(`lab.resultFlag.flag.${version.flag}`, { defaultValue: version.flag })})` : ''}
                {' · '}
                {t(`${K}.at`, when(version.recordedAt))}
                {version.kind === 'corrected' ? ` · ${version.recordedByName ?? '—'}` : ''}
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1">{t(`${K}.loading`)}</p>
        )
      ) : null}
    </div>
  );
};

/** QA-619: a lab supervisor corrects a released result (the database checks the role and records it all). */
export const CorrectResultDialog = ({
  test,
  onClose,
  onSaved,
}: {
  test: LabPortalSampleTest;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const valueId = useId();
  const unitId = useId();
  const flagId = useId();
  const reasonId = useId();
  const licenceId = useId();
  const [value, setValue] = useState(test.resultValue ?? '');
  const [unit, setUnit] = useState(test.resultUnit ?? '');
  const [flag, setFlag] = useState<LabResultFlag | ''>(test.flag === 'HH' || test.flag === 'LL' ? test.flag : '');
  const [reason, setReason] = useState('');
  const [licence, setLicence] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valueRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    valueRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const effectiveFlag = flag === '' ? autoResultFlag(value, test) : flag;
  const unchanged =
    value.trim() === (test.resultValue ?? '').trim() &&
    (unit.trim() || null) === (test.resultUnit?.trim() || null) &&
    (effectiveFlag ?? null) === (test.flag ?? null);
  const canSave = !busy && value.trim() !== '' && reason.trim() !== '' && licence.trim() !== '' && !unchanged;

  const handleSave = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      await correctLabResult({
        itemId: test.itemId,
        resultValue: value,
        resultUnit: unit || null,
        flag: flag === '' ? null : flag,
        reason,
        licenceNumber: licence,
      });
      onSaved();
    } catch (caught) {
      console.error('[lab] result correction failed:', caught);
      setError(t(resultCorrectionErrorKey(caught)));
      setBusy(false);
    }
  };

  const field = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none';
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t(`${K}.dialogTitle`, { test: test.testName })}
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${K}.dialogIntro`)}</p>
        <p className="mt-2 text-xs text-slate-500">
          {t(`${K}.current`, { value: valueText(test.resultValue, test.resultUnit) })}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={valueId} className="text-sm font-semibold text-slate-700">{t(`${K}.valueLabel`)}</label>
            <input id={valueId} ref={valueRef} value={value} maxLength={120} onChange={(event) => setValue(event.target.value)} className={field} />
          </div>
          <div>
            <label htmlFor={unitId} className="text-sm font-semibold text-slate-700">{t(`${K}.unitLabel`)}</label>
            <input id={unitId} value={unit} maxLength={40} onChange={(event) => setUnit(event.target.value)} className={field} dir="ltr" />
          </div>
        </div>
        <label htmlFor={flagId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.flagLabel`)}</label>
        <select id={flagId} value={flag} onChange={(event) => setFlag(event.target.value as LabResultFlag | '')} className={field}>
          <option value="">{t('lab.resultFlag.auto')}</option>
          {RESULT_FLAG_CHOICES.map((choice) => (
            <option key={choice} value={choice}>{t(`lab.resultFlag.flag.${choice}`)}</option>
          ))}
        </select>
        {effectiveFlag === 'HH' || effectiveFlag === 'LL' ? (
          <p className="mt-1 text-xs font-semibold text-red-700">{t(`${K}.criticalHint`)}</p>
        ) : null}
        <label htmlFor={reasonId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.reasonLabel`)}</label>
        <textarea id={reasonId} value={reason} maxLength={CORRECTION_REASON_MAX} rows={3} onChange={(event) => setReason(event.target.value)} className={field} />
        <label htmlFor={licenceId} className="mt-3 block text-sm font-semibold text-slate-700">{t(`${K}.licenceLabel`)}</label>
        <input id={licenceId} value={licence} maxLength={CORRECTION_LICENCE_MAX} onChange={(event) => setLicence(event.target.value)} className={field} dir="ltr" />
        <p className="mt-3 text-xs text-slate-500">{t(`${K}.whoIsTold`)}</p>
        {unchanged && value.trim() !== '' ? <p className="mt-2 text-xs font-semibold text-amber-700">{t(`${K}.same`)}</p> : null}
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${K}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy ? t(`${K}.saving`) : t(`${K}.confirm`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
