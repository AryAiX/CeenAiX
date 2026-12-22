import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import type { ConsultationTranscript } from '../../types';
import { TranscriptPanel } from './TranscriptPanel';

interface BlockedNoteTranscriptProps {
  transcript: ConsultationTranscript | null;
}

/**
 * Shown above the SOAP editor when the AI content filter blocked the note draft: explains why there is
 * no AI note and keeps the full saved transcript beside the editor so the doctor can write the note.
 */
export function BlockedNoteTranscript({ transcript }: BlockedNoteTranscriptProps) {
  const { t } = useTranslation('common');

  return (
    <section
      data-testid="blocked-note-transcript"
      className="rounded-3xl border border-amber-200 bg-amber-50 p-6 shadow-sm"
    >
      <div role="alert" className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
        <div>
          <h3 className="text-base font-bold text-slate-900">{t('ai.contentFiltered.noteBlockedTitle')}</h3>
          <p className="mt-1 text-sm text-amber-900">{t('ai.contentFiltered.noteBlocked')}</p>
        </div>
      </div>
      <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          {t('ai.contentFiltered.transcriptHeading')}
        </p>
        {transcript ? (
          <TranscriptPanel transcript={transcript} isTranscribing={false} />
        ) : (
          <p className="text-sm text-slate-500">{t('ai.contentFiltered.transcriptMissing')}</p>
        )}
      </div>
    </section>
  );
}
