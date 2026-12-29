import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** QA-641 (B-L09): opens the study in the lab's own image system. No link, no button. */
export const OpenImagesLink = ({ url, className = '' }: { url: string | null | undefined; className?: string }) => {
  const { t } = useTranslation();
  if (!url?.startsWith('https://')) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-700 ${className}`}
    >
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      {t('shared.imageViewer.open')}
    </a>
  );
};
