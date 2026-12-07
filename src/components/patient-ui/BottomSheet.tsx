import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

/**
 * Slides up from the bottom on a phone and sits in the middle on a wider screen
 * (the sheet-backdrop / sheet-panel classes in index.css do the phone part).
 * Always has a clear close button; tapping the dark area also closes it.
 */
export const BottomSheet = ({
  title,
  subtitle,
  onClose,
  children,
  footer,
  closeLabel,
  size = 'md',
}: {
  title: string;
  /** Optional grey line under the title. */
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
  /** Width on a wider screen: md 448px (default), lg 540px (details), xl 600px (two-column forms). A phone always gets the full-width sheet. */
  size?: 'md' | 'lg' | 'xl';
}) => {
  const { t } = useTranslation('common');
  return createPortal(
    <div
      className="sheet-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`sheet-panel flex max-h-[88vh] w-full flex-col ${size === 'xl' ? 'max-w-[600px]' : size === 'lg' ? 'max-w-[540px]' : 'max-w-md'} overflow-hidden rounded-3xl bg-white shadow-[0_-12px_30px_-10px_rgba(0,0,0,0.3)]`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 py-2 pe-3 ps-5 pt-4">
          {subtitle ? (
            <span className="min-w-0">
              <b className="block text-[17px] font-bold text-slate-900">{title}</b>
              <span className="block text-[13px] text-slate-500">{subtitle}</span>
            </span>
          ) : (
            <b className="text-[17px] font-bold text-slate-900">{title}</b>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel ?? t('patientUi.close', { defaultValue: 'Close' })}
            className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-5 pb-1 pt-3">{children}</div>
        {footer ? <div className="shrink-0 border-t border-slate-100 bg-white px-5 pb-5 pt-3">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
};
