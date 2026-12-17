import React from 'react';
import { useTranslation } from 'react-i18next';
import { MessagesWorkspace } from '../../components/MessagesWorkspace';

export const DoctorMessages: React.FC = () => {
  const { t } = useTranslation('common');

  return (
    <>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-[28px] font-bold text-slate-900">{t('doctor.messages.title')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('doctor.messages.subtitle')}</p>
        </div>
        {/* QA-581 (A-013): no "Encrypted" badge. Messages travel over a secure connection but are
            stored readable by the service, so the claim said more than is true (as pharmacy, QA-276). */}
      </div>
      <MessagesWorkspace role="doctor" />
    </>
  );
};
