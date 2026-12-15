import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { LabPortalSample } from '../../hooks';
import { labActionErrorMessage } from './lab-errors';

interface BatchOutcome {
  sample: LabPortalSample;
  error: string | null;
}

/** The texts of one kind of batch (translation keys). */
export interface SampleBatchTexts {
  title: string;
  body: string;
  confirm: string;
  working: string;
  /** Takes {{done}} and {{total}}. */
  summary: string;
  failedHeading: string;
}

/**
 * A list of samples, a confirmation, then one action per sample. Each action is checked,
 * and the dialog says which worked and why the others did not.
 * QA-396 (release to patients) and QA-408 (mark samples collected).
 */
export const SampleBatchDialog = ({
  samples,
  texts,
  run,
  onClose,
}: {
  samples: LabPortalSample[];
  texts: SampleBatchTexts;
  run: (orderId: string) => Promise<void>;
  onClose: (doneIds: string[]) => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<BatchOutcome[] | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<() => void>(() => undefined);
  closeRef.current = () => {
    if (busy) return;
    onClose((outcomes ?? []).filter((outcome) => !outcome.error).map((outcome) => outcome.sample.id));
  };

  useEffect(() => {
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleConfirm = async () => {
    setBusy(true);
    const results: BatchOutcome[] = [];
    for (const sample of samples) {
      try {
        await run(sample.id);
        results.push({ sample, error: null });
      } catch (caught) {
        results.push({ sample, error: labActionErrorMessage(caught, t) });
      }
    }
    setOutcomes(results);
    setBusy(false);
  };

  const done = outcomes?.filter((outcome) => !outcome.error).length ?? 0;
  const failed = outcomes?.filter((outcome) => outcome.error) ?? [];

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-lg rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t(texts.title)}
        </h3>
        {outcomes === null ? (
          <>
            <p className="mt-2 text-sm text-slate-600">{t(texts.body)}</p>
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto rounded-xl bg-slate-50 px-4 py-3 text-sm">
              {samples.map((sample) => (
                <li key={sample.id} className="flex justify-between gap-3">
                  <span className="font-semibold text-slate-800">{sample.patientName}</span>
                  <span className="font-mono text-xs text-slate-500" dir="ltr">{sample.orderCode}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div role="status" className="mt-3 space-y-2 text-sm">
            <p className="font-semibold text-slate-800">
              {t(texts.summary, { done, total: outcomes.length })}
            </p>
            {failed.length > 0 ? (
              <div className="rounded-xl bg-red-50 px-4 py-3 text-red-700">
                <p className="font-semibold">{t(texts.failedHeading)}</p>
                <ul className="mt-1 space-y-1">
                  {failed.map((outcome) => (
                    <li key={outcome.sample.id}>
                      <span className="font-mono text-xs" dir="ltr">{outcome.sample.orderCode}</span>
                      {' — '}
                      {outcome.error}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
        <div className="mt-6 flex items-center gap-3">
          {outcomes === null ? (
            <>
              <button
                type="button"
                onClick={() => closeRef.current()}
                disabled={busy}
                className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {t('lab.release.cancel')}
              </button>
              <button
                ref={confirmRef}
                type="button"
                onClick={() => void handleConfirm()}
                disabled={busy}
                className="flex-1 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? t(texts.working) : t(texts.confirm)}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => closeRef.current()}
              className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              {t('lab.release.close')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
