import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Download, Printer } from 'lucide-react';
import { downloadHandoffReport, handoffTime, printHandoffReport, type HandoffReport, type HandoffSampleRow } from './handoff-report';

/**
 * QA-609 (B-L08): the shift handoff report on screen, with Print and Download CSV. The report is
 * the snapshot made when the dialog opened (its time is shown), with no patient details.
 */
export const HandoffReportDialog = ({
  report,
  labSlug,
  onClose,
}: {
  report: HandoffReport;
  labSlug: string | null | undefined;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [notice, setNotice] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const H = 'lab.handoff';
  const section = (key: string, count: number, children: ReactNode) => (
    <section aria-label={t(`${H}.heading.${key}`, { count })} className="rounded-xl border border-slate-200 p-3">
      <h4 className="text-sm font-bold text-slate-900">{t(`${H}.heading.${key}`, { count })}</h4>
      {count === 0 ? <p className="mt-1 text-xs text-slate-500">{t(`${H}.none`)}</p> : <ul className="mt-2 space-y-1 text-xs text-slate-700">{children}</ul>}
    </section>
  );
  const sampleItems = (rows: HandoffSampleRow[]) =>
    rows.map((row) => (
      <li key={row.orderCode} className="flex flex-wrap gap-x-2">
        <span className="font-['DM_Mono'] font-bold" dir="ltr">{row.orderCode}</span>
        <span>{t(`lab.priority.${row.priority}`)}</span>
        <span>{t(`lab.stage.${row.stage}`)}</span>
        <span className="text-slate-500">{row.tests.join(', ')}</span>
        <span className="text-slate-500">{t(`${H}.waitingFor`, { count: row.minutes })}</span>
      </li>
    ));

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir={i18n.dir()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${H}.title`)}</h3>
        <p className="text-xs text-slate-500" data-testid="handoff-made-at">
          {[report.labName, t(`${H}.madeAtLine`, { time: handoffTime(report.madeAt) }), report.madeBy ? t(`${H}.madeByLine`, { name: report.madeBy }) : null]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <p className="mt-1 text-xs text-slate-500">{t(`${H}.privacyNote`)}</p>
        <div className="mt-3 flex-1 space-y-3 overflow-y-auto">
          {section('waiting', report.waiting.length, sampleItems(report.waiting))}
          {section('toRelease', report.toRelease.length, sampleItems(report.toRelease))}
          {section(
            'critical',
            report.criticalPending.length,
            report.criticalPending.map((row, index) => (
              <li key={`${row.orderCode ?? 'none'}-${row.testName}-${index}`} className="flex flex-wrap gap-x-2 text-red-700">
                <span className="font-['DM_Mono'] font-bold" dir="ltr">{row.orderCode ?? '—'}</span>
                <span>{row.testName}: <span dir="ltr">{row.valueLabel}</span></span>
                <span>{t(`${H}.waitingFor`, { count: row.minutes })}</span>
              </li>
            ))
          )}
          {section(
            'instruments',
            report.instrumentsDown.length + report.qcFailedToday.length,
            <>
              {report.instrumentsDown.map((row) => (
                <li key={`down-${row.department}-${row.name}`} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold">{row.name}</span>
                  <span>{t(`lab.equipment.status.${row.status}`)}</span>
                  <span className="text-slate-500">{[t(`lab.home.sections.${row.department}`), row.alert].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
              {report.qcFailedToday.map((row) => (
                <li key={`qc-${row.department}-${row.instrumentName}`} className="flex flex-wrap gap-x-2 text-red-700">
                  <span className="font-semibold">{row.instrumentName}</span>
                  <span>{t(`${H}.qcFailed`)}</span>
                  <span>{t(`${H}.qcFailedDetail`, { lot: row.lotNumber, time: handoffTime(row.runAt) })}</span>
                </li>
              ))}
            </>
          )}
          <section className="rounded-xl border border-slate-200 p-3">
            <h4 className="text-sm font-bold text-slate-900">{t(`${H}.section.imaging`)}</h4>
            <p className="mt-1 text-xs text-slate-700">{t(`${H}.imagingLine`, report.imaging)}</p>
          </section>
        </div>
        {notice ? (
          <p role="alert" className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p>
        ) : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t(`${H}.close`)}
          </button>
          <button
            type="button"
            onClick={() => downloadHandoffReport(report, labSlug, t)}
            className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {t(`${H}.download`)}
          </button>
          <button
            type="button"
            onClick={() => setNotice(printHandoffReport(report, t, i18n.language) ? null : t(`${H}.printBlocked`))}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t(`${H}.print`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
