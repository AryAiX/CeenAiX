import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Download, ShieldCheck } from 'lucide-react';
import { adminExportErrorKey, exportAdminData, type AdminExportKind } from './admin-export';

/**
 * QA-610 (B-A01): "Export CSV" on an admin page. It asks first (what the file has, that the
 * export is recorded), then the database checks the super admin, records the export and returns
 * fixed columns, and the page downloads a formula-safe CSV.
 */
const ExportDialog = ({ kind, count, onClose }: { kind: AdminExportKind; count: number | null; onClose: () => void }) => {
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
      const result = await exportAdminData(kind, t);
      setDone({ rows: result.rows.length, truncated: result.truncated });
    } catch (caught) {
      console.error('[admin] export failed:', caught);
      setError(t(adminExportErrorKey(caught)));
    } finally {
      setBusy(false);
    }
  };

  const E = 'admin.portal.export';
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
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${E}.title.${kind}`)}</h3>
        <div id={bodyId} className="mt-3 space-y-2 text-sm text-slate-600">
          <p data-testid="admin-export-what">
            {count === null ? t(`${E}.what.${kind}`) : t(`${E}.whatCount.${kind}`, { count })}
          </p>
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-800">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t(`${E}.recorded`)}
          </p>
        </div>
        {done ? (
          <p role="status" data-testid="admin-export-done" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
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
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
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

export const AdminExportButton = ({ kind, count = null }: { kind: AdminExportKind; count?: number | null }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid={`admin-export-${kind}`}
        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {t('admin.portal.export.button')}
      </button>
      {open ? <ExportDialog kind={kind} count={count} onClose={() => setOpen(false)} /> : null}
    </>
  );
};
