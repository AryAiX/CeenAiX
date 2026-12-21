import React from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
        {/* QA-581 (A-013): no "End-to-end encrypted" badge. Messages are not end-to-end encrypted:
            they travel over a secure connection but are stored readable by the service. */}
      </div>
      <MessagesWorkspace role="patient" />
    </div>
  );
};
