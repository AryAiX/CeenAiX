import React from 'react';
import { useTranslation } from 'react-i18next';
import { MessagesWorkspace } from '../../components/MessagesWorkspace';

export const PatientMessages: React.FC = () => {
  const { t } = useTranslation('common');

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fadeIn">
        <div>
          <h1 className="font-playfair text-3xl md:text-4xl font-bold text-slate-900 tracking-tight">
            {t('patient.messages.title')} 💬
          </h1>
          <p className="mt-2 text-[15px] text-slate-400">{t('patient.messages.subtitle')}</p>
        </div>
        {/* QA-581 (A-013): no "End-to-end encrypted" badge. Messages are not end-to-end encrypted:
            they travel over a secure connection but are stored readable by the service. */}
      </div>
      <MessagesWorkspace role="patient" />
    </>
  );
};
