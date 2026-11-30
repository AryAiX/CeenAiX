import { useTranslation } from 'react-i18next';
import { PortalQueryBanner } from '../../components/PortalQueryBanner';

/**
 * QA-312: when the pharmacy data cannot load, every pharmacy page says so the same way: a plain
 * message and "Try again" in the page language (most pages showed the raw database error with an
 * English "Retry"; the Dashboard already did this since QA-305). The raw error goes to the console.
 */
export const PharmacyLoadError = ({ error, onRetry }: { error: string | null; onRetry: () => void }) => {
  const { t } = useTranslation('common');
  if (error) console.warn(`[pharmacy] load failed: ${error}`);
  return (
    <PortalQueryBanner
      error={error ? t('pharmacy.dashboard.loadFailed', { defaultValue: 'Could not load the pharmacy data. Please try again.' }) : null}
      onRetry={onRetry}
      retryLabel={t('pharmacy.dashboard.retry', { defaultValue: 'Try again' })}
    />
  );
};
