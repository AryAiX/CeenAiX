import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FileText, ShieldCheck } from 'lucide-react';
import { INSURANCE_REPORT_KINDS, type InsuranceReportKind } from '../../hooks';
import { createInsuranceReport, defaultReportPeriod, insuranceReportErrorKey, reportPeriodProblem } from './insurance-reports';

/**
 * QA-605 (B-I04): create a totals-only report (claims or pre-authorizations) for a period.
 * The database builds it from this insurer's own records and records who created it.
 */
export const CreateReportDialog = ({
  organizationId,
  onClose,
  onCreated,
}: {
  organizationId: string;
  onClose: () => void;
  onCreated: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const kindId = useId();
  const startId = useId();
  const endId = useId();
  const periodHintId = useId();
  const [kind, setKind] = useState<InsuranceReportKind>('claims_summary');
  const [period, setPeriod] = useState(defaultReportPeriod);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kindRef = useRef<HTMLSelectElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    kindRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const periodProblem = reportPeriodProblem(period.start, period.end);
  const canCreate = !busy && !periodProblem;

  const handleCreate = async () => {
    if (!canCreate) return;
    setBusy(true);
    setError(null);
    try {
      await createInsuranceReport(organizationId, kind, period.start, period.end);
      onCreated();
    } catch (caught) {
      console.error('[insurance] report create failed:', caught);
      setError(t(insuranceReportErrorKey(caught)));
      setBusy(false);
    }
  };

  const R = 'insurance.reportFiles';
  const field = 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none';
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir={i18n.dir()}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${R}.createTitle`)}</h3>
        <div className="mt-4">
          <label htmlFor={kindId} className="text-sm font-semibold text-slate-700">{t(`${R}.kindLabel`)}</label>
          <select
            id={kindId}
            ref={kindRef}
            value={kind}
            onChange={(event) => setKind(event.target.value as InsuranceReportKind)}
            className={field}
          >
            {INSURANCE_REPORT_KINDS.map((value) => (
              <option key={value} value={value}>
                {t(`${R}.kind.${value}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={startId} className="text-sm font-semibold text-slate-700">{t(`${R}.from`)}</label>
            <input
              id={startId}
              type="date"
              value={period.start}
              onChange={(event) => setPeriod((current) => ({ ...current, start: event.target.value }))}
              aria-describedby={periodHintId}
              aria-invalid={periodProblem ? true : undefined}
              className={field}
            />
          </div>
          <div>
            <label htmlFor={endId} className="text-sm font-semibold text-slate-700">{t(`${R}.to`)}</label>
            <input
              id={endId}
              type="date"
              value={period.end}
              onChange={(event) => setPeriod((current) => ({ ...current, end: event.target.value }))}
              aria-describedby={periodHintId}
              aria-invalid={periodProblem ? true : undefined}
              className={field}
            />
          </div>
        </div>
        <p id={periodHintId} className={`mt-1 text-xs ${periodProblem ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>
          {periodProblem ? t(periodProblem) : t(`${R}.periodHint`)}
        </p>
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          {t(`${R}.privacy`)}
        </p>
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : null}
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {t(`${R}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={!canCreate}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#16304f] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            {busy ? t(`${R}.creating`) : t(`${R}.create`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
