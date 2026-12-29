import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { LabPortalQcRun } from '../../hooks';
import { formatLabDayMonth, formatLabTime } from './lab-format';
import { instrumentQcStatus, type ResultInstrumentOption } from './result-instrument';

/**
 * QA-608 (B-L03): which instrument a test ran on (saved with the result), with that instrument's
 * latest QC run and a warning when QC failed today. QA-418 had removed a picker that was saved
 * nowhere and a fixed "QC PASS" line.
 */
export const ResultInstrumentPicker = ({
  testName,
  value,
  options,
  qcRuns,
  disabled,
  onChange,
}: {
  testName: string;
  value: string;
  options: readonly ResultInstrumentOption[];
  qcRuns: readonly LabPortalQcRun[];
  disabled: boolean;
  onChange: (next: string) => void;
}) => {
  const { t, i18n } = useTranslation();
  const statusId = useId();
  const chosen = options.find((option) => option.id === value) ?? null;
  const qc = chosen ? instrumentQcStatus(chosen.name, qcRuns) : null;
  const when = (iso: string) => `${formatLabDayMonth(iso, i18n.language)} ${formatLabTime(iso, i18n.language)}`;
  const R = 'lab.resultInstrument';

  return (
    <div className="mt-2">
      <select
        aria-label={t(`${R}.label`, { test: testName })}
        aria-describedby={chosen ? statusId : undefined}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
      >
        <option value="">{options.length === 0 && !value ? t(`${R}.noneOnline`) : t(`${R}.notRecorded`)}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.notOnline ? t(`${R}.notOnlineOption`, { name: option.name }) : option.name}
          </option>
        ))}
      </select>
      {chosen && qc ? (
        <div id={statusId} className="mt-1 space-y-1 text-[10px]">
          {qc.latest ? (
            <p className="text-slate-600" data-testid="result-instrument-qc">
              {t(`${R}.latestQc`, {
                status: t(`lab.qcLog.statuses.${qc.latest.status}`),
                when: when(qc.latest.runAt),
                lot: qc.latest.lotNumber,
              })}
            </p>
          ) : (
            <p className="text-amber-700">{t(`${R}.noQc`)}</p>
          )}
          {qc.failedToday ? (
            <p role="alert" className="rounded-md bg-red-50 px-2 py-1 font-semibold text-red-700">
              {t(`${R}.failedToday`, { name: chosen.name })}
            </p>
          ) : qc.failedEarlierToday ? (
            <p className="text-amber-700">{t(`${R}.failedEarlierToday`)}</p>
          ) : qc.latest && !qc.ranToday ? (
            <p className="text-amber-700">{t(`${R}.noQcToday`)}</p>
          ) : null}
          {chosen.notOnline ? <p className="text-amber-700">{t(`${R}.notOnline`)}</p> : null}
        </div>
      ) : null}
    </div>
  );
};
