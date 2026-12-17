import React from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { MessagesWorkspace } from '../../components/MessagesWorkspace';
import { ui } from '../../components/patient-ui/ui';

export const PatientMessages: React.FC = () => {
  const { t } = useTranslation('common');
  const { conversationId } = useParams<{ conversationId?: string }>();

  // One wrapper, so the page controls its own spacing: on a phone an open conversation fills the screen
  // and the title is hidden (the conversation has its own back button), as in the approved demo.
  return (
    <div>
      <div className={`${ui.pageHeaderGap} animate-fadeIn${conversationId ? ' hidden lg:block' : ''}`}>
        <h1 className={ui.pageTitle}>{t('patient.messages.title')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.messages.subtitle')}</p>
        {/* A quiet line, not a button-like pill: it is information only. */}
        <p className="mt-2 flex w-fit items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold text-[#1A5CB8]">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {t('patient.messages.encryptedBadge')}
        </p>
      </div>
      <MessagesWorkspace role="patient" />
    </div>
  );
};
