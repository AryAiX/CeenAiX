import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Download, ShieldCheck } from 'lucide-react';
import type { LabPortalSample } from '../../hooks';
import { exportLabQueue, queueExportErrorKey } from './queue-export';

/**
 * QA-607 (B-L01): asks before exporting the queue rows on screen (all filtered rows, not only the
 * first 50 shown), says the file has patient details and that the export is recorded; then records
 * it (own lab's orders only) and downloads a formula-safe CSV.
 */
export const LabQueueExportDialog = ({
  samples,
  labSlug,
  onClose,
}: {
  samples: readonly LabPortalSample[];
  labSlug: string | null | undefined;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleExport = async () => {
    if (busy || samples.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      setDoneCount(await exportLabQueue(samples, labSlug, t));
    } catch (caught) {
      console.error('[lab] queue export failed:', caught);
      setError(t(queueExportErrorKey(caught)));
    } finally {
      setBusy(false);
    }
  };

  const E = 'lab.queueExport';
  const done = doneCount !== null;
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        dir={i18n.dir()}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${E}.title`)}</h3>
        <div id={bodyId} className="mt-3 space-y-2 text-sm text-slate-600">
          <p data-testid="lab-queue-export-count">{t(`${E}.count`, { count: samples.length })}</p>
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t(`${E}.privacy`)}
          </p>
        </div>
        {done ? (
          <p role="status" data-testid="lab-queue-export-done" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {t(`${E}.done`, { count: doneCount })}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {done ? t(`${E}.close`) : t(`${E}.cancel`)}
          </button>
          {!done ? (
            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={busy || samples.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {busy ? t(`${E}.exporting`) : t(`${E}.confirm`)}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
};
