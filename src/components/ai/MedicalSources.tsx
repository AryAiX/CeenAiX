import { BookOpen, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MedicalCitation } from '../../lib/medical-citations';

interface MedicalSourcesProps {
  citations: MedicalCitation[];
  tone?: 'dark' | 'light';
  /**
   * `askCeenai`: the patient Ask CeenAI answer look (dark by default, light inside `.ai-lt`).
   * `patientPage`: on a white patient page box (Lab results). No all caps, 13px text, links in the page colour.
   */
  variant?: 'default' | 'askCeenai' | 'patientPage';
  /** `patientPage` only: Tailwind text colour class for the links (the section's own colour). */
  linkClassName?: string;
  className?: string;
}

export const MedicalSources = ({
  citations,
  tone = 'dark',
  variant = 'default',
  linkClassName = 'text-[#0A6A96]',
  className = '',
}: MedicalSourcesProps) => {
  const { t } = useTranslation();
  if (citations.length === 0) return null;

  if (variant === 'askCeenai') {
    return (
      <div className={className} data-testid="medical-sources">
        <p className="flex items-center gap-1.5 text-[13px] font-bold text-white ailt:text-slate-900">
          <BookOpen className="h-[13px] w-[13px]" aria-hidden />
          {t('ai.sources.title', { defaultValue: 'Sources' })}
        </p>
        <ul className="mt-1 space-y-1">
          {citations.map((citation) => (
            <li key={citation.id} dir="ltr" className="text-start">
              <a
                href={citation.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-start gap-1 text-[13px] text-[#5EEAD4] underline-offset-2 hover:underline ailt:text-[#0F766E]"
              >
                <span>
                  {citation.title} <span className="text-white/60 ailt:text-slate-500">— {citation.publisher}</span>
                </span>
                <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[13px] leading-relaxed text-white/45 ailt:text-slate-500">
          {t('ai.sources.note', {
            defaultValue: 'General health information from these sources. It does not replace advice from your doctor.',
          })}
        </p>
      </div>
    );
  }

  if (variant === 'patientPage') {
    return (
      <div className={className} data-testid="medical-sources">
        <p className="flex items-center gap-1.5 text-[13px] font-bold text-slate-500">
          <BookOpen className="h-3.5 w-3.5" aria-hidden />
          {t('ai.sources.title', { defaultValue: 'Sources' })}
        </p>
        <ul className="mt-1.5 space-y-1.5">
          {citations.map((citation) => (
            <li key={citation.id} dir="ltr" className="text-start">
              <a
                href={citation.url}
                target="_blank"
                rel="noreferrer noopener"
                className={`inline-flex items-start gap-1 text-[13px] font-medium underline-offset-2 hover:underline ${linkClassName}`}
              >
                <span>
                  {citation.title} <span className="font-normal text-slate-500">— {citation.publisher}</span>
                </span>
                <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[13px] leading-relaxed text-slate-500">
          {t('ai.sources.note', {
            defaultValue: 'General health information from these sources. It does not replace advice from your doctor.',
          })}
        </p>
      </div>
    );
  }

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
