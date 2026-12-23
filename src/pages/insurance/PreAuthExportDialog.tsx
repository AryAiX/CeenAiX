import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Download, ShieldCheck } from 'lucide-react';
import { exportPreAuthorizations } from './pre-auth-export';

/**
 * QA-603 (B-I06): asks before exporting, with the number of pre-authorizations, says the file has
 * patient names and that the export is recorded; then reads the rows from the database (which
 * writes the audit record) and downloads a formula-safe CSV.
 */
export const PreAuthExportDialog = ({
  organization,
  count,
  onClose,
}: {
  organization: { id: string; slug?: string | null };
  count: number;
  onClose: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ rows: number; truncated: boolean } | null>(null);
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
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await exportPreAuthorizations(organization, t);
      setDone({ rows: result.rows.length, truncated: result.truncated });
    } catch (caught) {
      console.error('[insurance] pre-auth export failed:', caught);
      const code = (caught as { code?: string } | null)?.code;
      setError(t(code === '42501' ? 'insurance.preAuthExport.noPermission' : 'insurance.preAuthExport.failed'));
    } finally {
      setBusy(false);
    }
  };

  const E = 'insurance.preAuthExport';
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
          <p data-testid="preauth-export-count">{t(`${E}.count`, { count })}</p>
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t(`${E}.privacy`)}
          </p>
        </div>
        {done ? (
          <p role="status" data-testid="preauth-export-done" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {done.truncated ? t(`${E}.doneTruncated`, { count: done.rows }) : t(`${E}.done`, { count: done.rows })}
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
              disabled={busy || count === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1E3A5F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16304f] disabled:opacity-60"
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
