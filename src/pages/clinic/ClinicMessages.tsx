import { useTranslation } from 'react-i18next';
import { MessagesWorkspace } from '../../components/MessagesWorkspace';

export default function ClinicMessages() {
  const { t } = useTranslation('common');

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-[28px] font-bold text-slate-900">
            {t('clinic.messages.title', { defaultValue: 'Messages' })}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('clinic.messages.subtitle', { defaultValue: 'Communication with doctors and patients' })}
          </p>
        </div>
        {/* QA-581 (A-013): no "Encrypted" badge. Messages travel over a secure connection but are
            stored readable by the service, so the claim said more than is true (as pharmacy, QA-276). */}
      </div>
      <MessagesWorkspace role="clinic" />
    </div>
  );
}
