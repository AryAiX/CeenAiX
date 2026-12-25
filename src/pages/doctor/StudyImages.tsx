import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { OpenImagesLink } from '../../components/OpenImagesLink';
import { useImagingViewerLink } from '../../hooks/use-imaging-viewer';

/** QA-641 (B-L09): the images of a study the doctor ordered. Shows nothing when the lab saved no link. */
export const StudyImages = ({ studyId }: { studyId: string }) => {
  const { t } = useTranslation();
  const { data, error, refetch } = useImagingViewerLink(studyId);
  useEffect(() => {
    if (error) console.error('[doctor] image viewer link failed to load:', error);
  }, [error]);

  if (error) {
    return (
      <p role="alert" className="text-xs text-red-700">
        {t('shared.imageViewer.loadFailed')}{' '}
        <button type="button" onClick={refetch} className="font-semibold underline">
          {t('shared.imageViewer.retry')}
        </button>
      </p>
    );
  }
  if (!data?.url) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <OpenImagesLink url={data.url} />
      <p className="text-xs text-slate-500">{t('shared.imageViewer.signIn')}</p>
    </div>
  );
};
