import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MESSAGE_DRAFT_MAX_LENGTH } from '../../lib/messaging';
import type { LabPortalSample } from '../../hooks';
import { contactDoctorErrorKey, messageOrderDoctor } from './contact-doctor';

/**
 * QA-606 (B-L02): "Contact doctor" on a lab order. QA-409 removed the old button (an email with no
 * recipient and the patient's name in the subject). Now an in-app message to the doctor who ordered
 * the test, starting with the order number; the reply comes back in the lab's Messages page.
 */
export const ContactDoctorDialog = ({
  sample,
  onClose,
  onSent,
}: {
  sample: LabPortalSample;
  onClose: () => void;
  onSent: (conversationId: string) => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const hintId = useId();
  const [body, setBody] = useState(() => t('lab.contactDoctor.prefill', { code: sample.orderCode }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const field = bodyRef.current;
    if (field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const trimmed = body.trim();
  const canSend = !busy && trimmed.length > 0 && trimmed.length <= MESSAGE_DRAFT_MAX_LENGTH;

  const handleSend = async () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    try {
      const conversationId = await messageOrderDoctor(sample.id, trimmed);
      onSent(conversationId);
    } catch (caught) {
      console.error('[lab] contact doctor failed:', caught);
      setError(t(contactDoctorErrorKey(caught)));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir={i18n.dir()}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t('lab.contactDoctor.title')}</h3>
        <dl className="mt-3 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.contactDoctor.labelTo')}</dt>
            <dd className="text-end font-semibold text-slate-800">{sample.doctorName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{t('lab.contactDoctor.labelOrder')}</dt>
            <dd className="font-mono text-xs font-semibold text-slate-800" dir="ltr">{sample.orderCode}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <label htmlFor={bodyId} className="text-sm font-semibold text-slate-700">
            {t('lab.contactDoctor.messageLabel')}
          </label>
          <textarea
            id={bodyId}
            ref={bodyRef}
            rows={4}
            maxLength={MESSAGE_DRAFT_MAX_LENGTH}
            aria-describedby={hintId}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none"
          />
          <p id={hintId} className="mt-1 text-xs text-slate-400">{t('lab.contactDoctor.hint')}</p>
        </div>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : null}
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {t('lab.contactDoctor.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={!canSend}
            className="flex-1 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('lab.contactDoctor.sending') : t('lab.contactDoctor.send')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
