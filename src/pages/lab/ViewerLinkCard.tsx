import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenImagesLink } from '../../components/OpenImagesLink';
import { setImagingViewerLink, useImagingViewerLink, type ImagingViewerLink } from '../../hooks/use-imaging-viewer';
import { labActionErrorMessage } from './lab-errors';

const URL_MAX_LENGTH = 500;

/**
 * QA-641 (B-L09): the link to a study's images in the lab's own image system (PACS). Hidden until a
 * CeenAiX admin has allowed an address for this lab. The database checks the address, and refuses a
 * link with patient details or a login token.
 */
export const ViewerLinkCard = ({ studyId }: { studyId: string }) => {
  const { t } = useTranslation();
  const { data, error, refetch } = useImagingViewerLink(studyId);
  const [saved, setSaved] = useState<ImagingViewerLink | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (error) console.error('[lab] image viewer link failed to load:', error);
  }, [error]);
  useEffect(() => {
    if (!data) return;
    setSaved(data);
    setDraft(data.url ?? '');
  }, [data]);

  const save = async (url: string | null) => {
    setBusy(true);
    setMessage(null);
    setSaveError(null);
    try {
      const next = await setImagingViewerLink(studyId, url);
      setSaved(next);
      setDraft(next.url ?? '');
      setMessage(t(next.url ? 'lab.viewerLink.saved' : 'lab.viewerLink.removed'));
    } catch (caught) {
      setSaveError(labActionErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <p role="alert" className="text-xs text-rose-700">
        {t('shared.imageViewer.loadFailed')}{' '}
        <button type="button" onClick={refetch} className="font-bold underline">
          {t('shared.imageViewer.retry')}
        </button>
      </p>
    );
  }
  if (!saved?.can_edit || saved.addresses.length === 0) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && draft.trim() && draft.trim() !== saved.url) void save(draft);
  };

  return (
    <section aria-label={t('lab.viewerLink.title')} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-900">{t('lab.viewerLink.title')}</h3>
        <OpenImagesLink url={saved.url} />
      </div>
      <form onSubmit={submit} className="mt-3">
        <label className="block text-xs font-semibold text-slate-600">
          {t('lab.viewerLink.label')}
          <input
            type="url"
            dir="ltr"
            value={draft}
            maxLength={URL_MAX_LENGTH}
            onChange={(event) => {
              setDraft(event.target.value);
              setMessage(null);
              setSaveError(null);
            }}
            placeholder={`https://${saved.addresses[0]}/…`}
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-start text-sm font-normal text-slate-900 outline-none focus:border-blue-400"
          />
        </label>
        <p className="mt-1 text-[11px] text-slate-500">
          {t('lab.viewerLink.help')} {t('lab.viewerLink.allowed')} <bdi dir="ltr">{saved.addresses.join(', ')}</bdi>
        </p>
        {saveError ? (
          <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {saveError}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {message}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy || !draft.trim() || draft.trim() === saved.url}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t(busy ? 'lab.viewerLink.saving' : 'lab.viewerLink.save')}
          </button>
          {saved.url ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(null)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
            >
              {t('lab.viewerLink.remove')}
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
};
