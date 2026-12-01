import { useTranslation } from 'react-i18next';
import { BadgeCheck } from 'lucide-react';
import { useAuth } from '../../lib/auth-context';
import { isUaePassEnabled } from '../../lib/uae-pass';
import { UaePassButton } from './UaePassButton';

/** CLN-02: settings card to verify the account's Emirates ID by linking UAE Pass. */
export function UaePassLinkCard({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { profile } = useAuth();

  if (!isUaePassEnabled() || !profile) return null;
  const verified = Boolean(profile.emirates_id_verified_at);

  return (
    <section className={`rounded-2xl border border-gray-200 bg-white p-5 ${className}`} aria-labelledby="uae-pass-link-title">
      <h2 id="uae-pass-link-title" className="font-semibold text-gray-900">
        {t('auth.uaePass.cardTitle')}
      </h2>
      {verified ? (
        <p className="mt-2 flex items-center gap-2 text-sm text-emerald-700" data-testid="uae-pass-verified">
          <BadgeCheck className="h-4 w-4" aria-hidden="true" /> {t('auth.uaePass.verified')}
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-600">{t('auth.uaePass.cardBody')}</p>
          <UaePassButton mode="link" returnTo={`${window.location.pathname}${window.location.search}`} className="mt-3 max-w-xs" />
        </>
      )}
    </section>
  );
}
