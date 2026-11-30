import { BookOpen, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MedicalCitation } from '../../lib/medical-citations';

interface MedicalSourcesProps {
  citations: MedicalCitation[];
  tone?: 'dark' | 'light';
  className?: string;
}

export const MedicalSources = ({ citations, tone = 'dark', className = '' }: MedicalSourcesProps) => {
  const { t } = useTranslation();
  if (citations.length === 0) return null;

  const isDark = tone === 'dark';
  return (
    <div className={className} data-testid="medical-sources">
      <p
        className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${isDark ? 'text-white/50' : 'text-slate-500'}`}
      >
        <BookOpen className="h-3.5 w-3.5" aria-hidden />
        {t('ai.sources.title', { defaultValue: 'Sources' })}
      </p>
      <ul className="mt-2 space-y-1.5">
        {citations.map((citation) => (
          <li key={citation.id} dir="ltr" className="text-start">
            <a
              href={citation.url}
              target="_blank"
              rel="noreferrer noopener"
              className={`inline-flex items-start gap-1 text-xs underline-offset-2 hover:underline ${isDark ? 'text-teal-300' : 'text-teal-700'}`}
            >
              <span>
                {citation.title} — <span className={isDark ? 'text-white/50' : 'text-slate-500'}>{citation.publisher}</span>
              </span>
              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      <p className={`mt-2 text-[11px] leading-relaxed ${isDark ? 'text-white/35' : 'text-slate-400'}`}>
        {t('ai.sources.note', {
          defaultValue: 'General health information from these sources. It does not replace advice from your doctor.',
        })}
      </p>
    </div>
  );
};
